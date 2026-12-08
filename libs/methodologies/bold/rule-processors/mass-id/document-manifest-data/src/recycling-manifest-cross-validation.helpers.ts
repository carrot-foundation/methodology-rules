import {
  type BaseExtractedData,
  type ExtractionOutput,
  hasHighConfidenceField,
} from '@carrot-fndn/shared/document-extractor';
import {
  CDF_ALL_FIELDS,
  type CdfExtractedData,
} from '@carrot-fndn/shared/document-extractor-recycling-manifest';
import {
  getTimezoneFromAddress,
  isNonEmptyString,
  normalizeDateToISO,
} from '@carrot-fndn/shared/helpers';
import {
  BoldApprovedExceptionType,
  BoldAttributeName,
  type BoldDocumentEvent,
} from '@carrot-fndn/shared/methodologies/bold/types';

import type { DocumentManifestEventSubject } from './document-manifest-data.helpers';
import type { CdfCrossValidation } from './document-manifest-data.result-content.types';

import {
  buildLowConfidenceResponse,
  collectResults,
  compareEntity,
  compareIssueDate,
  compareMtrNumbers,
  comparePeriod,
  compareStringField,
  compareWasteQuantity,
  compareWasteType,
  computeCdfTotalKg,
  type CrossValidationResponse,
  type EntityComparisonReasons,
  getParticipantNames,
  getWasteClassification,
} from './cross-validation';
import {
  RESULT_COMMENTS,
  REVIEW_REASONS,
} from './document-manifest-data.constants';
import {
  getLayoutValidationConfig,
  hasRecyclingManifestException,
} from './document-manifest-data.helpers';

export interface CdfCrossValidationEventData extends DocumentManifestEventSubject {
  dropOffEvent: BoldDocumentEvent | undefined;
  manifestType: 'cdf';
  mtrDocumentNumbers: string[];
  pickUpEvent: BoldDocumentEvent | undefined;
  recyclerEvent: BoldDocumentEvent | undefined;
  wasteGeneratorEvent: BoldDocumentEvent | undefined;
  weighingEvents: BoldDocumentEvent[];
}

export const isCdfEventData = (
  eventData: DocumentManifestEventSubject,
): eventData is CdfCrossValidationEventData =>
  'manifestType' in eventData &&
  (eventData as { manifestType: unknown }).manifestType === 'cdf';

export const collectMtrDocumentNumbers = (
  documentManifestEvents: DocumentManifestEventSubject[],
): string[] => [
  ...new Set(
    documentManifestEvents
      .filter((e) => e.documentType?.toString().trim() === 'MTR')
      .map((e) => e.documentNumber?.toString().trim())
      .filter((value): value is string => isNonEmptyString(value)),
  ),
];

const buildCdfPassMessage = (
  extractedData: CdfExtractedData,
  eventData: CdfCrossValidationEventData,
): string | undefined => {
  if (!extractedData.wasteEntries) {
    return undefined;
  }

  const { hasValidQuantity, totalKg } = computeCdfTotalKg(
    extractedData.wasteEntries.parsed,
  );

  if (!hasValidQuantity) {
    return undefined;
  }

  return RESULT_COMMENTS.VALID_ATTACHMENT_DECLARATION({
    documentNumber: eventData.documentNumber?.toString() ?? '',
    documentType: eventData.documentType?.toString() ?? '',
    issueDate: eventData.issueDateAttribute?.value?.toString() ?? '',
    value: totalKg.toNumber(),
  });
};

export const validateCdfExtractedData = (
  extractionResult: ExtractionOutput<BaseExtractedData>,
  eventData: CdfCrossValidationEventData,
  {
    allowOmittedCdfIssueYear = true,
  }: { allowOmittedCdfIssueYear?: boolean } = {},
): CrossValidationResponse => {
  const extractedData = extractionResult.data as CdfExtractedData;

  if (!hasHighConfidenceField(extractedData, CDF_ALL_FIELDS)) {
    return buildLowConfidenceResponse(
      extractionResult.data.extractionConfidence,
    );
  }

  const layoutValidationConfig = getLayoutValidationConfig(
    extractionResult.layoutId,
  );

  const eventIssueDate = eventData.issueDateAttribute?.value?.toString();
  const recyclerTimezone = getTimezoneFromAddress(
    eventData.recyclerCountryCode ?? 'BR',
  );

  const { code: eventWasteCode, description: eventWasteDescription } =
    getWasteClassification(eventData.pickUpEvent);

  const dropOffTimezone = getTimezoneFromAddress(
    eventData.dropOffEvent?.address.countryCode ?? 'BR',
    eventData.dropOffEvent?.address.countryState,
  );

  const cdfIssueYear =
    allowOmittedCdfIssueYear &&
    extractedData.issueDate?.confidence === 'high' &&
    !extractedData.issueDate.hasIncompleteToken
      ? /^(\d{4})-/.exec(
          normalizeDateToISO(extractedData.issueDate.parsed) ?? '',
        )?.[1]
      : undefined;

  const documentNumber = compareStringField(
    extractedData.documentNumber,
    eventData.documentNumber?.toString(),
    {
      compareFn: (extracted, event) =>
        extracted === event ||
        (cdfIssueYear !== undefined &&
          !extractedData.documentNumber?.hasIncompleteToken &&
          extracted === `${event}/${cdfIssueYear}`) ||
        (hasRecyclingManifestException(
          eventData.approvedExceptions,
          BoldAttributeName.DOCUMENT_NUMBER,
          BoldApprovedExceptionType.DOCUMENT_NUMBER_WITHOUT_YEAR_SUFFIX,
        ) &&
          extracted.replace(/\/\d{4}$/, '') === event),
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
    recyclerTimezone,
  );

  const recyclerReasons: EntityComparisonReasons = {
    name: {
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Recycler" participant',
        field: 'recycler name',
      }),
    },
    taxId: {
      mismatchReason: REVIEW_REASONS.RECYCLER_TAX_ID_MISMATCH,
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: '"Recycler" participant',
        field: 'recycler tax ID',
      }),
    },
  };

  const recycler = compareEntity(
    extractedData.recycler,
    getParticipantNames(eventData.recyclerEvent?.participant),
    eventData.recyclerEvent?.participant.taxId,
    recyclerReasons,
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

  const processingPeriod = comparePeriod(
    extractedData.processingPeriod,
    eventData.dropOffEvent?.externalCreatedAt,
    {
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: 'Drop-off event date',
        field: 'processing period',
      }),
      onMismatch: REVIEW_REASONS.DROP_OFF_DATE_OUTSIDE_PERIOD,
      timezone: dropOffTimezone,
    },
  );

  const wasteType = compareWasteType(
    extractedData.wasteEntries?.parsed,
    eventWasteCode,
    eventWasteDescription,
    {
      confidence: extractedData.wasteEntries?.confidence ?? null,
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: 'Pick-up event',
        field: 'waste type entries',
      }),
      onMismatch: REVIEW_REASONS.RECYCLING_MANIFEST_WASTE_TYPE_MISMATCH,
      skipValidation:
        layoutValidationConfig.unsupportedValidations?.includes('wasteType') ===
        true,
    },
  );

  const wasteQuantityWeight = compareWasteQuantity(
    extractedData.wasteEntries?.parsed,
    eventWasteCode,
    eventWasteDescription,
    eventData.weighingEvents,
    {
      confidence: extractedData.wasteEntries?.confidence ?? null,
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        field: 'waste quantity',
      }),
      onMismatch:
        REVIEW_REASONS.RECYCLING_MANIFEST_WASTE_QUANTITY_WEIGHT_MISMATCH,
      skipValidation:
        layoutValidationConfig.unsupportedValidations?.includes(
          'wasteQuantityWeight',
        ) === true,
    },
  );

  const mtrNumbers = compareMtrNumbers(
    extractedData.transportManifests,
    eventData.mtrDocumentNumbers,
    {
      notExtractedReason: REVIEW_REASONS.FIELD_NOT_EXTRACTED({
        context: 'MTR document numbers',
        field: 'transport manifest numbers',
      }),
      onMismatch: REVIEW_REASONS.MTR_NUMBER_NOT_IN_CDF,
      skipValidation:
        layoutValidationConfig.unsupportedValidations?.includes(
          'mtrNumbers',
        ) === true,
    },
  );

  const crossValidation: CdfCrossValidation = {
    documentNumber: documentNumber.debug,
    generator: generator.debug,
    issueDate: issueDate.debug,
    mtrNumbers: mtrNumbers.debug,
    processingPeriod: processingPeriod.debug,
    recycler: recycler.debug,
    wasteQuantityWeight: wasteQuantityWeight.debug,
    wasteType: wasteType.debug,
  };

  const { failReasons, reviewReasons } = collectResults([
    ...documentNumber.validation,
    ...issueDate.validation,
    ...recycler.validation,
    ...generator.validation,
    ...processingPeriod.validation,
    ...wasteType.validation,
    ...wasteQuantityWeight.validation,
    ...mtrNumbers.validation,
  ]);

  const passMessage =
    failReasons.length === 0 && reviewReasons.length === 0
      ? buildCdfPassMessage(extractedData, eventData)
      : undefined;

  const failMessages = failReasons.map((r) => r.description);

  return {
    crossValidation,
    extractionMetadata: { layoutConfig: layoutValidationConfig },
    failMessages,
    ...(failReasons.length > 0 && { failReasons }),
    ...(passMessage !== undefined && { passMessage }),
    ...(reviewReasons.length > 0 && { reviewReasons }),
    reviewRequired: reviewReasons.length > 0,
  };
};
