import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  buildExtractionOutput,
  createHighConfidenceField,
  type ExtractedField,
  type ExtractionOutput,
  finalizeExtraction,
  MATCH_THRESHOLDS,
  parseBrazilianNumber,
} from '@carrot-fndn/shared/document-extractor';

import type {
  ScaleTicketExtractedData,
  WeightData,
} from './scale-ticket.types';

const WHOLE_WEIGHT = /^(?:\d+|\d{1,3}(?:\.\d\d\d)+)$/;

export interface WeightReading {
  lowConfidence: boolean;
  rawMatch: string;
  valueInKg: number;
}

type WeighingTicketResult =
  | { lowConfidence: true }
  | { netWeight: ExtractedField<WeightData> };

export const readWeighingTicketWeight = (
  text: string,
  confidence?: number,
): undefined | WeightReading => {
  const numericText = text.trim().replace(/kg$/i, '').trimEnd();
  const valueInKg = WHOLE_WEIGHT.test(numericText)
    ? parseBrazilianNumber(numericText)
    : undefined;

  if (typeof valueInKg !== 'number' || !Number.isSafeInteger(valueInKg)) {
    return undefined;
  }

  return {
    lowConfidence:
      confidence !== undefined &&
      confidence < MATCH_THRESHOLDS.textractConfidence,
    rawMatch: text,
    valueInKg,
  };
};

export const corroborateWeighingTicketNet = (
  first: undefined | WeightReading,
  second: undefined | WeightReading,
  net: undefined | WeightReading,
  allowReverseWeighing = false,
): undefined | WeighingTicketResult => {
  if ([first, second, net].some((reading) => reading?.lowConfidence === true)) {
    return { lowConfidence: true };
  }

  if (
    !first ||
    !second ||
    !net ||
    first.valueInKg <= 0 ||
    second.valueInKg <= 0 ||
    net.valueInKg <= 0
  ) {
    return undefined;
  }

  const difference = second.valueInKg - first.valueInKg;
  const measuredNet = allowReverseWeighing ? Math.abs(difference) : difference;

  return measuredNet === net.valueInKg
    ? {
        netWeight: createHighConfidenceField(
          { unit: 'kg', value: net.valueInKg },
          net.rawMatch,
        ),
      }
    : undefined;
};

export const finalizeWeighingTicket = (
  rawText: TextExtractionResult['rawText'],
  matchScore: number,
  reading: undefined | WeighingTicketResult,
): ExtractionOutput<ScaleTicketExtractedData> => {
  const netWeight =
    reading && 'netWeight' in reading ? reading.netWeight : undefined;
  const result = finalizeExtraction<ScaleTicketExtractedData>({
    allFields: ['netWeight'],
    confidenceFields: [netWeight],
    documentType: 'scaleTicket',
    matchScore,
    partialData: netWeight ? { netWeight } : {},
    rawText,
  });

  // Weighing consumes any net that is present. Mark the reason for
  // abstention without supplying a weight the rule would trust.
  return reading && 'lowConfidence' in reading
    ? buildExtractionOutput(
        { ...result.data, lowConfidenceFields: ['netWeight'] },
        matchScore,
      )
    : result;
};
