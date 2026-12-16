import { isDeepStrictEqual } from 'node:util';

import type {
  BaseExtractedData,
  ExtractedField,
  ExtractionOutput,
} from './document-extractor.types';

import {
  collectBlankFields,
  collectLowConfidenceFields,
  fieldReviewReasons,
  isExtractedEntityGroup,
  isExtractedEntityGroupArray,
  isExtractedField,
} from './confidence.helpers';
import {
  BLANK_FIELD_REASON_CODE_PREFIX,
  DOCUMENT_EXTRACTION_COMMENTS,
  type DocumentExtractionCommentKey,
  LOW_CONFIDENCE_REASON_CODE_PREFIX,
} from './document-extraction.constants';

export type TextLayerMergeResult<T extends BaseExtractedData> =
  | { data: T; outcome: 'filled' }
  | { mismatchedField: string; outcome: 'disagreement' }
  | { outcome: 'unverified' };

type FieldGroup = Record<string, unknown>;

const ANCHOR_FIELD_NAMES = new Set(['documentNumber', 'taxId']);

const isReadWithHighConfidence = (
  field: unknown,
): field is ExtractedField<unknown> =>
  isExtractedField(field) &&
  field.confidence === 'high' &&
  String(field.parsed ?? '').trim().length > 0;

const normalizeAnchor = (value: unknown): string =>
  String(value)
    .replaceAll(/[^\dA-Z]/gi, '')
    .toUpperCase();

const collectAnchors = (
  group: FieldGroup,
  prefix = '',
): Map<string, ExtractedField<unknown>> => {
  const anchors = new Map<string, ExtractedField<unknown>>();

  for (const [key, value] of Object.entries(group)) {
    if (isExtractedField(value) && ANCHOR_FIELD_NAMES.has(key)) {
      anchors.set(`${prefix}${key}`, value);
    } else if (isExtractedEntityGroup(value)) {
      for (const [path, field] of collectAnchors(value, `${prefix}${key}.`)) {
        anchors.set(path, field);
      }
    }
  }

  return anchors;
};

const fillGroup = (
  primary: FieldGroup,
  textLayer: FieldGroup,
  textLayerBlankFields: readonly string[] = [],
): FieldGroup => {
  const merged = { ...primary };

  for (const [key, candidate] of Object.entries(textLayer)) {
    // eslint-disable-next-line security/detect-object-injection
    const current = primary[key];

    if (isExtractedField(candidate)) {
      // Reconcile an explicit blank only when OCR found the label but no value.
      const confirmsBlank =
        textLayerBlankFields.includes(key) &&
        candidate.blank === true &&
        isExtractedField(current) &&
        current.blank !== true &&
        current.confidence === 'low' &&
        current.parsed === '' &&
        current.rawMatch === undefined;

      if (
        confirmsBlank ||
        (isReadWithHighConfidence(candidate) &&
          !isReadWithHighConfidence(current))
      ) {
        // eslint-disable-next-line security/detect-object-injection
        merged[key] = candidate;
      }
    } else if (isExtractedEntityGroup(candidate)) {
      // eslint-disable-next-line security/detect-object-injection
      merged[key] = isExtractedEntityGroup(current)
        ? fillGroup(current, candidate)
        : (current ?? candidate);
    } else if (
      current === undefined &&
      isExtractedEntityGroupArray(candidate)
    ) {
      // eslint-disable-next-line security/detect-object-injection
      merged[key] = candidate;
    }
  }

  return merged;
};

export const mergeTextLayerFields = <T extends BaseExtractedData>(
  primary: T,
  textLayer: T,
  textLayerBlankFields?: readonly string[],
): TextLayerMergeResult<T> => {
  const merged = fillGroup(
    primary as unknown as FieldGroup,
    textLayer as unknown as FieldGroup,
    textLayerBlankFields,
  );

  if (isDeepStrictEqual(merged, primary)) {
    return { outcome: 'unverified' };
  }

  const textLayerAnchors = collectAnchors(textLayer as unknown as FieldGroup);
  let agreedAnchors = 0;

  for (const [path, field] of collectAnchors(
    primary as unknown as FieldGroup,
  )) {
    const other = textLayerAnchors.get(path);

    const anchor = normalizeAnchor(field.parsed);

    if (
      !isReadWithHighConfidence(field) ||
      !isReadWithHighConfidence(other) ||
      anchor.length === 0
    ) {
      continue;
    }

    if (anchor !== normalizeAnchor(other.parsed)) {
      return { mismatchedField: path, outcome: 'disagreement' };
    }

    agreedAnchors += 1;
  }

  if (agreedAnchors === 0) {
    return { outcome: 'unverified' };
  }

  const rest = Object.fromEntries(
    Object.entries(merged).filter(([key]) => key !== 'blankFields'),
  );
  const blankFields = collectBlankFields(merged, Object.keys(merged));

  return {
    data: {
      ...rest,
      ...(blankFields.length > 0 && { blankFields }),
      lowConfidenceFields: collectLowConfidenceFields(
        merged,
        Object.keys(merged),
      ),
    } as unknown as T,
    outcome: 'filled',
  };
};

export const applyTextLayerMerge = <T extends BaseExtractedData>(
  output: ExtractionOutput<T>,
  merge: TextLayerMergeResult<T>,
): ExtractionOutput<T> => {
  if (merge.outcome === 'unverified') {
    return output;
  }

  if (merge.outcome === 'disagreement') {
    return {
      ...output,
      reviewReasons: [
        ...output.reviewReasons,
        {
          code: 'TEXT_LAYER_MISMATCH' satisfies DocumentExtractionCommentKey,
          description: DOCUMENT_EXTRACTION_COMMENTS.TEXT_LAYER_MISMATCH(
            merge.mismatchedField,
          ),
        },
      ],
      reviewRequired: true,
    };
  }

  const reviewReasons = [
    ...output.reviewReasons.filter(
      ({ code }) =>
        !code.startsWith(LOW_CONFIDENCE_REASON_CODE_PREFIX) &&
        !code.startsWith(BLANK_FIELD_REASON_CODE_PREFIX),
    ),
    ...fieldReviewReasons(merge.data),
  ];

  return {
    ...output,
    data: merge.data,
    reviewReasons,
    reviewRequired: reviewReasons.length > 0,
  };
};
