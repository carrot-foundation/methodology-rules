import { MATCH_THRESHOLDS } from '@carrot-fndn/shared/document-extractor';
import { describe, expect, it } from 'vitest';

import { readWholeKilograms } from './scale-ticket-weight.helpers';
import { readWeighingTicketWeight } from './weighing-ticket-weight.helpers';

describe('whole-kilogram readers', () => {
  it.each([
    ['1234', 1234],
    ['1.234', 1234],
    ['12.345.678', 12_345_678],
    ['  1234  ', 1234],
    ['1234kg', 1234],
    ['1234 KG', 1234],
    [' \t1.234 kG\n', 1234],
    ['0012', 12],
    ['001.234', 1234],
    ['0 kg', 0],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('reads %j as %s kg and preserves the original text', (text, valueInKg) => {
    const expected = { rawMatch: text, valueInKg };

    expect(readWholeKilograms(text)).toEqual(expected);
    expect(readWeighingTicketWeight(text)).toEqual({
      ...expected,
      lowConfidence: false,
    });
  });

  it.each([
    '12,5',
    '1.23',
    '1234.5',
    '1.2345',
    '1234.567',
    '',
    ' \t',
    'kg',
    '+12',
    '-12',
    '12A',
    '12 kg net',
    '1 234 kg',
    '9007199254740992',
  ])('rejects %j', (text) => {
    expect(readWholeKilograms(text)).toBeUndefined();
    expect(readWeighingTicketWeight(text)).toBeUndefined();
  });

  const { textractConfidence } = MATCH_THRESHOLDS;

  it.each([
    [undefined, false],
    [textractConfidence - 1, true],
    [textractConfidence, false],
    [textractConfidence + 1, false],
  ])('marks OCR confidence %s as low = %s', (confidence, lowConfidence) => {
    const text = ' 12 Kg ';

    expect(readWeighingTicketWeight(text, confidence)).toEqual({
      lowConfidence,
      rawMatch: text,
      valueInKg: 12,
    });
  });
});
