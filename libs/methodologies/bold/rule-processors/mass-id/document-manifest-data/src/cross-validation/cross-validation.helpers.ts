import type { WasteTypeEntryData } from '@carrot-fndn/shared/document-extractor-transport-manifest';
import type { BoldDocumentEvent } from '@carrot-fndn/shared/methodologies/bold/types';
import type { DocumentAddress } from '@carrot-fndn/shared/types';

import { type ReviewReason } from '@carrot-fndn/shared/document-extractor';
import { isNameMatch } from '@carrot-fndn/shared/helpers';
import { getEventAttributeValue } from '@carrot-fndn/shared/methodologies/bold/getters';
import { BoldAttributeName } from '@carrot-fndn/shared/methodologies/bold/types';
import BigNumber from 'bignumber.js';

import type { ValidationResult } from '../document-manifest-data.helpers';
import type { AttachmentCrossValidation } from '../document-manifest-data.result-content.types';

import { REVIEW_REASONS } from '../document-manifest-data.constants';

export type CrossValidationResponse = ValidationResult & {
  crossValidation?: AttachmentCrossValidation;
  extractionMetadata?: Record<string, unknown>;
  failReasons?: ReviewReason[];
  observations?: ReviewReason[];
  reviewReasons?: ReviewReason[];
};

export interface FieldValidationResult {
  failReason?: ReviewReason;
  // A divergence inside the accepted window: it never blocks approval
  observation?: ReviewReason;
  reviewReason?: ReviewReason;
}

export const buildLowConfidenceResponse = (
  confidence: string,
): CrossValidationResponse => ({
  failMessages: [],
  reviewReasons: [
    REVIEW_REASONS.DOCUMENT_EXTRACTION_CONFIDENCE_LOW({ confidence }),
  ],
  reviewRequired: true,
});

export const formatScoreAsPercent = (score: number): string =>
  `${(score * 100).toFixed(0)}%`;

export const collectResults = (
  results: FieldValidationResult[],
): {
  failReasons: ReviewReason[];
  observations: ReviewReason[];
  reviewReasons: ReviewReason[];
} => {
  const failReasons: ReviewReason[] = [];
  const observations: ReviewReason[] = [];
  const reviewReasons: ReviewReason[] = [];

  for (const { failReason, observation, reviewReason } of results) {
    if (failReason) {
      failReasons.push(failReason);
    }

    if (observation) {
      observations.push(observation);
    }

    if (reviewReason) {
      reviewReasons.push(reviewReason);
    }
  }

  return { failReasons, observations, reviewReasons };
};

const {
  LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
  LOCAL_WASTE_CLASSIFICATION_ID,
} = BoldAttributeName;

export const getWasteClassification = (
  pickUpEvent: BoldDocumentEvent | undefined,
): { code: string | undefined; description: string | undefined } => ({
  code: pickUpEvent
    ? getEventAttributeValue(
        pickUpEvent,
        LOCAL_WASTE_CLASSIFICATION_ID,
      )?.toString()
    : undefined,
  description: pickUpEvent
    ? getEventAttributeValue(
        pickUpEvent,
        LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
      )?.toString()
    : undefined,
});

export const normalizeTaxId = (taxId: string): string =>
  taxId.replaceAll(/[\s./-]/g, '').toLowerCase();

export const buildAddressString = (address: DocumentAddress): string =>
  [
    address.street,
    // A participant registered without a street number carries "0"; documents print "S/N".
    /^0+$/.test(address.number.trim()) ? undefined : address.number,
    address.city,
    address.countryState,
  ]
    .filter(Boolean)
    .join(', ');

export const computeCdfTotalKg = (
  entries: ReadonlyArray<{ quantity?: number; unit?: string }>,
): { hasValidQuantity: boolean; totalKg: BigNumber } => {
  let totalKg = new BigNumber(0);
  let hasValidQuantity = false;

  for (const entry of entries) {
    if (entry.quantity === undefined) {
      continue;
    }

    const normalizedKg = normalizeDecimalQuantityToKg(
      entry.quantity,
      entry.unit,
    );

    if (normalizedKg === undefined || normalizedKg.lte(0)) {
      continue;
    }

    totalKg = totalKg.plus(normalizedKg);
    hasValidQuantity = true;
  }

  return { hasValidQuantity, totalKg };
};

export const normalizeDecimalQuantityToKg = (
  quantity: number,
  unit: string | undefined,
): BigNumber | undefined => {
  const normalized = unit?.toLowerCase();

  if (
    normalized === undefined ||
    normalized === 'kg' ||
    normalized === 'quilograma'
  ) {
    return new BigNumber(quantity);
  }

  if (normalized === 'ton' || normalized === 't' || normalized === 'tonelada') {
    return new BigNumber(quantity).times(1000);
  }

  return undefined;
};

export const normalizeQuantityToKg = (
  quantity: number,
  unit: string | undefined,
): number | undefined =>
  normalizeDecimalQuantityToKg(quantity, unit)?.toNumber();

const normalizeWasteCode = (code: string): string =>
  code.replaceAll(/\s+/g, '').toLowerCase();

export interface WasteTypeMatchResult {
  descriptionSimilarity: null | number;
  isCodeMatch: boolean | null;
  isMatch: boolean;
}

export const matchWasteTypeEntry = (
  entry: WasteTypeEntryData,
  eventCode: string | undefined,
  eventDescription: string | undefined,
): WasteTypeMatchResult => {
  if (entry.code && eventCode && eventCode.length > 0) {
    const isCodeMatch =
      normalizeWasteCode(eventCode) === normalizeWasteCode(entry.code);

    if (!isCodeMatch || eventDescription === undefined) {
      return { descriptionSimilarity: null, isCodeMatch, isMatch: false };
    }

    const { isMatch, score } = isNameMatch(entry.description, eventDescription);

    return { descriptionSimilarity: score, isCodeMatch, isMatch };
  }

  if (eventDescription) {
    const { isMatch, score } = isNameMatch(entry.description, eventDescription);

    return { descriptionSimilarity: score, isCodeMatch: null, isMatch };
  }

  return { descriptionSimilarity: null, isCodeMatch: null, isMatch: false };
};

export const parsePeriodRange = (
  period: string,
): undefined | { end: string; start: string } => {
  const match =
    /(\d{2}\/\d{2}\/\d{4})\s+(?:ate|a)\s+(\d{2}\/\d{2}\/\d{4})/i.exec(period);

  if (!match?.[1] || !match[2]) {
    return undefined;
  }

  return { end: match[2], start: match[1] };
};
