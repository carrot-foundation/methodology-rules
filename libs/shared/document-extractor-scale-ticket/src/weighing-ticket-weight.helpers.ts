import { parseBrazilianNumber } from '@carrot-fndn/shared/document-extractor';

const WHOLE_WEIGHT = /^(?:\d+|\d{1,3}(?:\.\d\d\d)+)$/;

export interface WeightReading {
  rawMatch: string;
  valueInKg: number;
}

export const readWeighingTicketWeight = (
  text: string,
): undefined | WeightReading => {
  const numericText = text.trim().replace(/kg$/i, '').trimEnd();
  const valueInKg = WHOLE_WEIGHT.test(numericText)
    ? parseBrazilianNumber(numericText)
    : undefined;

  if (typeof valueInKg !== 'number' || !Number.isSafeInteger(valueInKg)) {
    return undefined;
  }

  return { rawMatch: text, valueInKg };
};
