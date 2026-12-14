import type { EvaluateResultOutput } from '@carrot-fndn/shared/rule/standard-data-processor';
import type {
  DocumentAddress,
  DocumentAddressWithCoordinates,
  Geolocation,
} from '@carrot-fndn/shared/types';

import { RuleDataProcessor } from '@carrot-fndn/shared/app/types';
import { provideDocumentLoaderService } from '@carrot-fndn/shared/document/loader';
import {
  calculateDistance,
  getOrUndefined,
  hasAddressCoordinates,
  isNil,
  isNonEmptyArray,
  toDocumentKey,
} from '@carrot-fndn/shared/helpers';
import { getParticipantActorType } from '@carrot-fndn/shared/methodologies/bold/getters';
import {
  type DocumentQuery,
  DocumentQueryService,
  loadDocument,
  PARTICIPANT_ACCREDITATION_DOCUMENT_QUERY_CRITERIA,
} from '@carrot-fndn/shared/methodologies/bold/io-helpers';
import {
  MASS_ID,
  PARTICIPANT_ACCREDITATION_PARTIAL_MATCH,
} from '@carrot-fndn/shared/methodologies/bold/matchers';
import { eventNameIsAnyOf } from '@carrot-fndn/shared/methodologies/bold/predicates';
import {
  type BoldDocument,
  BoldDocumentEventName,
  MassIDActorType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { mapDocumentRelation } from '@carrot-fndn/shared/methodologies/bold/utils';
import { mapToRuleOutput } from '@carrot-fndn/shared/rule/result';
import {
  type RuleInput,
  type RuleOutput,
} from '@carrot-fndn/shared/rule/types';

import {
  DISTANCE_THRESHOLD_PASS,
  DISTANCE_THRESHOLD_SIMILARITY,
  GPS_MAX_ALLOWED_DISTANCE,
  RESULT_COMMENTS,
} from './geolocation-and-address-precision.constants';
import { GeolocationAndAddressPrecisionProcessorErrors } from './geolocation-and-address-precision.errors';
import { GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS } from './geolocation-and-address-precision.findings';
import {
  evaluateAddressSimilarityResult,
  findApprovedAddressEquivalence,
  getAccreditedAddressByParticipantIdAndActorType,
  getEventGpsGeolocation,
  getGpsExceptionsFromRecyclerAccreditation,
  getParticipantAccreditationDocument,
  hasSameCountryAndState,
  hasVerificationDocument,
  pickGpsComment,
  shouldSkipGpsValidation,
} from './geolocation-and-address-precision.helpers';

const { DROP_OFF, PICK_UP } = BoldDocumentEventName;

export interface RuleSubject {
  accreditationDocuments: BoldDocument[];
  massIDAuditDocument: BoldDocument;
  participantsAddressData: ParticipantAddressData[];
}

interface ParticipantAddressData {
  accreditationDocument: BoldDocument | undefined;
  accreditedAddress: DocumentAddress | undefined;
  actorType: MassIDActorType;
  eventAddress: DocumentAddress;
  eventName:
    | typeof BoldDocumentEventName.DROP_OFF
    | typeof BoldDocumentEventName.PICK_UP;
  gpsGeolocation: Geolocation | undefined;
  participantId: string;
}

export class GeolocationAndAddressPrecisionProcessor extends RuleDataProcessor {
  private readonly processorErrors =
    new GeolocationAndAddressPrecisionProcessorErrors();

  async process(ruleInput: RuleInput): Promise<RuleOutput> {
    try {
      const massIDAuditDocument = await loadDocument(
        this.context.documentLoaderService,
        toDocumentKey({
          documentId: ruleInput.documentId,
          documentKeyPrefix: ruleInput.documentKeyPrefix,
        }),
      );

      if (isNil(massIDAuditDocument)) {
        throw this.processorErrors.getKnownError(
          GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.render(
            'ERROR.MASS_ID_AUDIT_DOCUMENT_NOT_FOUND',
          ),
        );
      }

      const documentsQuery = await this.generateDocumentQuery(ruleInput);
      const ruleSubject = await this.getRuleSubject(
        massIDAuditDocument,
        documentsQuery,
      );
      const { resultComment, resultFindings, resultStatus } =
        this.evaluateResult(ruleSubject);

      return mapToRuleOutput(ruleInput, resultStatus, {
        resultComment: getOrUndefined(resultComment),
        resultFindings,
      });
    } catch (error: unknown) {
      return mapToRuleOutput(
        ruleInput,
        'FAILED',
        this.processorErrors.getFailedResultFromError(error),
      );
    }
  }

  protected async generateDocumentQuery(ruleInput: RuleInput) {
    const documentQueryService = new DocumentQueryService(
      provideDocumentLoaderService,
    );

    return documentQueryService.load({
      context: {
        s3KeyPrefix: ruleInput.documentKeyPrefix,
      },
      criteria: PARTICIPANT_ACCREDITATION_DOCUMENT_QUERY_CRITERIA,
      documentId: ruleInput.documentId,
    });
  }

  private aggregateResults(
    allResults: EvaluateResultOutput[],
  ): EvaluateResultOutput {
    const resultComment = allResults
      .map((result) => result.resultComment)
      .join(' ');
    const resultFindings = allResults.flatMap(
      (result) => result.resultFindings ?? [],
    );

    const hasFailed = allResults.some(
      (result) => result.resultStatus === 'FAILED',
    );

    if (hasFailed) {
      return { resultComment, resultFindings, resultStatus: 'FAILED' };
    }

    const hasReviewRequired = allResults.some(
      (result) => result.resultStatus === 'REVIEW_REQUIRED',
    );

    if (hasReviewRequired) {
      return { resultComment, resultFindings, resultStatus: 'REVIEW_REQUIRED' };
    }

    return { resultComment, resultStatus: 'PASSED' };
  }

  private buildParticipantsAddressData(
    events: NonNullable<BoldDocument['externalEvents']>,
    massIDDocument: BoldDocument,
    massIDAuditDocument: BoldDocument,
    accreditationDocuments: BoldDocument[],
  ) {
    const participantsAddressData: ParticipantAddressData[] = [];

    for (const event of events) {
      const actorType = getParticipantActorType({
        document: massIDDocument,
        event,
      });

      if (isNil(actorType)) {
        throw this.processorErrors.getKnownError(
          GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.render(
            'FAILED.INVALID_ACTOR_TYPE',
          ),
        );
      }

      participantsAddressData.push({
        accreditationDocument: getParticipantAccreditationDocument(
          massIDAuditDocument,
          event.participant.id,
          actorType,
          accreditationDocuments,
        ),
        accreditedAddress: getAccreditedAddressByParticipantIdAndActorType(
          massIDAuditDocument,
          event.participant.id,
          actorType,
          accreditationDocuments,
        ),
        actorType,
        eventAddress: event.address,
        eventName: event.name as
          | typeof BoldDocumentEventName.DROP_OFF
          | typeof BoldDocumentEventName.PICK_UP,
        gpsGeolocation: getEventGpsGeolocation(event),
        participantId: event.participant.id,
      });
    }

    return participantsAddressData;
  }

  private async collectDocuments(
    documentQuery: DocumentQuery<BoldDocument> | undefined,
  ) {
    const accreditationDocuments: BoldDocument[] = [];
    let massIDDocument: BoldDocument | undefined;

    await documentQuery?.iterator().each(({ document }) => {
      const documentRelation = mapDocumentRelation(document);

      if (PARTICIPANT_ACCREDITATION_PARTIAL_MATCH.matches(documentRelation)) {
        accreditationDocuments.push(document);
      }

      if (MASS_ID.matches(documentRelation)) {
        massIDDocument = document;
      }
    });

    if (!isNonEmptyArray(accreditationDocuments)) {
      throw this.processorErrors.getKnownError(
        GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.render(
          'ERROR.PARTICIPANT_ACCREDITATION_DOCUMENTS_NOT_FOUND',
        ),
      );
    }

    return { accreditationDocuments, massIDDocument };
  }

  private evaluateAddressData(
    actorType: MassIDActorType,
    addressData: ParticipantAddressData,
    massIDAuditDocument: BoldDocument,
    accreditationDocuments: BoldDocument[],
  ): EvaluateResultOutput[] {
    const {
      accreditationDocument,
      accreditedAddress,
      eventAddress,
      eventName,
      gpsGeolocation,
    } = addressData;

    if (
      this.shouldSkipWasteGeneratorValidation(
        addressData,
        massIDAuditDocument,
        accreditationDocuments,
      )
    ) {
      return [
        {
          resultComment:
            RESULT_COMMENTS.passed.OPTIONAL_VALIDATION_SKIPPED(actorType),
          resultStatus: 'PASSED',
        },
      ];
    }

    if (isNil(accreditedAddress)) {
      return [
        {
          ...GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
            'FAILED.MISSING_ACCREDITATION_ADDRESS',
            actorType,
          ),
          resultStatus: 'FAILED',
        },
      ];
    }

    if (!hasAddressCoordinates(accreditedAddress)) {
      return [
        {
          ...GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
            'FAILED.MISSING_ACCREDITED_ADDRESS_COORDINATES',
            actorType,
          ),
          resultStatus: 'FAILED',
        },
      ];
    }

    if (!hasAddressCoordinates(eventAddress)) {
      return this.evaluateWithoutEventCoordinates({
        accreditedAddress,
        actorType,
        eventAddress,
        eventName,
        gpsGeolocation,
        recyclerAccreditationDocument: accreditationDocument,
      });
    }

    return this.evaluateAddressDataWithCoordinates({
      accreditedAddress,
      actorType,
      eventAddress,
      eventName,
      gpsGeolocation,
      recyclerAccreditationDocument: accreditationDocument,
    });
  }

  private evaluateAddressDataWithCoordinates({
    accreditedAddress,
    actorType,
    eventAddress,
    eventName,
    gpsGeolocation,
    recyclerAccreditationDocument,
  }: {
    accreditedAddress: DocumentAddressWithCoordinates;
    actorType: MassIDActorType;
    eventAddress: DocumentAddressWithCoordinates;
    eventName:
      | typeof BoldDocumentEventName.DROP_OFF
      | typeof BoldDocumentEventName.PICK_UP;
    gpsGeolocation: Geolocation | undefined;
    recyclerAccreditationDocument: BoldDocument | undefined;
  }): EvaluateResultOutput[] {
    const addressDistance = calculateDistance(eventAddress, accreditedAddress);

    // Tier 1: ≤2km — pass, continue to GPS check
    if (addressDistance <= DISTANCE_THRESHOLD_PASS) {
      return this.evaluateGpsData({
        accreditedAddress,
        actorType,
        addressDistance,
        eventName,
        gpsGeolocation,
        recyclerAccreditationDocument,
      });
    }

    // Tier 3: >30km — hard fail
    if (addressDistance > DISTANCE_THRESHOLD_SIMILARITY) {
      return [
        {
          ...GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
            'FAILED.INVALID_ADDRESS_DISTANCE',
            actorType,
            addressDistance,
          ),
          resultStatus: 'FAILED',
        },
      ];
    }

    // A passing GPS check cannot resolve the intermediate-band address result.
    const gpsFailures =
      actorType === MassIDActorType.RECYCLER && !isNil(gpsGeolocation)
        ? this.evaluateGpsData({
            accreditedAddress,
            actorType,
            addressDistance,
            eventName,
            gpsGeolocation,
            recyclerAccreditationDocument,
          }).filter((result) => result.resultStatus === 'FAILED')
        : [];

    if (!hasSameCountryAndState(eventAddress, accreditedAddress)) {
      return [
        {
          ...GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
            'FAILED.MISMATCHED_COUNTRY_OR_STATE',
            actorType,
            addressDistance,
          ),
          resultStatus: 'FAILED',
        },
        ...gpsFailures,
      ];
    }

    return [
      evaluateAddressSimilarityResult(eventAddress, accreditedAddress, {
        failed: (similarityPercent) =>
          GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
            'FAILED.FAILED_ADDRESS_SIMILARITY',
            actorType,
            addressDistance,
            similarityPercent,
          ),
        matched: (similarityPercent) => ({
          ...GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
            'REVIEW_REQUIRED.REVIEW_REQUIRED_WITH_ADDRESS_SIMILARITY',
            actorType,
            addressDistance,
            similarityPercent,
          ),
          resultStatus: 'REVIEW_REQUIRED',
        }),
      }),
      ...gpsFailures,
    ];
  }

  private evaluateGpsData({
    accreditedAddress,
    actorType,
    addressDistance,
    eventName,
    gpsGeolocation,
    recyclerAccreditationDocument,
  }: {
    accreditedAddress: DocumentAddressWithCoordinates;
    actorType: MassIDActorType;
    addressDistance: number | undefined;
    eventName:
      | typeof BoldDocumentEventName.DROP_OFF
      | typeof BoldDocumentEventName.PICK_UP;
    gpsGeolocation: Geolocation | undefined;
    recyclerAccreditationDocument: BoldDocument | undefined;
  }): EvaluateResultOutput[] {
    if (!isNil(gpsGeolocation) && actorType === MassIDActorType.RECYCLER) {
      const { latitudeException, longitudeException } =
        getGpsExceptionsFromRecyclerAccreditation(
          recyclerAccreditationDocument,
          eventName,
        );

      if (shouldSkipGpsValidation(latitudeException, longitudeException)) {
        return this.passedGpsResult(
          addressDistance,
          () =>
            RESULT_COMMENTS.passed.PASSED_WITH_GPS_EXCEPTION_NO_EVENT_COORDINATES(
              actorType,
            ),
          (distance) =>
            RESULT_COMMENTS.passed.PASSED_WITH_GPS_EXCEPTION(
              actorType,
              distance,
            ),
        );
      }
    }

    if (!isNil(gpsGeolocation)) {
      const gpsDistance = calculateDistance(accreditedAddress, gpsGeolocation);

      if (gpsDistance > GPS_MAX_ALLOWED_DISTANCE) {
        return [
          {
            ...pickGpsComment(
              addressDistance,
              () =>
                GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
                  'FAILED.INVALID_GPS_DISTANCE_NO_EVENT_COORDINATES',
                  actorType,
                  gpsDistance,
                ),
              () =>
                GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
                  'FAILED.INVALID_GPS_DISTANCE',
                  actorType,
                  gpsDistance,
                ),
            ),
            resultStatus: 'FAILED',
          },
        ];
      }

      return this.passedGpsResult(
        addressDistance,
        () =>
          RESULT_COMMENTS.passed.PASSED_WITH_GPS_NO_EVENT_COORDINATES(
            actorType,
            gpsDistance,
          ),
        (distance) =>
          RESULT_COMMENTS.passed.PASSED_WITH_GPS(
            actorType,
            distance,
            gpsDistance,
          ),
      );
    }

    return this.passedGpsResult(
      addressDistance,
      () =>
        RESULT_COMMENTS.passed.PASSED_WITHOUT_GPS_NO_EVENT_COORDINATES(
          actorType,
        ),
      (distance) =>
        RESULT_COMMENTS.passed.PASSED_WITHOUT_GPS(actorType, distance),
    );
  }

  private evaluateResult({
    accreditationDocuments,
    massIDAuditDocument,
    participantsAddressData,
  }: RuleSubject): EvaluateResultOutput {
    const results = participantsAddressData.flatMap((addressData) =>
      this.evaluateAddressData(
        addressData.actorType,
        addressData,
        massIDAuditDocument,
        accreditationDocuments,
      ),
    );

    return this.aggregateResults(results);
  }

  private evaluateTextualAddressWithoutCoordinates({
    accreditedAddress,
    actorType,
    eventAddress,
    eventName,
    recyclerAccreditationDocument,
  }: {
    accreditedAddress: DocumentAddressWithCoordinates;
    actorType: MassIDActorType;
    eventAddress: DocumentAddress;
    eventName:
      | typeof BoldDocumentEventName.DROP_OFF
      | typeof BoldDocumentEventName.PICK_UP;
    recyclerAccreditationDocument: BoldDocument | undefined;
  }): EvaluateResultOutput {
    if (!hasSameCountryAndState(eventAddress, accreditedAddress)) {
      return {
        ...GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
          'FAILED.MISMATCHED_COUNTRY_OR_STATE_NO_EVENT_COORDINATES',
          actorType,
        ),
        resultStatus: 'FAILED',
      };
    }

    const similarityResult = evaluateAddressSimilarityResult(
      eventAddress,
      accreditedAddress,
      {
        failed: (similarityPercent) =>
          GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.result(
            'FAILED.FAILED_ADDRESS_SIMILARITY_NO_EVENT_COORDINATES',
            actorType,
            similarityPercent,
          ),
        matched: (similarityPercent) => ({
          resultComment:
            RESULT_COMMENTS.passed.PASSED_WITH_ADDRESS_SIMILARITY_NO_EVENT_COORDINATES(
              actorType,
              similarityPercent,
            ),
          resultStatus: 'PASSED',
        }),
      },
    );

    if (
      similarityResult.resultStatus !== 'FAILED' ||
      actorType !== MassIDActorType.RECYCLER ||
      eventName !== DROP_OFF
    ) {
      return similarityResult;
    }

    const approvedAddressEquivalence = findApprovedAddressEquivalence(
      recyclerAccreditationDocument,
      eventAddress,
    );

    if (isNil(approvedAddressEquivalence)) {
      return similarityResult;
    }

    return {
      resultComment:
        RESULT_COMMENTS.passed.PASSED_WITH_APPROVED_ADDRESS_EQUIVALENCE_NO_EVENT_COORDINATES(
          actorType,
          approvedAddressEquivalence['Approved Address'],
          approvedAddressEquivalence.Reason,
        ),
      resultStatus: 'PASSED',
    };
  }

  private evaluateWithoutEventCoordinates({
    accreditedAddress,
    actorType,
    eventAddress,
    eventName,
    gpsGeolocation,
    recyclerAccreditationDocument,
  }: {
    accreditedAddress: DocumentAddressWithCoordinates;
    actorType: MassIDActorType;
    eventAddress: DocumentAddress;
    eventName:
      | typeof BoldDocumentEventName.DROP_OFF
      | typeof BoldDocumentEventName.PICK_UP;
    gpsGeolocation: Geolocation | undefined;
    recyclerAccreditationDocument: BoldDocument | undefined;
  }): EvaluateResultOutput[] {
    const textualResult = this.evaluateTextualAddressWithoutCoordinates({
      accreditedAddress,
      actorType,
      eventAddress,
      eventName,
      recyclerAccreditationDocument,
    });

    const gpsResults = this.evaluateGpsData({
      accreditedAddress,
      actorType,
      addressDistance: undefined,
      eventName,
      gpsGeolocation,
      recyclerAccreditationDocument,
    });

    return [textualResult, ...gpsResults];
  }

  private extractRequiredEvents(massIDDocument: BoldDocument) {
    const events = massIDDocument.externalEvents?.filter(
      eventNameIsAnyOf([DROP_OFF, PICK_UP]),
    );

    if (!isNonEmptyArray(events)) {
      throw this.processorErrors.getKnownError(
        GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.render(
          'ERROR.MASS_ID_DOCUMENT_DOES_NOT_CONTAIN_REQUIRED_EVENTS',
          massIDDocument.id,
        ),
      );
    }

    return events;
  }

  private async getRuleSubject(
    massIDAuditDocument: BoldDocument,
    documentQuery: DocumentQuery<BoldDocument> | undefined,
  ): Promise<RuleSubject> {
    const documents = await this.collectDocuments(documentQuery);
    const massIDDocument = this.validateMassIDDocument(
      documents.massIDDocument,
    );
    const pickUpAndDropOffEvents = this.extractRequiredEvents(massIDDocument);

    return {
      accreditationDocuments: documents.accreditationDocuments,
      massIDAuditDocument,
      participantsAddressData: this.buildParticipantsAddressData(
        pickUpAndDropOffEvents,
        massIDDocument,
        massIDAuditDocument,
        documents.accreditationDocuments,
      ),
    };
  }

  private passedGpsResult(
    addressDistance: number | undefined,
    noCoord: () => string,
    withCoord: (distance: number) => string,
  ): EvaluateResultOutput[] {
    return [
      {
        resultComment: pickGpsComment(addressDistance, noCoord, withCoord),
        resultStatus: 'PASSED',
      },
    ];
  }

  private shouldSkipWasteGeneratorValidation(
    addressData: ParticipantAddressData,
    massIDAuditDocument: BoldDocument,
    accreditationDocuments: BoldDocument[],
  ): boolean {
    if (addressData.actorType !== MassIDActorType.WASTE_GENERATOR) {
      return false;
    }

    const verificationDocumentExists = Boolean(
      hasVerificationDocument(
        massIDAuditDocument,
        addressData.participantId,
        addressData.actorType,
        accreditationDocuments,
      ),
    );

    return !verificationDocumentExists || isNil(addressData.accreditedAddress);
  }

  private validateMassIDDocument(
    massIDDocument: BoldDocument | undefined,
  ): BoldDocument {
    if (isNil(massIDDocument)) {
      throw this.processorErrors.getKnownError(
        GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.render(
          'ERROR.MASS_ID_DOCUMENT_NOT_FOUND',
        ),
      );
    }

    return massIDDocument;
  }
}
