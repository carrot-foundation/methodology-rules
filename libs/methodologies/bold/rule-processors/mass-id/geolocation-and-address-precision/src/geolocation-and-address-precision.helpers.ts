import type { RuleFindingsResult } from '@carrot-fndn/shared/rule/result';
import type { EvaluateResultOutput } from '@carrot-fndn/shared/rule/standard-data-processor';

import {
  isAddressMatch,
  isNil,
  isSameCountryState,
  logger,
  normalizeAddress,
  omitZeroStreetNumber,
} from '@carrot-fndn/shared/helpers';
import { getEventAttributeValue } from '@carrot-fndn/shared/methodologies/bold/getters';
import {
  getApprovedExceptions,
  isApprovedExceptionValid,
} from '@carrot-fndn/shared/methodologies/bold/helpers';
import {
  eventHasLabel,
  eventNameIsAnyOf,
  isActorEvent,
} from '@carrot-fndn/shared/methodologies/bold/predicates';
import {
  BoldAttributeName,
  type BoldDocument,
  type BoldDocumentEvent,
  BoldDocumentEventName,
  MassIDActorType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import {
  type DocumentAddress,
  type Geolocation,
} from '@carrot-fndn/shared/types';
import { LatitudeSchema, LongitudeSchema } from '@carrot-fndn/shared/types';

import type {
  ApprovedAddressEquivalenceException,
  GpsLatitudeApprovedException,
  GpsLongitudeApprovedException,
} from './geolocation-and-address-precision.types';

import { ADDRESS_SIMILARITY_THRESHOLD } from './geolocation-and-address-precision.constants';
import {
  isApprovedAddressEquivalenceException,
  isGpsLatitudeApprovedException,
  isGpsLongitudeApprovedException,
} from './geolocation-and-address-precision.validators';

export interface SimilarityCommentTemplates {
  failed: (similarityPercent: number) => RuleFindingsResult;
  matched: (similarityPercent: number) => EvaluateResultOutput;
}

export const hasSameCountryAndState = (
  eventAddress: DocumentAddress,
  accreditedAddress: DocumentAddress,
): boolean =>
  eventAddress.countryCode === accreditedAddress.countryCode &&
  isSameCountryState(
    eventAddress.countryCode,
    eventAddress.countryState,
    accreditedAddress.countryState,
  );

export const evaluateAddressSimilarityResult = (
  eventAddress: DocumentAddress,
  accreditedAddress: DocumentAddress,
  templates: SimilarityCommentTemplates,
): EvaluateResultOutput => {
  const { isMatch, score } = isAddressMatch(
    buildAddressComparisonString(eventAddress),
    buildAddressComparisonString(accreditedAddress),
    ADDRESS_SIMILARITY_THRESHOLD,
  );
  const similarityPercent = Math.floor(score * 100);

  if (!isMatch || score < ADDRESS_SIMILARITY_THRESHOLD) {
    return { ...templates.failed(similarityPercent), resultStatus: 'FAILED' };
  }

  return templates.matched(similarityPercent);
};

export const buildAddressComparisonString = (
  address: DocumentAddress,
): string =>
  [address.street, omitZeroStreetNumber(address.number), address.city]
    .filter(Boolean)
    .join(', ');

export const pickGpsComment = <Comment>(
  addressDistance: number | undefined,
  noCoord: () => Comment,
  withCoord: (distance: number) => Comment,
): Comment => {
  if (isNil(addressDistance)) {
    return noCoord();
  }

  return withCoord(addressDistance);
};

export const hasVerificationDocument = (
  massIDAuditDocument: BoldDocument,
  participantId: string,
  actorType: MassIDActorType,
  accreditationDocuments: BoldDocument[],
): boolean => {
  const actorEvent = massIDAuditDocument.externalEvents?.find(
    (event) =>
      isActorEvent(event) &&
      eventHasLabel(event, actorType) &&
      event.participant.id === participantId,
  );

  if (isNil(actorEvent)) {
    return false;
  }

  const accreditationDocumentId = actorEvent.relatedDocument?.documentId;

  if (isNil(accreditationDocumentId)) {
    return false;
  }

  const participantAccreditationDocument = accreditationDocuments.find(
    (document) => document.id === accreditationDocumentId,
  );

  return !isNil(participantAccreditationDocument);
};

export const getParticipantAccreditationDocument = (
  massIDAuditDocument: BoldDocument,
  participantId: string,
  actorType: MassIDActorType,
  accreditationDocuments: BoldDocument[],
): BoldDocument | undefined => {
  const actorEvent = massIDAuditDocument.externalEvents?.find(
    (event) =>
      isActorEvent(event) &&
      eventHasLabel(event, actorType) &&
      event.participant.id === participantId,
  );

  if (isNil(actorEvent)) {
    logger.debug(
      `[MassID Audit Document ${massIDAuditDocument.id}] Actor event not found for participant ${participantId} and actor type ${actorType}`,
    );

    return undefined;
  }

  const accreditationDocumentId = actorEvent.relatedDocument?.documentId;

  if (isNil(accreditationDocumentId)) {
    logger.debug(
      `[MassID Audit Document ${massIDAuditDocument.id}] Accreditation document ID not found for actor event ${actorEvent.id}`,
    );

    return undefined;
  }

  const participantAccreditationDocument = accreditationDocuments.find(
    (document) => document.id === accreditationDocumentId,
  );

  if (isNil(participantAccreditationDocument)) {
    logger.debug(
      `[MassID Audit Document ${massIDAuditDocument.id}] Participant accreditation document not found for accreditation document ID ${accreditationDocumentId}`,
    );
  }

  return participantAccreditationDocument;
};

export const getAccreditedAddressByParticipantIdAndActorType = (
  massIDAuditDocument: BoldDocument,
  participantId: string,
  actorType: MassIDActorType,
  accreditationDocuments: BoldDocument[],
): DocumentAddress | undefined => {
  const participantAccreditationDocument = getParticipantAccreditationDocument(
    massIDAuditDocument,
    participantId,
    actorType,
    accreditationDocuments,
  );

  if (isNil(participantAccreditationDocument)) {
    return undefined;
  }

  const facilityAddressEvent =
    participantAccreditationDocument.externalEvents?.find(
      eventNameIsAnyOf([BoldDocumentEventName.FACILITY_ADDRESS]),
    );

  if (!facilityAddressEvent) {
    logger.debug(
      `[MassID Audit Document ${massIDAuditDocument.id}] Facility address event not found for participant ${participantId} and actor type ${actorType}`,
    );

    return undefined;
  }

  return facilityAddressEvent.address;
};

export const getEventGpsGeolocation = (
  event: BoldDocumentEvent,
): Geolocation | undefined => {
  const gpsLatitude = getEventAttributeValue(
    event,
    BoldAttributeName.CAPTURED_GPS_LATITUDE,
  );
  const gpsLongitude = getEventAttributeValue(
    event,
    BoldAttributeName.CAPTURED_GPS_LONGITUDE,
  );

  if (
    LatitudeSchema.safeParse(gpsLatitude).success &&
    LongitudeSchema.safeParse(gpsLongitude).success
  ) {
    return {
      latitude: gpsLatitude as number,
      longitude: gpsLongitude as number,
    };
  }

  return undefined;
};

export const getGpsExceptionsFromRecyclerAccreditation = (
  recyclerAccreditationDocument: BoldDocument | undefined,
  eventName:
    | typeof BoldDocumentEventName.DROP_OFF
    | typeof BoldDocumentEventName.PICK_UP,
): {
  latitudeException: GpsLatitudeApprovedException | undefined;
  longitudeException: GpsLongitudeApprovedException | undefined;
} => {
  if (isNil(recyclerAccreditationDocument)) {
    return { latitudeException: undefined, longitudeException: undefined };
  }

  const { ACCREDITATION_RESULT } = BoldDocumentEventName;
  const approvedExceptions = getApprovedExceptions(
    recyclerAccreditationDocument,
    ACCREDITATION_RESULT,
  );

  if (!approvedExceptions) {
    return { latitudeException: undefined, longitudeException: undefined };
  }

  const latitudeException = approvedExceptions.find(
    (exception) =>
      exception['Attribute Location'].Event === eventName.toString() &&
      exception['Attribute Name'] ===
        BoldAttributeName.CAPTURED_GPS_LATITUDE.toString(),
  );

  const longitudeException = approvedExceptions.find(
    (exception) =>
      exception['Attribute Location'].Event === eventName.toString() &&
      exception['Attribute Name'] ===
        BoldAttributeName.CAPTURED_GPS_LONGITUDE.toString(),
  );

  return {
    latitudeException: isGpsLatitudeApprovedException(latitudeException)
      ? latitudeException
      : undefined,
    longitudeException: isGpsLongitudeApprovedException(longitudeException)
      ? longitudeException
      : undefined,
  };
};

export const isGpsExceptionValid = (
  exception:
    | GpsLatitudeApprovedException
    | GpsLongitudeApprovedException
    | undefined,
): boolean => {
  const isValidException =
    isGpsLatitudeApprovedException(exception) ||
    isGpsLongitudeApprovedException(exception);

  if (!isValidException) {
    return false;
  }

  return isApprovedExceptionValid(exception);
};

export const shouldSkipGpsValidation = (
  latitudeException: GpsLatitudeApprovedException | undefined,
  longitudeException: GpsLongitudeApprovedException | undefined,
): boolean => {
  const hasValidLatitudeException = isGpsExceptionValid(latitudeException);
  const hasValidLongitudeException = isGpsExceptionValid(longitudeException);

  return hasValidLatitudeException && hasValidLongitudeException;
};

export const findApprovedAddressEquivalence = (
  recyclerAccreditationDocument: BoldDocument | undefined,
  eventAddress: DocumentAddress,
): ApprovedAddressEquivalenceException | undefined => {
  if (isNil(recyclerAccreditationDocument)) {
    return undefined;
  }

  const eventAddressText = normalizeAddress(
    buildAddressComparisonString(eventAddress),
  );

  if (eventAddressText === '') {
    return undefined;
  }

  return getApprovedExceptions(
    recyclerAccreditationDocument,
    BoldDocumentEventName.ACCREDITATION_RESULT,
  )?.find(
    (exception): exception is ApprovedAddressEquivalenceException =>
      isApprovedAddressEquivalenceException(exception) &&
      isApprovedExceptionValid(exception) &&
      normalizeAddress(exception['Approved Address']) === eventAddressText,
  );
};
