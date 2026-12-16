import type { NonEmptyString } from '@carrot-fndn/shared/types';

import type { ReviewReason } from './cross-validation.types';
import type {
  BaseExtractedData,
  BoldDocumentType,
  ExtractedField,
  ExtractionConfidence,
  ExtractionOutput,
} from './document-extractor.types';

import {
  BLANK_FIELD_REASON_CODE_PREFIX,
  DOCUMENT_EXTRACTION_COMMENTS,
  type DocumentExtractionCommentKey,
  LOW_CONFIDENCE_REASON_CODE_PREFIX,
} from './document-extraction.constants';

const LAYOUT_MATCH_THRESHOLD = 0.3;
const LAYOUT_REVIEW_THRESHOLD = 0.5;
const TEXTRACT_CONFIDENCE_THRESHOLD = 90;

export const createExtractedField = <T>(
  value: T,
  confidence: ExtractionConfidence,
  rawMatch?: string,
): ExtractedField<T> => {
  const field: ExtractedField<T> = {
    confidence,
    parsed: value,
  };

  if (rawMatch !== undefined) {
    field.rawMatch = rawMatch;
  }

  return field;
};

export const createHighConfidenceField = <T>(
  value: T,
  rawMatch?: string,
): ExtractedField<T> => createExtractedField(value, 'high', rawMatch);

export const createLowConfidenceField = <T>(
  value: T,
  rawMatch?: string,
): ExtractedField<T> => createExtractedField(value, 'low', rawMatch);

export const createBlankField = <T>(value: T): ExtractedField<T> => ({
  blank: true,
  confidence: 'low',
  parsed: value,
});

export const textractConfidenceToExtraction = (
  confidence: number,
): ExtractionConfidence =>
  confidence >= TEXTRACT_CONFIDENCE_THRESHOLD ? 'high' : 'low';

export const createFieldFromTextractConfidence = <T>(
  value: T,
  textractConfidence: number,
  rawMatch?: string,
): ExtractedField<T> =>
  createExtractedField(
    value,
    textractConfidenceToExtraction(textractConfidence),
    rawMatch,
  );

export const mergeConfidence = (
  parsingConfidence: ExtractionConfidence,
  textractConfidence: number,
): ExtractionConfidence =>
  parsingConfidence === 'low' ||
  textractConfidence < TEXTRACT_CONFIDENCE_THRESHOLD
    ? 'low'
    : 'high';

export const calculateOverallConfidence = (
  fields: Array<ExtractedField<unknown> | undefined>,
): ExtractionConfidence => {
  const definedFields = fields.filter(
    (field): field is ExtractedField<unknown> =>
      field !== undefined && field.blank !== true,
  );

  if (definedFields.length === 0) {
    return 'low';
  }

  const hasLowConfidence = definedFields.some(
    (field) => field.confidence === 'low',
  );

  return hasLowConfidence ? 'low' : 'high';
};

export const isExtractedField = (
  value: unknown,
): value is ExtractedField<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  'parsed' in value &&
  'confidence' in value;

export const isExtractedEntityGroup = (
  value: unknown,
): value is Record<string, ExtractedField<unknown>> =>
  typeof value === 'object' &&
  value !== null &&
  !('parsed' in value) &&
  Object.values(value as Record<string, unknown>).some((v) =>
    isExtractedField(v),
  );

export const isExtractedEntityGroupArray = (
  value: unknown,
): value is Array<Record<string, unknown>> =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((item) => isExtractedEntityGroup(item));

const isLowConfidenceRead = (field: unknown): boolean =>
  isExtractedField(field) && field.confidence === 'low' && field.blank !== true;

const groupHasHighConfidenceField = (group: Record<string, unknown>): boolean =>
  Object.values(group).some(
    (subField) => isExtractedField(subField) && subField.confidence === 'high',
  );

export const hasHighConfidenceField = <T extends object>(
  data: T,
  fieldNames: readonly (keyof T)[],
): boolean =>
  fieldNames.some((fieldName) => {
    // eslint-disable-next-line security/detect-object-injection
    const field: unknown = data[fieldName];

    if (isExtractedField(field)) {
      return field.confidence === 'high';
    }

    if (Array.isArray(field)) {
      return field.some(
        (entry) =>
          isExtractedEntityGroup(entry) && groupHasHighConfidenceField(entry),
      );
    }

    return isExtractedEntityGroup(field) && groupHasHighConfidenceField(field);
  });

const isBlankRead = (field: unknown): boolean =>
  isExtractedField(field) && field.blank === true;

const collectFromGroup = (
  group: Record<string, unknown>,
  prefix: string,
  matches: (field: unknown) => boolean,
): string[] =>
  Object.entries(group)
    .filter(([, subField]) => matches(subField))
    .map(([subKey]) => `${prefix}.${subKey}`);

// Names the matching fields, including those nested in an entity group or a list of groups.
const collectFields = (
  data: Record<string, unknown>,
  fieldNames: readonly string[],
  matches: (field: unknown) => boolean,
): string[] =>
  fieldNames.flatMap((fieldName) => {
    // eslint-disable-next-line security/detect-object-injection
    const field = data[fieldName];

    if (isExtractedField(field)) {
      return matches(field) ? [fieldName] : [];
    }

    if (Array.isArray(field) && isExtractedEntityGroupArray(field)) {
      return field.flatMap((entry, index) =>
        collectFromGroup(entry, `${fieldName}[${String(index)}]`, matches),
      );
    }

    return isExtractedEntityGroup(field)
      ? collectFromGroup(field, fieldName, matches)
      : [];
  });

export const collectLowConfidenceFields = (
  data: Record<string, unknown>,
  fieldNames: readonly string[],
): string[] => collectFields(data, fieldNames, isLowConfidenceRead);

export const collectBlankFields = (
  data: Record<string, unknown>,
  fieldNames: readonly string[],
): string[] => collectFields(data, fieldNames, isBlankRead);

export const collectMissingRequiredFields = (
  data: Record<string, unknown>,
  requiredFieldNames: string[],
): string[] =>
  requiredFieldNames.filter((fieldName) => {
    const field = data[fieldName];

    return field === undefined;
  });

const toUpperSnakeCase = (fieldName: string): string =>
  fieldName
    .replaceAll(/([A-Z])/g, '_$1')
    .toUpperCase()
    .replace(/^_/, '');

export const lowConfidenceReviewReason = (field: string): ReviewReason => ({
  code: `${LOW_CONFIDENCE_REASON_CODE_PREFIX}${toUpperSnakeCase(field)}`,
  description: DOCUMENT_EXTRACTION_COMMENTS.LOW_CONFIDENCE_FIELD(field),
});

export const blankFieldReviewReason = (field: string): ReviewReason => ({
  code: `${BLANK_FIELD_REASON_CODE_PREFIX}${toUpperSnakeCase(field)}`,
  description: DOCUMENT_EXTRACTION_COMMENTS.BLANK_FIELD(field),
});

export const fieldReviewReasons = (data: BaseExtractedData): ReviewReason[] => [
  ...data.lowConfidenceFields.map((field) => lowConfidenceReviewReason(field)),
  ...(data.blankFields ?? []).map((field) => blankFieldReviewReason(field)),
];

export const buildExtractionOutput = <T extends BaseExtractedData>(
  data: T,
  layoutMatchScore: number,
): ExtractionOutput<T> => {
  const reviewReasons = fieldReviewReasons(data);

  if (layoutMatchScore < LAYOUT_REVIEW_THRESHOLD) {
    reviewReasons.push({
      code: 'LOW_LAYOUT_MATCH_SCORE' satisfies DocumentExtractionCommentKey,
      description: DOCUMENT_EXTRACTION_COMMENTS.LOW_LAYOUT_MATCH_SCORE(
        layoutMatchScore,
        LAYOUT_REVIEW_THRESHOLD,
      ),
    });
  }

  return {
    data,
    reviewReasons,
    reviewRequired: reviewReasons.length > 0,
  };
};

export const calculateMatchScore = (
  text: string,
  patterns: RegExp[],
): number => {
  if (patterns.length === 0) {
    return 0;
  }

  const matchedCount = patterns.filter((pattern) => pattern.test(text)).length;

  return matchedCount / patterns.length;
};

export const isAboveMatchThreshold = (score: number): boolean =>
  score >= LAYOUT_MATCH_THRESHOLD;

export const MATCH_THRESHOLDS = {
  layout: LAYOUT_MATCH_THRESHOLD,
  review: LAYOUT_REVIEW_THRESHOLD,
  textractConfidence: TEXTRACT_CONFIDENCE_THRESHOLD,
} as const;

export interface FinalizeExtractionInput<T extends BaseExtractedData> {
  allFields: readonly string[];
  confidenceFields: Array<ExtractedField<unknown> | undefined>;
  documentType: BoldDocumentType;
  matchScore: number;
  partialData: Partial<T>;
  rawText: NonEmptyString;
}

export const finalizeExtraction = <T extends BaseExtractedData>(
  input: FinalizeExtractionInput<T>,
): ExtractionOutput<T> => {
  const {
    allFields,
    confidenceFields,
    documentType,
    matchScore,
    partialData,
    rawText,
  } = input;

  const lowConfidenceFields = collectLowConfidenceFields(partialData, [
    ...allFields,
  ]);
  const blankFields = collectBlankFields(partialData, allFields);
  const extractionConfidence = calculateOverallConfidence(confidenceFields);

  const data: T = {
    ...partialData,
    ...(blankFields.length > 0 && { blankFields }),
    documentType,
    extractionConfidence,
    lowConfidenceFields,
    rawText,
  } as T;

  return buildExtractionOutput(data, matchScore);
};
