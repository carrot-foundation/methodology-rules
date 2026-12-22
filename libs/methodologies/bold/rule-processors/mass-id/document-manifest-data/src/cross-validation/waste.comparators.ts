import type {
  ExtractionConfidence,
  ReviewReason,
} from '@carrot-fndn/shared/document-extractor';
import type { WasteTypeEntryData } from '@carrot-fndn/shared/document-extractor-transport-manifest';
import type { BoldDocumentEvent } from '@carrot-fndn/shared/methodologies/bold/types';

import { decimalMassDifference } from '@carrot-fndn/shared/helpers';
import BigNumber from 'bignumber.js';

import type {
  WasteQuantityComparison,
  WasteTypeComparison,
  WasteTypeEntry,
} from '../document-manifest-data.result-content.types';
import type { FieldValidationResult } from './cross-validation.helpers';
import type { ComparisonOutput } from './field.comparators';

import {
  computeCdfTotalKg,
  formatScoreAsPercent,
  matchWasteTypeEntry,
  normalizeDecimalQuantityToKg,
} from './cross-validation.helpers';

const buildWasteTypeDebugEntry = (
  entry: WasteTypeEntryData,
  eventWasteCode: string | undefined,
  eventWasteDescription: string | undefined,
): WasteTypeEntry => {
  const match = matchWasteTypeEntry(
    entry,
    eventWasteCode,
    eventWasteDescription,
  );

  return {
    descriptionSimilarity:
      match.descriptionSimilarity === null
        ? null
        : formatScoreAsPercent(match.descriptionSimilarity),
    extracted: entry.code
      ? `${entry.code} - ${entry.description}`
      : entry.description,
    isCodeMatch: match.isCodeMatch,
    isMatch: match.isMatch,
  };
};

export const compareWasteType = (
  entries: undefined | WasteTypeEntryData[],
  eventCode: string | undefined,
  eventDescription: string | undefined,
  options: {
    confidence?: ExtractionConfidence | null;
    notExtractedReason?: ReviewReason;
    onMismatch: (parameters: {
      eventClassification: string;
      extractedEntries: string;
    }) => ReviewReason;
    skipValidation?: boolean;
  },
): ComparisonOutput<WasteTypeComparison> => {
  const trimmedEventCode = eventCode?.trim() || undefined;
  const trimmedEventDescription = eventDescription?.trim() || undefined;

  const debugEntries =
    entries?.map((entry) =>
      buildWasteTypeDebugEntry(
        entry,
        trimmedEventCode,
        trimmedEventDescription,
      ),
    ) ?? null;

  const debug: WasteTypeComparison = {
    ...(options.confidence !== undefined && { confidence: options.confidence }),
    entries: debugEntries,
    eventCode: trimmedEventCode ?? null,
    eventDescription: trimmedEventDescription ?? null,
    isMatch: debugEntries?.some((e) => e.isMatch === true) ?? null,
  };

  if (options.skipValidation === true) {
    return { debug, validation: [] };
  }

  if (!entries || entries.length === 0) {
    return {
      debug,
      validation:
        options.notExtractedReason &&
        (trimmedEventCode !== undefined ||
          trimmedEventDescription !== undefined)
          ? [{ reviewReason: options.notExtractedReason }]
          : [],
    };
  }

  if (!trimmedEventCode && !trimmedEventDescription) {
    return { debug, validation: [] };
  }

  const meaningfulEntries = entries.filter(
    (e) => e.code?.trim() || e.description.trim(),
  );

  if (meaningfulEntries.length === 0) {
    return {
      debug,
      validation: options.notExtractedReason
        ? [{ reviewReason: options.notExtractedReason }]
        : [],
    };
  }

  if (debug.isMatch === true) {
    return { debug, validation: [] };
  }

  const extractedSummary = meaningfulEntries
    .map((e) => {
      const code = e.code?.trim();
      const description = e.description.trim();

      return code ? `${code} - ${description}` : description;
    })
    .join(', ');

  const eventSummary = [trimmedEventCode, trimmedEventDescription]
    .filter(Boolean)
    .join(' - ');

  const reason = {
    ...options.onMismatch({
      eventClassification: eventSummary,
      extractedEntries: extractedSummary,
    }),
    comparedFields: [
      {
        event: eventSummary,
        extracted: extractedSummary,
        field: 'wasteType',
      },
    ],
  };

  const isCodeMismatch =
    trimmedEventCode !== undefined &&
    meaningfulEntries.every((e) => e.code?.trim()) &&
    debug.entries?.every((e) => e.isCodeMatch !== true) === true;

  return {
    debug,
    validation:
      options.confidence === 'high' && isCodeMismatch
        ? [{ failReason: reason }]
        : [{ reviewReason: reason }],
  };
};

const getWeighingValueKg = (
  weighingEvents: Pick<BoldDocumentEvent, 'value'>[],
): number | undefined =>
  weighingEvents.find((e) => e.value !== undefined && e.value > 0)?.value;

const WEIGHT_TOLERANCE_KG = 0.01;
const WEIGHT_MINIMUM_FRACTION = 0.8;

type WeighingPosition = 'above' | 'far-below' | 'within';

const getWeighingPosition = (
  extractedKg: BigNumber,
  weighingValue: number,
  checkLowerBound: boolean,
): WeighingPosition => {
  if (
    decimalMassDifference(weighingValue, extractedKg).gt(WEIGHT_TOLERANCE_KG)
  ) {
    return 'above';
  }

  return checkLowerBound &&
    decimalMassDifference(
      extractedKg.times(WEIGHT_MINIMUM_FRACTION),
      weighingValue,
    ).gt(WEIGHT_TOLERANCE_KG)
    ? 'far-below'
    : 'within';
};

type WeightReasonOptions = {
  notExtractedReason?: ReviewReason;
  // Opt-in lower bound: set only when the extracted quantity belongs to this weighing (MTR). A CDF quantity is a batch total over many masses.
  onFarBelow?: (parameters: {
    extractedQuantityKg: string;
    weighingWeight: string;
  }) => ReviewReason;
  onMismatch: (parameters: {
    extractedQuantityKg: string;
    weighingWeight: string;
  }) => ReviewReason;
  skipValidation?: boolean;
};

const buildWeightValidation = (
  extractedKg: BigNumber | undefined,
  weighingValue: number | undefined,
  options: WeightReasonOptions,
): FieldValidationResult[] => {
  if (options.skipValidation === true) {
    return [];
  }

  if (extractedKg === undefined) {
    return options.notExtractedReason && weighingValue !== undefined
      ? [{ reviewReason: options.notExtractedReason }]
      : [];
  }

  if (weighingValue === undefined) {
    return [];
  }

  const position = getWeighingPosition(
    extractedKg,
    weighingValue,
    options.onFarBelow !== undefined,
  );

  if (position === 'within') {
    return [];
  }

  // 'far-below' is only reported when onFarBelow is set
  const onReason =
    position === 'above' ? options.onMismatch : options.onFarBelow!;

  return [
    {
      reviewReason: {
        ...onReason({
          extractedQuantityKg: extractedKg.toString(),
          weighingWeight: weighingValue.toString(),
        }),
        comparedFields: [
          {
            event: `${weighingValue} kg`,
            extracted: `${extractedKg.toString()} kg`,
            field: 'wasteQuantity',
          },
        ],
      },
    },
  ];
};

// A manifest can repeat a waste type across rows (e.g. one at 0 kg); one row must cover the weighing,
// so prefer a row whose bounds hold it and otherwise fall back to the largest.
const findMatchedEntry = (
  entries: WasteTypeEntryData[],
  eventCode: string | undefined,
  eventDescription: string | undefined,
  weighingValue: number | undefined,
  checkLowerBound: boolean,
): undefined | WasteTypeEntryData => {
  let largestEntry: undefined | WasteTypeEntryData;
  let largestKg = new BigNumber(Number.NEGATIVE_INFINITY);
  let coveringEntry: undefined | WasteTypeEntryData;

  for (const entry of entries) {
    if (
      entry.quantity === undefined ||
      !matchWasteTypeEntry(entry, eventCode, eventDescription).isMatch
    ) {
      continue;
    }

    const quantityKg =
      normalizeDecimalQuantityToKg(entry.quantity, entry.unit) ??
      new BigNumber(Number.NEGATIVE_INFINITY);

    if (largestEntry === undefined || quantityKg.gt(largestKg)) {
      largestEntry = entry;
      largestKg = quantityKg;
    }

    if (
      checkLowerBound &&
      coveringEntry === undefined &&
      weighingValue !== undefined &&
      quantityKg.isFinite() &&
      getWeighingPosition(quantityKg, weighingValue, true) === 'within'
    ) {
      coveringEntry = entry;
    }
  }

  return coveringEntry ?? largestEntry;
};

export const compareWasteQuantity = (
  entries: undefined | WasteTypeEntryData[],
  eventCode: string | undefined,
  eventDescription: string | undefined,
  weighingEvents: Pick<BoldDocumentEvent, 'value'>[],
  options: WeightReasonOptions & {
    allowBatchTotal?: boolean;
    confidence?: ExtractionConfidence | null;
  },
): ComparisonOutput<null | WasteQuantityComparison> => {
  const weighingValue = getWeighingValueKg(weighingEvents);

  if (!entries || entries.length === 0) {
    return {
      debug: null,
      validation: buildWeightValidation(undefined, weighingValue, options),
    };
  }

  // Strategy 1: match by waste type
  const trimmedEventCode = eventCode?.trim() || undefined;
  const trimmedEventDescription = eventDescription?.trim() || undefined;

  const matchedEntry = findMatchedEntry(
    entries,
    trimmedEventCode,
    trimmedEventDescription,
    weighingValue,
    options.onFarBelow !== undefined,
  );

  if (matchedEntry?.quantity !== undefined) {
    const normalizedKg = normalizeDecimalQuantityToKg(
      matchedEntry.quantity,
      matchedEntry.unit,
    );
    const isMatch =
      normalizedKg !== undefined && weighingValue !== undefined
        ? getWeighingPosition(
            normalizedKg,
            weighingValue,
            options.onFarBelow !== undefined,
          ) === 'within'
        : null;

    return {
      debug: {
        confidence: options.confidence ?? null,
        event: weighingValue ?? null,
        extracted: normalizedKg?.toNumber() ?? null,
        extractedQuantity: matchedEntry.quantity,
        extractedUnit: matchedEntry.unit ?? null,
        isMatch,
        source: 'matched-entry',
      },
      validation: buildWeightValidation(normalizedKg, weighingValue, options),
    };
  }

  // Only a CDF can pool rows. An MTR fallback needs one row with the event code.
  const canUseTotal =
    options.allowBatchTotal === true ||
    (entries.length === 1 &&
      entries.every(
        (entry) =>
          matchWasteTypeEntry(entry, trimmedEventCode, trimmedEventDescription)
            .isCodeMatch === true,
      ));
  const { hasValidQuantity, totalKg } = computeCdfTotalKg(
    canUseTotal ? entries : [],
  );
  const extractedKg = hasValidQuantity ? totalKg : undefined;
  const isMatch =
    extractedKg !== undefined && weighingValue !== undefined
      ? getWeighingPosition(
          extractedKg,
          weighingValue,
          options.onFarBelow !== undefined,
        ) === 'within'
      : null;

  return {
    debug: {
      confidence: options.confidence ?? null,
      event: weighingValue ?? null,
      extracted: extractedKg?.toNumber() ?? null,
      extractedQuantity: null,
      extractedUnit: null,
      isMatch,
      source: 'total-weight',
    },
    validation: buildWeightValidation(extractedKg, weighingValue, options),
  };
};
