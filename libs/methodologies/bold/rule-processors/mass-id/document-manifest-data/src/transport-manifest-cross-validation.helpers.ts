import type { MtrExtractedData } from '@carrot-fndn/shared/document-extractor-transport-manifest';

import {
  type BaseExtractedData,
  type ExtractionOutput,
  hasHighConfidenceField,
} from '@carrot-fndn/shared/document-extractor';
import {
  MTR_ALL_FIELDS,
  toWasteTypeEntryData,
} from '@carrot-fndn/shared/document-extractor-transport-manifest';
import {
  getTimezoneFromAddress,
  isMercosulEquivalentPlate,
  isOcrPlausiblePlateMatch,
  normalizeVehiclePlate,
} from '@carrot-fndn/shared/helpers';
import { getEventAttributeValue } from '@carrot-fndn/shared/methodologies/bold/getters';
import {
  BoldAttributeName,
  type BoldDocumentEvent,
} from '@carrot-fndn/shared/methodologies/bold/types';

import type { DocumentManifestEventSubject } from './document-manifest-data.helpers';
import type { MtrCrossValidation } from './document-manifest-data.result-content.types';

import {
  buildLowConfidenceResponse,
  collectResults,
  compareDateField,
  compareEntity,
  compareIssueDate,
  compareStringField,
  compareWasteQuantity,
  compareWasteType,
  type CrossValidationResponse,
  type EntityComparisonReasons,
  getParticipantNames,
  getWasteClassification,
} from './cross-validation';
import { REVIEW_REASONS } from './document-manifest-data.constants';

export interface MtrCrossValidationEventData extends DocumentManifestEventSubject {
  dropOffEvent: BoldDocumentEvent | undefined;
  haulerEvent: BoldDocumentEvent | undefined;
  manifestType: 'mtr';
  pickUpEvent: BoldDocumentEvent | undefined;
  recyclerEvent: BoldDocumentEvent | undefined;
  wasteGeneratorEvent: BoldDocumentEvent | undefined;
  weighingEvents: BoldDocumentEvent[];
}

const { VEHICLE_LICENSE_PLATE } = BoldAttributeName;

export const validateMtrExtractedData = (
  extractionResult: ExtractionOutput<BaseExtractedData>,
  eventData: MtrCrossValidationEventData,
): CrossValidationResponse => {
  const extractedData = extractionResult.data as MtrExtractedData;

  if (!hasHighConfidenceField(extractedData, MTR_ALL_FIELDS)) {
    return buildLowConfidenceResponse(
      extractionResult.data.extractionConfidence,
    );
  }

  const eventIssueDate = eventData.issueDateAttribute?.value?.toString();

  const eventPlateValue = eventData.pickUpEvent
    ? getEventAttributeValue(eventData.pickUpEvent, VEHICLE_LICENSE_PLATE)
    : undefined;
  const eventPlateString = eventPlateValue?.toString();

  const { code: eventWasteCode, description: eventWasteDescription } =
    getWasteClassification(eventData.pickUpEvent);

  const entries = extractedData.wasteTypes?.map((entry) =>
    toWasteTypeEntryData(entry),
  );

  const documentNumber = compareStringField(
    extractedData.documentNumber,
    eventData.documentNumber?.toString(),
    {
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        field: 'document number',
      }),
      onMismatch: ({ event, extracted }) =>
        REVIEW_REASONS.DOCUMENT_NUMBER_MISMATCH({
          eventDocumentNumber: event,
          extractedDocumentNumber: extracted,
        }),
      routing: 'fail',
    },
  );

  const issueDate = compareIssueDate(
    extractedData.issueDate,
    eventIssueDate,
    eventData.recyclerCountryCode,
    eventData.recyclerEvent?.address,
  );

  const vehiclePlate = compareStringField(
    extractedData.vehiclePlate,
    eventPlateString,
    {
      compareFn: isOcrPlausiblePlateMatch,
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        field: 'vehicle plate',
      }),
      onMismatch: () => REVIEW_REASONS.VEHICLE_PLATE_MISMATCH(),
      routing: 'review',
    },
  );

  const extractedPlate = extractedData.vehiclePlate?.parsed;

  if (
    extractedPlate !== undefined &&
    eventPlateString !== undefined &&
    normalizeVehiclePlate(extractedPlate) !==
      normalizeVehiclePlate(eventPlateString) &&
    isOcrPlausiblePlateMatch(extractedPlate, eventPlateString)
  ) {
    vehiclePlate.debug.observation = isMercosulEquivalentPlate(
      extractedPlate,
      eventPlateString,
    )
      ? 'Plates are the old-format and Mercosul forms of the same plate. Accepted as match.'
      : 'Plates differ by 1 character in an OCR-plausible substitution (e.g., letter/digit confusion). Accepted as match.';
  }

  const receiverReasons: EntityComparisonReasons = {
    address: {
      mismatchReason: REVIEW_REASONS.RECEIVER_ADDRESS_MISMATCH,
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Recycler" event',
        field: 'receiver address',
      }),
    },
    name: {
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Recycler" participant',
        field: 'receiver name',
      }),
    },
    taxId: {
      mismatchReason: REVIEW_REASONS.RECEIVER_TAX_ID_MISMATCH,
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Recycler" participant',
        field: 'receiver tax ID',
      }),
    },
  };

  const receiver = compareEntity(
    extractedData.receiver,
    getParticipantNames(eventData.recyclerEvent?.participant),
    eventData.recyclerEvent?.participant.taxId,
    receiverReasons,
    eventData.recyclerEvent?.address,
  );

  const generatorReasons: EntityComparisonReasons = {
    address: {
      mismatchReason: REVIEW_REASONS.GENERATOR_ADDRESS_MISMATCH,
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Waste Generator" event',
        field: 'generator address',
      }),
    },
    name: {
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Waste Generator" participant',
        field: 'generator name',
      }),
    },
    taxId: {
      mismatchReason: REVIEW_REASONS.GENERATOR_TAX_ID_MISMATCH,
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Waste Generator" participant',
        field: 'generator tax ID',
      }),
    },
  };

  const generator = compareEntity(
    extractedData.generator,
    getParticipantNames(eventData.wasteGeneratorEvent?.participant),
    eventData.wasteGeneratorEvent?.participant.taxId,
    generatorReasons,
    eventData.wasteGeneratorEvent?.address,
  );

  const haulerReasons: EntityComparisonReasons = {
    name: {
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Hauler" participant',
        field: 'hauler name',
      }),
    },
    taxId: {
      mismatchReason: REVIEW_REASONS.HAULER_TAX_ID_MISMATCH,
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Hauler" participant',
        field: 'hauler tax ID',
      }),
    },
  };

  const hauler = compareEntity(
    extractedData.hauler,
    getParticipantNames(eventData.haulerEvent?.participant),
    eventData.haulerEvent?.participant.taxId,
    haulerReasons,
  );

  const pickUpTimezone = getTimezoneFromAddress(
    eventData.pickUpEvent?.address.countryCode ?? 'BR',
    eventData.pickUpEvent?.address.countryState,
  );

  const dropOffTimezone = getTimezoneFromAddress(
    eventData.dropOffEvent?.address.countryCode ?? 'BR',
    eventData.dropOffEvent?.address.countryState,
  );

  const transportDate = compareDateField(
    extractedData.transportDate,
    eventData.pickUpEvent?.externalCreatedAt,
    {
      acceptedWindow: { max: 7, min: -7 },
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: 'Pick-up event',
        field: 'transport date',
      }),
      onAcceptedDifference: ({ daysDiff, event, extracted }) =>
        REVIEW_REASONS.TRANSPORT_DATE_WITHIN_TOLERANCE({
          daysDiff,
          eventDate: event,
          extractedDate: extracted,
        }),
      onMismatch: ({ daysDiff, event, extracted }) =>
        REVIEW_REASONS.TRANSPORT_DATE_MISMATCH({
          daysDiff,
          eventDate: event,
          extractedDate: extracted,
        }),
      reviewWindow: { max: Number.POSITIVE_INFINITY, min: -7 },
      timezone: pickUpTimezone,
    },
  );

  const receivingDate = compareDateField(
    extractedData.receivingDate,
    eventData.dropOffEvent?.externalCreatedAt,
    {
      acceptedWindow: { max: 10, min: -1 },
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: 'Drop-off event',
        field: 'receiving date',
      }),
      onAcceptedDifference: ({ daysDiff, event, extracted }) =>
        REVIEW_REASONS.RECEIVING_DATE_WITHIN_TOLERANCE({
          daysDiff,
          eventDate: event,
          extractedDate: extracted,
        }),
      onMismatch: ({ daysDiff, event, extracted }) =>
        REVIEW_REASONS.RECEIVING_DATE_MISMATCH({
          daysDiff,
          eventDate: event,
          extractedDate: extracted,
        }),
      reviewWindow: {
        max: Number.POSITIVE_INFINITY,
        min: Number.NEGATIVE_INFINITY,
      },
      timezone: dropOffTimezone,
    },
  );

  const hasUnreliableWasteCode = extractedData.wasteTypes?.some(
    ({ code }) => code.parsed.trim() !== '' && code.confidence !== 'high',
  );

  const wasteType = compareWasteType(
    entries,
    eventWasteCode,
    eventWasteDescription,
    {
      ...(extractedData.wasteTypes !== undefined && {
        confidence: hasUnreliableWasteCode === true ? 'low' : 'high',
      }),
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        field: 'waste type entries',
      }),
      onMismatch: REVIEW_REASONS.WASTE_TYPE_MISMATCH,
    },
  );

  const wasteQuantityWeight = compareWasteQuantity(
    entries,
    eventWasteCode,
    eventWasteDescription,
    eventData.weighingEvents,
    {
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        field: 'waste quantity',
      }),
      onFarBelow: REVIEW_REASONS.WASTE_QUANTITY_FAR_BELOW_WEIGHING,
      onMismatch: REVIEW_REASONS.WASTE_QUANTITY_WEIGHT_MISMATCH,
    },
  );

  const crossValidation: MtrCrossValidation = {
    documentNumber: documentNumber.debug,
    generator: generator.debug,
    hauler: hauler.debug,
    issueDate: issueDate.debug,
    receiver: receiver.debug,
    receivingDate: receivingDate.debug,
    transportDate: transportDate.debug,
    vehiclePlate: vehiclePlate.debug,
    wasteQuantityWeight: wasteQuantityWeight.debug,
    wasteType: wasteType.debug,
  };

  const { failReasons, observations, reviewReasons } = collectResults([
    ...documentNumber.validation,
    ...issueDate.validation,
    ...vehiclePlate.validation,
    ...receiver.validation,
    ...generator.validation,
    ...hauler.validation,
    ...transportDate.validation,
    ...receivingDate.validation,
    ...wasteType.validation,
    ...wasteQuantityWeight.validation,
  ]);

  const failMessages = failReasons.map((r) => r.description);

  if (failReasons.length > 0 || reviewReasons.length > 0) {
    return {
      crossValidation,
      failMessages,
      failReasons,
      reviewReasons,
      reviewRequired: reviewReasons.length > 0,
    };
  }

  return {
    crossValidation,
    failMessages,
    ...(observations.length > 0 && { observations }),
    reviewRequired: false,
  };
};
