import type { ReviewReason } from '@carrot-fndn/shared/document-extractor';
import type { WasteTypeEntryData } from '@carrot-fndn/shared/document-extractor-transport-manifest';

import { compareWasteQuantity, compareWasteType } from './waste.comparators';

const notExtractedReason: ReviewReason = {
  code: 'NOT_EXTRACTED',
  description: 'Field not extracted',
};

const onWasteMismatch = ({
  eventClassification,
  extractedEntries,
}: {
  eventClassification: string;
  extractedEntries: string;
}): ReviewReason => ({
  code: 'WASTE_TYPE_MISMATCH',
  description: `${extractedEntries} vs ${eventClassification}`,
});

const onQuantityMismatch = ({
  extractedQuantityKg,
  weighingWeight,
}: {
  extractedQuantityKg: string;
  weighingWeight: string;
}): ReviewReason => ({
  code: 'WEIGHT_BELOW_WEIGHING',
  description: `Extracted ${extractedQuantityKg} kg < weighing ${weighingWeight} kg`,
});

const onQuantityFarBelow = ({
  extractedQuantityKg,
  weighingWeight,
}: {
  extractedQuantityKg: string;
  weighingWeight: string;
}): ReviewReason => ({
  code: 'WEIGHT_FAR_BELOW_DOCUMENT',
  description: `Weighing ${weighingWeight} kg far below extracted ${extractedQuantityKg} kg`,
});

const batchOptions = {
  allowBatchTotal: true,
  onMismatch: onQuantityMismatch,
};

const quantityOptions = {
  onFarBelow: onQuantityFarBelow,
  onMismatch: onQuantityMismatch,
};

const matchingWasteEntry: WasteTypeEntryData = {
  code: '01 01 01',
  description: 'Residuos de papel',
};

describe('cross-validation waste comparators', () => {
  describe('compareWasteType', () => {
    it('should return match when entries contain a matching entry', () => {
      const result = compareWasteType(
        [matchingWasteEntry],
        '01 01 01',
        'Residuos de papel',
        { onMismatch: onWasteMismatch },
      );

      expect(result.debug.isMatch).toBe(true);
      expect(result.validation).toEqual([]);
    });

    it('should return reviewReason when entries do not match', () => {
      const result = compareWasteType(
        [{ code: '02 02 02', description: 'Residuos de plastico' }],
        '01 01 01',
        'Residuos de papel',
        { onMismatch: onWasteMismatch },
      );

      expect(result.debug.isMatch).toBe(false);
      expect(result.validation).toHaveLength(1);
      expect(result.validation[0]?.reviewReason?.code).toBe(
        'WASTE_TYPE_MISMATCH',
      );
    });

    it.each(['01 01 01', '010101'])(
      'should return failReason when a confidently read code differs from the event code %s',
      (eventCode) => {
        const result = compareWasteType(
          [{ code: '020202', description: 'Residuos de papel' }],
          eventCode,
          'Residuos de papel',
          { confidence: 'high', onMismatch: onWasteMismatch },
        );

        expect(result.validation).toEqual([
          {
            failReason: expect.objectContaining({
              code: 'WASTE_TYPE_MISMATCH',
              comparedFields: [expect.objectContaining({ field: 'wasteType' })],
            }),
          },
        ]);
      },
    );

    it.each<[string, WasteTypeEntryData[], string | undefined]>([
      [
        'an entry has no code',
        [
          { code: '020202', description: 'Residuos de plastico' },
          { description: 'Residuos de vidro' },
        ],
        '01 01 01',
      ],
      [
        'the code matches but the description does not',
        [
          { code: '020202', description: 'Residuos de plastico' },
          { code: '010101', description: 'Lodos de tratamento' },
        ],
        '01 01 01',
      ],
      [
        'the event has no code',
        [{ code: '020202', description: 'Residuos de plastico' }],
        undefined,
      ],
    ])('should keep reviewReason when %s', (_scenario, entries, eventCode) => {
      const result = compareWasteType(entries, eventCode, 'Residuos de papel', {
        confidence: 'high',
        onMismatch: onWasteMismatch,
      });

      expect(result.validation).toEqual([{ reviewReason: expect.anything() }]);
    });

    it('should ignore blank entries when deciding to fail', () => {
      const result = compareWasteType(
        [
          { code: '020202', description: 'Residuos de plastico' },
          { description: '' },
        ],
        '01 01 01',
        'Residuos de papel',
        { confidence: 'high', onMismatch: onWasteMismatch },
      );

      expect(result.validation).toEqual([{ failReason: expect.anything() }]);
    });

    it('should return notExtractedReason when no entries provided', () => {
      const result = compareWasteType(undefined, '01 01 01', 'Residuos', {
        notExtractedReason,
        onMismatch: onWasteMismatch,
      });

      expect(result.debug.isMatch).toBeNull();
      expect(result.validation).toHaveLength(1);
      expect(result.validation[0]?.reviewReason?.code).toBe('NOT_EXTRACTED');
    });

    it('should return empty validation when no event classification exists', () => {
      const result = compareWasteType(
        [matchingWasteEntry],
        undefined,
        undefined,
        { onMismatch: onWasteMismatch },
      );

      expect(result.validation).toEqual([]);
    });

    it('should skip validation when skipValidation is true', () => {
      const result = compareWasteType(
        [{ code: '02 02 02', description: 'Residuos de plastico' }],
        '01 01 01',
        'Residuos de papel',
        { onMismatch: onWasteMismatch, skipValidation: true },
      );

      expect(result.debug.isMatch).toBe(false);
      expect(result.validation).toEqual([]);
    });

    it('should pass through confidence when provided', () => {
      const result = compareWasteType(
        [matchingWasteEntry],
        '01 01 01',
        'Residuos de papel',
        { confidence: 'high', onMismatch: onWasteMismatch },
      );

      expect(result.debug.confidence).toBe('high');
    });

    it('should return notExtractedReason when all entries are empty/meaningless', () => {
      const result = compareWasteType(
        [{ description: '' }],
        '01 01 01',
        'Residuos',
        { notExtractedReason, onMismatch: onWasteMismatch },
      );

      expect(result.validation).toHaveLength(1);
      expect(result.validation[0]?.reviewReason?.code).toBe('NOT_EXTRACTED');
    });

    it('should not emit notExtractedReason when entries are empty and no event', () => {
      const result = compareWasteType([], undefined, undefined, {
        notExtractedReason,
        onMismatch: onWasteMismatch,
      });

      expect(result.validation).toEqual([]);
    });

    it('should return empty validation when entries are meaningless and no notExtractedReason', () => {
      const result = compareWasteType(
        [{ description: '' }],
        '01 01 01',
        'Residuos',
        { onMismatch: onWasteMismatch },
      );

      expect(result.validation).toEqual([]);
    });

    it('should build event summary with empty description when eventCode exists but eventDescription is undefined', () => {
      const result = compareWasteType(
        [{ code: '02 02 02', description: 'Residuos de plastico' }],
        '01 01 01',
        undefined,
        { onMismatch: onWasteMismatch },
      );

      expect(result.debug.isMatch).toBe(false);
      expect(result.validation).toHaveLength(1);
      expect(result.validation[0]?.reviewReason?.code).toBe(
        'WASTE_TYPE_MISMATCH',
      );
    });
  });

  describe('compareWasteQuantity', () => {
    it.each([
      {
        code: '01 01 01',
        entries: [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 0.0163,
            unit: 't',
          },
        ],
        options: quantityOptions,
        source: 'matched-entry',
      },
      {
        code: '01 01 01',
        entries: [
          { code: '010101', description: 'Metal', quantity: 0.0163, unit: 't' },
        ],
        options: quantityOptions,
        source: 'total-weight',
      },
      {
        code: '02 02 02',
        entries: [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 0.0081,
            unit: 't',
          },
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 0.0082,
            unit: 't',
          },
        ],
        options: batchOptions,
        source: 'total-weight',
      },
    ])(
      'accepts the exact tolerance after tonne conversion ($source)',
      ({ code, entries, options, source }) => {
        const match = compareWasteQuantity(
          entries,
          code,
          'Papel',
          [{ value: 16.31 }],
          options,
        );
        const above = compareWasteQuantity(
          entries,
          code,
          'Papel',
          [{ value: 16.311 }],
          options,
        );

        expect(match.debug).toMatchObject({
          extracted: 16.3,
          isMatch: true,
          source,
        });
        expect(match.validation).toEqual([]);
        expect(above.debug).toMatchObject({
          extracted: 16.3,
          isMatch: false,
          source,
        });
        expect(above.validation[0]?.reviewReason?.code).toBe(
          'WEIGHT_BELOW_WEIGHING',
        );
      },
    );

    describe('matched-entry strategy', () => {
      it('should return match when extracted weight >= weighing weight', () => {
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 200,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 190 }],
          quantityOptions,
        );

        expect(result.debug).not.toBeNull();
        expect(result.debug?.isMatch).toBe(true);
        expect(result.debug?.source).toBe('matched-entry');
        expect(result.validation).toEqual([]);
      });

      it('should use the largest quantity when several rows match the waste type', () => {
        const entries: WasteTypeEntryData[] = [
          { code: '01 01 01', description: 'Papel', quantity: 0, unit: 'kg' },
          { code: '01 01 01', description: 'Papel', quantity: 500, unit: 'kg' },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 480 }],
          quantityOptions,
        );

        expect(result.debug?.source).toBe('matched-entry');
        expect(result.debug?.extracted).toBe(500);
        expect(result.debug?.isMatch).toBe(true);
        expect(result.validation).toEqual([]);
      });

      it('should compare the largest matching row, not the first, last or sum, against the weighing weight', () => {
        const entries: WasteTypeEntryData[] = [
          { code: '01 01 01', description: 'Papel', quantity: 0.2, unit: 't' },
          { code: '01 01 01', description: 'Papel', quantity: 300, unit: 'kg' },
          { code: '01 01 01', description: 'Papel', quantity: 0, unit: 'kg' },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 480 }],
          quantityOptions,
        );

        expect(result.debug?.extracted).toBe(300);
        expect(result.debug?.isMatch).toBe(false);
        expect(result.validation[0]?.reviewReason?.code).toBe(
          'WEIGHT_BELOW_WEIGHING',
        );
      });

      it('should use a later matching row when the first matching row has no quantity', () => {
        const entries: WasteTypeEntryData[] = [
          { code: '01 01 01', description: 'Papel' },
          { code: '01 01 01', description: 'Papel', quantity: 500, unit: 'kg' },
          { description: 'Other', quantity: 900, unit: 'kg' },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 480 }],
          quantityOptions,
        );

        expect(result.debug?.source).toBe('matched-entry');
        expect(result.debug?.extracted).toBe(500);
      });

      it('should prefer a matching row in a known unit over one in an unknown unit', () => {
        const entries: WasteTypeEntryData[] = [
          { code: '01 01 01', description: 'Papel', quantity: 9, unit: 'm3' },
          { code: '01 01 01', description: 'Papel', quantity: 500, unit: 'kg' },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 480 }],
          quantityOptions,
        );

        expect(result.debug?.extracted).toBe(500);
        expect(result.validation).toEqual([]);
      });

      it('should return match when extracted weight equals weighing weight', () => {
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 100,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 100 }],
          quantityOptions,
        );

        expect(result.debug?.isMatch).toBe(true);
        expect(result.debug?.source).toBe('matched-entry');
        expect(result.validation).toEqual([]);
      });

      it('should return reviewReason when extracted weight is less than weighing weight', () => {
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 80,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 100 }],
          quantityOptions,
        );

        expect(result.debug?.isMatch).toBe(false);
        expect(result.debug?.source).toBe('matched-entry');
        expect(result.validation).toHaveLength(1);
        expect(result.validation[0]?.reviewReason?.code).toBe(
          'WEIGHT_BELOW_WEIGHING',
        );
      });

      it('should return null isMatch when no weighing events have value', () => {
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 100,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(entries, '01 01 01', 'Papel', [], {
          ...quantityOptions,
        });

        expect(result.debug?.event).toBeNull();
        expect(result.debug?.isMatch).toBeNull();
        expect(result.debug?.source).toBe('matched-entry');
      });

      it('should handle ton unit conversion', () => {
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 1,
            unit: 'ton',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 1000 }],
          quantityOptions,
        );

        expect(result.debug?.extracted).toBe(1000);
        expect(result.debug?.isMatch).toBe(true);
        expect(result.debug?.source).toBe('matched-entry');
      });
    });

    describe('lower bound', () => {
      const manifestEntry: WasteTypeEntryData = {
        code: '01 01 01',
        description: 'Papel',
        quantity: 1000,
        unit: 'kg',
      };
      const run = (
        weighing: number,
        entries: WasteTypeEntryData[] = [manifestEntry],
        extra: { skipValidation?: boolean } = {},
      ) =>
        compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: weighing }],
          { ...quantityOptions, ...extra },
        );

      it('should fail a weighing sent in kg when the manifest is in tonnes (~1000x below)', () => {
        const result = run(4.35, [
          { ...manifestEntry, quantity: 4.35, unit: 't' },
        ]);

        expect(result.debug?.isMatch).toBe(false);
        expect(result.validation).toHaveLength(1);
        expect(result.validation[0]?.reviewReason).toMatchObject({
          code: 'WEIGHT_FAR_BELOW_DOCUMENT',
          comparedFields: [
            { event: '4.35 kg', extracted: '4350 kg', field: 'wasteQuantity' },
          ],
        });
      });

      it('should pass a weighing exactly 20% below the manifest quantity', () => {
        const result = run(800);

        expect(result.debug?.isMatch).toBe(true);
        expect(result.validation).toEqual([]);
      });

      it('should fail a weighing just past 20% below the manifest quantity', () => {
        const result = run(799.9);

        expect(result.debug?.isMatch).toBe(false);
        expect(result.validation[0]?.reviewReason?.code).toBe(
          'WEIGHT_FAR_BELOW_DOCUMENT',
        );
      });

      it('should still fail a weighing above the manifest quantity with the existing reason', () => {
        const result = run(1000.02);

        expect(result.validation[0]?.reviewReason?.code).toBe(
          'WEIGHT_BELOW_WEIGHING',
        );
      });

      it('should pass when any matching row covers the weighing within the bounds', () => {
        const result = run(200, [
          { ...manifestEntry, quantity: 200 },
          manifestEntry,
        ]);

        expect(result.debug?.extracted).toBe(200);
        expect(result.debug?.isMatch).toBe(true);
        expect(result.validation).toEqual([]);
      });

      it.each([
        ['matched entry', [manifestEntry]],
        [
          'total weight',
          [{ description: 'Plastico', quantity: 1000, unit: 'kg' }],
        ],
      ])(
        'should leave a quantity far above the weighing untouched when no lower bound is requested (%s)',
        (_label, entries) => {
          const result = compareWasteQuantity(
            entries,
            '01 01 01',
            'Papel',
            [{ value: 200 }],
            batchOptions,
          );

          expect(result.debug?.isMatch).toBe(true);
          expect(result.validation).toEqual([]);
        },
      );

      it('should keep the largest matching row when no lower bound is requested', () => {
        const result = compareWasteQuantity(
          [{ ...manifestEntry, quantity: 200 }, manifestEntry],
          '01 01 01',
          'Papel',
          [{ value: 200 }],
          { onMismatch: onQuantityMismatch },
        );

        expect(result.debug?.extracted).toBe(1000);
      });

      it('should apply the lower bound to the total-weight fallback', () => {
        const result = run(10, [{ ...manifestEntry, description: 'Plastico' }]);

        expect(result.debug?.source).toBe('total-weight');
        expect(result.validation[0]?.reviewReason?.code).toBe(
          'WEIGHT_FAR_BELOW_DOCUMENT',
        );
      });

      it('should not fail when validation is skipped', () => {
        expect(
          run(10, [manifestEntry], { skipValidation: true }).validation,
        ).toEqual([]);
      });
    });

    it.each(
      [
        [{ code: '020202', description: 'Metal', quantity: 500 }],
        [{ description: 'Metal', quantity: 500 }],
        [
          { code: '010101', description: 'Metal', quantity: 200 },
          { code: '010101', description: 'Vidro', quantity: 300 },
        ],
      ].map((entries) => ({ entries })),
    )(
      'should review an unrelated or ambiguous MTR total ($entries)',
      ({ entries }) => {
        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 500 }],
          { ...quantityOptions, notExtractedReason },
        );

        expect(result.debug).toMatchObject({ extracted: null, isMatch: null });
        expect(result.validation).toEqual([
          { reviewReason: notExtractedReason },
        ]);
      },
    );

    describe('CDF batch totals', () => {
      it('should fall back to total weight when no entry matches by waste type', () => {
        const entries: WasteTypeEntryData[] = [
          { description: 'Plastico', quantity: 500, unit: 'kg' },
          { description: 'Metal', quantity: 300, unit: 'kg' },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 700 }],
          batchOptions,
        );

        expect(result.debug?.source).toBe('total-weight');
        expect(result.debug?.extracted).toBe(800);
        expect(result.debug?.isMatch).toBe(true);
        expect(result.validation).toEqual([]);
      });

      it('should return mismatch when total weight is less than weighing', () => {
        const entries: WasteTypeEntryData[] = [
          { description: 'Plastico', quantity: 200, unit: 'kg' },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 500 }],
          batchOptions,
        );

        expect(result.debug?.source).toBe('total-weight');
        expect(result.debug?.isMatch).toBe(false);
        expect(result.validation).toHaveLength(1);
        expect(result.validation[0]?.reviewReason?.code).toBe(
          'WEIGHT_BELOW_WEIGHING',
        );
      });

      it('should fall back to total weight when matched entry has no quantity', () => {
        const entries: WasteTypeEntryData[] = [
          { code: '01 01 01', description: 'Papel' },
          { description: 'Other', quantity: 500, unit: 'kg' },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 400 }],
          batchOptions,
        );

        expect(result.debug?.source).toBe('total-weight');
        expect(result.debug?.extracted).toBe(500);
        expect(result.debug?.isMatch).toBe(true);
      });

      it('should return notExtractedReason when no entries have valid quantities', () => {
        const entries: WasteTypeEntryData[] = [
          { description: 'Plastico' },
          { description: 'Metal' },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 100 }],
          { ...batchOptions, notExtractedReason },
        );

        expect(result.debug?.source).toBe('total-weight');
        expect(result.debug?.extracted).toBeNull();
        expect(result.validation).toHaveLength(1);
        expect(result.validation[0]?.reviewReason?.code).toBe('NOT_EXTRACTED');
      });

      it('should handle mixed units in total weight calculation', () => {
        const entries: WasteTypeEntryData[] = [
          { description: 'Lodos A', quantity: 1, unit: 't' },
          { description: 'Lodos B', quantity: 500, unit: 'kg' },
        ];

        const result = compareWasteQuantity(
          entries,
          '99 99 99',
          'No match',
          [{ value: 1400 }],
          batchOptions,
        );

        expect(result.debug?.source).toBe('total-weight');
        expect(result.debug?.extracted).toBe(1500);
        expect(result.debug?.isMatch).toBe(true);
      });
    });

    describe('no entries', () => {
      it('should return null debug when no entries provided', () => {
        const result = compareWasteQuantity(
          undefined,
          '01 01 01',
          'Papel',
          [{ value: 100 }],
          quantityOptions,
        );

        expect(result.debug).toBeNull();
      });

      it('should return notExtractedReason when no entries and weighing exists', () => {
        const result = compareWasteQuantity(
          undefined,
          '01 01 01',
          'Papel',
          [{ value: 100 }],
          { ...quantityOptions, notExtractedReason },
        );

        expect(result.debug).toBeNull();
        expect(result.validation).toHaveLength(1);
        expect(result.validation[0]?.reviewReason?.code).toBe('NOT_EXTRACTED');
      });

      it('should not return notExtractedReason when no entries and no weighing', () => {
        const result = compareWasteQuantity(
          undefined,
          '01 01 01',
          'Papel',
          [],
          { ...quantityOptions, notExtractedReason },
        );

        expect(result.debug).toBeNull();
        expect(result.validation).toEqual([]);
      });

      it('should return null debug for empty entries array', () => {
        const result = compareWasteQuantity([], '01 01 01', 'Papel', [], {
          ...quantityOptions,
        });

        expect(result.debug).toBeNull();
        expect(result.validation).toEqual([]);
      });
    });

    describe('floating-point tolerance', () => {
      it('should not raise mismatch when extracted weight has floating-point noise below event weight', () => {
        // 0.0392 TON * 1000 = 39.199999999999996 (IEEE 754) vs event 39.2 kg
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 39.199_999_999_999_996,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 39.2 }],
          quantityOptions,
        );

        expect(result.debug?.isMatch).toBe(true);
        expect(result.debug?.source).toBe('matched-entry');
        expect(result.validation).toEqual([]);
      });

      it('should not raise mismatch for other observed floating-point cases', () => {
        // 0.3696 TON * 1000 = 369.59999999999997 vs event 369.6 kg
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 369.599_999_999_999_97,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 369.6 }],
          quantityOptions,
        );

        expect(result.debug?.isMatch).toBe(true);
        expect(result.validation).toEqual([]);
      });

      it('should still raise mismatch for real weight discrepancies', () => {
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 39.2,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 80 }],
          quantityOptions,
        );

        expect(result.debug?.isMatch).toBe(false);
        expect(result.validation).toHaveLength(1);
        expect(result.validation[0]?.reviewReason?.code).toBe(
          'WEIGHT_BELOW_WEIGHING',
        );
      });

      it('should tolerate floating-point noise in total-weight fallback strategy', () => {
        const entries: WasteTypeEntryData[] = [
          {
            description: 'Plastico',
            quantity: 39.199_999_999_999_996,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '99 99 99',
          'No match',
          [{ value: 39.2 }],
          batchOptions,
        );

        expect(result.debug?.source).toBe('total-weight');
        expect(result.debug?.isMatch).toBe(true);
        expect(result.validation).toEqual([]);
      });

      it('should raise mismatch at tolerance boundary when difference exceeds 0.01 kg', () => {
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 99.98,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 100 }],
          quantityOptions,
        );

        expect(result.debug?.isMatch).toBe(false);
        expect(result.validation).toHaveLength(1);
      });
    });

    describe('skipValidation', () => {
      it('should skip validation when skipValidation is true', () => {
        const entries: WasteTypeEntryData[] = [
          {
            code: '01 01 01',
            description: 'Papel',
            quantity: 80,
            unit: 'kg',
          },
        ];

        const result = compareWasteQuantity(
          entries,
          '01 01 01',
          'Papel',
          [{ value: 100 }],
          { ...quantityOptions, skipValidation: true },
        );

        expect(result.debug?.isMatch).toBe(false);
        expect(result.validation).toEqual([]);
      });

      it('should skip notExtractedReason when skipValidation is true', () => {
        const result = compareWasteQuantity(
          undefined,
          '01 01 01',
          'Papel',
          [{ value: 100 }],
          {
            notExtractedReason,
            ...quantityOptions,
            skipValidation: true,
          },
        );

        expect(result.validation).toEqual([]);
      });
    });
  });
});
