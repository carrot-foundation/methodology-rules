import { parseBrazilianNumber } from '@carrot-fndn/shared/document-extractor';

const WHOLE_KILOGRAMS = /^(?:\d+|\d{1,3}(?:\.\d\d\d)+)$/;

export interface WeightReading {
  rawMatch: string;
  valueInKg: number;
}

export const readWholeKilograms = (text: string): undefined | WeightReading => {
  const numericText = text.trim().replace(/kg$/i, '').trimEnd();
  const valueInKg = WHOLE_KILOGRAMS.test(numericText)
    ? parseBrazilianNumber(numericText)
    : undefined;

  if (typeof valueInKg !== 'number' || !Number.isSafeInteger(valueInKg)) {
    return undefined;
  }

  return { rawMatch: text, valueInKg };
};
