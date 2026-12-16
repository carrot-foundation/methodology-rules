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
import { stripAccents } from './text-parsing.helpers';

export type TextLayerMergeResult<T extends BaseExtractedData> =
  | UnmergedTextLayer
  | { data: T; filledWasteCode?: true; outcome: 'filled' };

type FieldGroup = Record<string, unknown>;

type UnmergedTextLayer =
  | { mismatchedField: string; outcome: 'disagreement' }
  | { outcome: 'unverified' };

type WasteCodeData = BaseExtractedData & {
  documentNumber?: unknown;
  wasteTypes?: unknown;
};

const ANCHOR_FIELD_NAMES = new Set(['documentNumber', 'taxId']);

export const WASTE_CODE_FIELD = 'wasteTypes[0].code';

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

const compareHighConfidenceFields = (
  primary: unknown,
  candidate: unknown,
): boolean | undefined => {
  if (
    !isReadWithHighConfidence(primary) ||
    !isReadWithHighConfidence(candidate)
  ) {
    return undefined;
  }

  const anchor = normalizeAnchor(primary.parsed);

  return anchor.length > 0
    ? anchor === normalizeAnchor(candidate.parsed)
    : undefined;
};

export const highConfidenceFieldsAgree = (
  primary: unknown,
  candidate: unknown,
): boolean => compareHighConfidenceFields(primary, candidate) === true;

const getSingleWasteEntry = ({ wasteTypes }: WasteCodeData) =>
  Array.isArray(wasteTypes) &&
  wasteTypes.length === 1 &&
  isExtractedEntityGroup(wasteTypes[0])
    ? wasteTypes[0]
    : undefined;

const readWasteDescription = (field: unknown): string =>
  isExtractedField(field) && typeof field.parsed === 'string'
    ? stripAccents(field.parsed).trim().replaceAll(/\s+/g, ' ').toUpperCase()
    : '';

const getRecoverableWasteEntry = (data: WasteCodeData) => {
  const entry = getSingleWasteEntry(data);

  if (!entry) {
    return;
  }

  const { code, quantity, unit } = entry;

  if (
    !isExtractedField(code) ||
    code.confidence !== 'low' ||
    code.blank === true ||
    !isReadWithHighConfidence(data.documentNumber) ||
    !isReadWithHighConfidence(quantity) ||
    !isReadWithHighConfidence(unit)
  ) {
    return;
  }

  const description = readWasteDescription(entry['description']);
  const fragment = /^(\d+)(?=\s|[-–]|$)/.exec(description)?.[0];

  if (!fragment) {
    return;
  }

  const descriptionWithoutCode = description
    .slice(fragment.length)
    .trimStart()
    .replace(/^[-–]/, '')
    .trim();

  return descriptionWithoutCode
    ? { description: descriptionWithoutCode, entry, fragment, quantity, unit }
    : undefined;
};

export const canRecoverSingleWasteCode = (data: WasteCodeData): boolean =>
  getRecoverableWasteEntry(data) !== undefined;

const equalConfidentRead = (
  primary: ExtractedField<unknown>,
  candidate: unknown,
): boolean =>
  isReadWithHighConfidence(candidate) && primary.parsed === candidate.parsed;

const mergeSingleWasteCode = (
  primary: WasteCodeData,
  secondary: WasteCodeData,
): FieldGroup | undefined => {
  const baseline = getRecoverableWasteEntry(primary);
  const candidate = getSingleWasteEntry(secondary);
  const code = candidate?.['code'];

  if (
    !baseline ||
    !candidate ||
    !isReadWithHighConfidence(code) ||
    typeof code.parsed !== 'string' ||
    !highConfidenceFieldsAgree(
      primary.documentNumber,
      secondary.documentNumber,
    ) ||
    !equalConfidentRead(baseline.quantity, candidate['quantity']) ||
    !equalConfidentRead(baseline.unit, candidate['unit']) ||
    !code.parsed.startsWith(baseline.fragment) ||
    readWasteDescription(candidate['description']) !== baseline.description
  ) {
    return undefined;
  }

  return { ...baseline.entry, code };
};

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

const shouldFillField = (
  current: unknown,
  candidate: ExtractedField<unknown>,
  allowBlank: boolean,
): boolean =>
  (isReadWithHighConfidence(candidate) && !isReadWithHighConfidence(current)) ||
  // Reconcile an explicit blank only when OCR found the label but no value.
  (allowBlank &&
    candidate.blank === true &&
    isExtractedField(current) &&
    current.blank !== true &&
    current.confidence === 'low' &&
    current.parsed === '' &&
    current.rawMatch === undefined);

const fillGroup = (
  primary: FieldGroup,
  textLayer: FieldGroup,
  blankFields: readonly string[],
  allowedFields?: ReadonlySet<string>,
  prefix = '',
): FieldGroup => {
  const merged = { ...primary };

  for (const [key, candidate] of Object.entries(textLayer)) {
    // eslint-disable-next-line security/detect-object-injection
    const current = primary[key];

    if (isExtractedField(candidate)) {
      if (
        (!allowedFields || allowedFields.has(`${prefix}${key}`)) &&
        shouldFillField(current, candidate, blankFields.includes(key))
      ) {
        // eslint-disable-next-line security/detect-object-injection
        merged[key] = candidate;
      }
    } else if (
      isExtractedEntityGroup(candidate) &&
      (!allowedFields || isExtractedEntityGroup(current))
    ) {
      // eslint-disable-next-line security/detect-object-injection
      merged[key] = isExtractedEntityGroup(current)
        ? fillGroup(current, candidate, [], allowedFields, `${prefix}${key}.`)
        : (current ?? candidate);
    } else if (
      !allowedFields &&
      current === undefined &&
      isExtractedEntityGroupArray(candidate)
    ) {
      // eslint-disable-next-line security/detect-object-injection
      merged[key] = candidate;
    }
  }

  return merged;
};

export const compareDocumentAnchors = (
  primary: BaseExtractedData,
  textLayer: BaseExtractedData,
): UnmergedTextLayer | { outcome: 'matched' } => {
  const textLayerAnchors = collectAnchors(textLayer as unknown as FieldGroup);
  let agreedAnchors = 0;

  for (const [path, field] of collectAnchors(
    primary as unknown as FieldGroup,
  )) {
    const agrees = compareHighConfidenceFields(
      field,
      textLayerAnchors.get(path),
    );

    if (agrees === undefined) {
      continue;
    }

    if (!agrees) {
      return { mismatchedField: path, outcome: 'disagreement' };
    }

    agreedAnchors += 1;
  }

  return { outcome: agreedAnchors === 0 ? 'unverified' : 'matched' };
};

export const mergeTextLayerFields = <T extends BaseExtractedData>(
  primary: T,
  textLayer: T,
  textLayerBlankFields: readonly string[] = [],
  allowedFields?: ReadonlySet<string>,
): TextLayerMergeResult<T> => {
  const merged = fillGroup(
    primary as unknown as FieldGroup,
    textLayer as unknown as FieldGroup,
    textLayerBlankFields,
    allowedFields,
  );
  const wasteEntry =
    !allowedFields || allowedFields.has(WASTE_CODE_FIELD)
      ? mergeSingleWasteCode(primary, textLayer)
      : undefined;

  if (wasteEntry) {
    merged['wasteTypes'] = [wasteEntry];
  }

  if (isDeepStrictEqual(merged, primary)) {
    return { outcome: 'unverified' };
  }

  const anchors = compareDocumentAnchors(primary, textLayer);

  if (anchors.outcome !== 'matched') {
    return anchors;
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
    ...(wasteEntry && { filledWasteCode: true }),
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
