import type { NonEmptyString } from '@carrot-fndn/shared/types';

import type { ExtractedField } from './document-extractor.types';

import {
  buildExtractionOutput,
  calculateMatchScore,
  calculateOverallConfidence,
  collectBlankFields,
  collectLowConfidenceFields,
  collectMissingRequiredFields,
  createBlankField,
  createExtractedField,
  createFieldFromTextractConfidence,
  createHighConfidenceField,
  createLowConfidenceField,
  finalizeExtraction,
  hasHighConfidenceField,
  isAboveMatchThreshold,
  MATCH_THRESHOLDS,
  mergeConfidence,
  textractConfidenceToExtraction,
} from './confidence.helpers';

describe('confidence.helpers', () => {
  describe('createExtractedField', () => {
    it('should create a field with the specified confidence', () => {
      const field = createExtractedField('test', 'high', 'raw');

      expect(field).toEqual({
        confidence: 'high',
        parsed: 'test',
        rawMatch: 'raw',
      });
    });
  });

  describe('createHighConfidenceField', () => {
    it('should create a high confidence field', () => {
      const field = createHighConfidenceField('test', 'raw');

      expect(field.confidence).toBe('high');
      expect(field.parsed).toBe('test');
      expect(field.rawMatch).toBe('raw');
    });
  });

  describe('createLowConfidenceField', () => {
    it('should create a low confidence field', () => {
      const field = createLowConfidenceField('test');

      expect(field.confidence).toBe('low');
      expect(field.parsed).toBe('test');
    });
  });

  describe('calculateOverallConfidence', () => {
    it('should return high when all fields have high confidence', () => {
      const fields: ExtractedField<string>[] = [
        createHighConfidenceField('a'),
        createHighConfidenceField('b'),
      ];

      expect(calculateOverallConfidence(fields)).toBe('high');
    });

    it('should return low when any field has low confidence', () => {
      const fields: ExtractedField<string>[] = [
        createHighConfidenceField('a'),
        createLowConfidenceField('b'),
      ];

      expect(calculateOverallConfidence(fields)).toBe('low');
    });

    it('should return low when no fields are defined', () => {
      expect(calculateOverallConfidence([])).toBe('low');
    });

    it('should ignore blank fields', () => {
      expect(
        calculateOverallConfidence([
          createHighConfidenceField('a'),
          createBlankField(''),
        ]),
      ).toBe('high');
    });

    it('should filter out undefined fields', () => {
      const fields: Array<ExtractedField<string> | undefined> = [
        createHighConfidenceField('a'),
        undefined,
        createHighConfidenceField('c'),
      ];

      expect(calculateOverallConfidence(fields)).toBe('high');
    });
  });

  describe('hasHighConfidenceField', () => {
    it.each([
      {
        data: { fieldA: createHighConfidenceField('a') },
        description: 'a top-level field is high confidence',
        expected: true,
      },
      {
        data: {
          fieldA: {
            name: createLowConfidenceField(''),
            taxId: createHighConfidenceField('1'),
          },
        },
        description: 'an entity sub-field is high confidence',
        expected: true,
      },
      {
        data: {
          fieldA: [
            { code: createLowConfidenceField('') },
            { code: createHighConfidenceField('1') },
          ],
        },
        description: 'an entry sub-field is high confidence',
        expected: true,
      },
      {
        data: {
          fieldA: createLowConfidenceField(''),
          fieldB: {
            name: createLowConfidenceField(''),
            taxId: createLowConfidenceField(''),
          },
          fieldC: [{ code: createLowConfidenceField('') }],
        },
        description: 'every field is low confidence',
        expected: false,
      },
      {
        data: { fieldA: createHighConfidenceField('a') },
        description: 'the only high-confidence field is not listed',
        expected: false,
        fieldNames: ['fieldB'],
      },
    ])(
      'should return $expected when $description',
      ({ data, expected, fieldNames }) => {
        expect(
          hasHighConfidenceField(
            data as Record<string, unknown>,
            fieldNames ?? Object.keys(data),
          ),
        ).toBe(expected);
      },
    );
  });

  describe('collectLowConfidenceFields', () => {
    it('should return field names with low confidence', () => {
      const data = {
        fieldA: createHighConfidenceField('a'),
        fieldB: createLowConfidenceField('b'),
        fieldC: createLowConfidenceField('c'),
      };

      const result = collectLowConfidenceFields(data, [
        'fieldA',
        'fieldB',
        'fieldC',
      ]);

      expect(result).toEqual(['fieldB', 'fieldC']);
    });

    it('should return empty array when all fields have high confidence', () => {
      const data = {
        fieldA: createHighConfidenceField('a'),
        fieldB: createHighConfidenceField('b'),
      };

      const result = collectLowConfidenceFields(data, ['fieldA', 'fieldB']);

      expect(result).toEqual([]);
    });

    it('should return dot-notation entries for entity groups with low confidence sub-fields', () => {
      const data = {
        generator: {
          address: createLowConfidenceField(''),
          city: createLowConfidenceField(''),
          name: createHighConfidenceField('EMPRESA LTDA'),
          state: createLowConfidenceField(''),
          taxId: createHighConfidenceField('12.345.678/0001-90'),
        },
        issueDate: createHighConfidenceField('01/01/2024'),
      };

      const result = collectLowConfidenceFields(data, [
        'issueDate',
        'generator',
      ]);

      expect(result).toEqual([
        'generator.address',
        'generator.city',
        'generator.state',
      ]);
    });

    it('should return empty array for entity groups with all high confidence', () => {
      const data = {
        recycler: {
          name: createHighConfidenceField('RECICLAGEM LTDA'),
          taxId: createHighConfidenceField('98.765.432/0001-10'),
        },
      };

      const result = collectLowConfidenceFields(data, ['recycler']);

      expect(result).toEqual([]);
    });

    it('should return indexed dot-notation entries for arrays of entity groups', () => {
      const data = {
        wasteTypes: [
          {
            code: createHighConfidenceField('200108'),
            description: createHighConfidenceField('Residuos'),
            quantity: createLowConfidenceField(undefined),
            unit: createLowConfidenceField(''),
          },
          {
            code: createLowConfidenceField(''),
            description: createHighConfidenceField('Plastico'),
            quantity: createHighConfidenceField(10),
            unit: createHighConfidenceField('kg'),
          },
        ],
      };

      const result = collectLowConfidenceFields(data, ['wasteTypes']);

      expect(result).toEqual([
        'wasteTypes[0].quantity',
        'wasteTypes[0].unit',
        'wasteTypes[1].code',
      ]);
    });

    it('should skip fields that are not extracted fields or entity groups', () => {
      const data: Record<string, unknown> = {
        fieldA: createHighConfidenceField('a'),
        fieldB: 'plain-string',
        fieldC: undefined,
      };

      const result = collectLowConfidenceFields(data, [
        'fieldA',
        'fieldB',
        'fieldC',
        'nonExistent',
      ]);

      expect(result).toEqual([]);
    });

    it('should return empty array for arrays of entity groups with all high confidence', () => {
      const data = {
        wasteTypes: [
          {
            code: createHighConfidenceField('200108'),
            description: createHighConfidenceField('Residuos'),
            quantity: createHighConfidenceField(10),
            unit: createHighConfidenceField('kg'),
          },
        ],
      };

      const result = collectLowConfidenceFields(data, ['wasteTypes']);

      expect(result).toEqual([]);
    });
  });

  describe('collectBlankFields', () => {
    it('should name blank fields at the top level and inside entity groups', () => {
      const data = {
        entity: {
          address: createBlankField(''),
          city: createHighConfidenceField('a'),
        },
        fieldA: createBlankField(''),
        fieldB: createLowConfidenceField(''),
        list: [{ code: createBlankField('') }],
      };

      expect(
        collectBlankFields(data, ['entity', 'fieldA', 'fieldB', 'list']),
      ).toEqual(['entity.address', 'fieldA', 'list[0].code']);
    });
  });

  describe('collectMissingRequiredFields', () => {
    it('should return names of missing fields', () => {
      const data = {
        fieldA: createHighConfidenceField('a'),
      };

      const result = collectMissingRequiredFields(data, [
        'fieldA',
        'fieldB',
        'fieldC',
      ]);

      expect(result).toEqual(['fieldB', 'fieldC']);
    });

    it('should return empty array when all fields are present', () => {
      const data = {
        fieldA: createHighConfidenceField('a'),
        fieldB: createHighConfidenceField('b'),
      };

      const result = collectMissingRequiredFields(data, ['fieldA', 'fieldB']);

      expect(result).toEqual([]);
    });
  });

  describe('buildExtractionOutput', () => {
    it('should return reviewRequired false when no issues', () => {
      const data = {
        documentType: 'scaleTicket' as const,
        extractionConfidence: 'high' as const,
        lowConfidenceFields: [],
        rawText: 'test' as const,
      };

      const result = buildExtractionOutput(data, 0.8);

      expect(result.reviewRequired).toBe(false);
      expect(result.reviewReasons).toEqual([]);
    });

    it('should return reviewRequired true with low confidence reason', () => {
      const data = {
        documentType: 'scaleTicket' as const,
        extractionConfidence: 'low' as const,
        lowConfidenceFields: ['fieldA'],
        rawText: 'test' as const,
      };

      const result = buildExtractionOutput(data, 0.8);

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons).toContainEqual(
        expect.objectContaining({
          code: 'LOW_CONFIDENCE_FIELD_A',
          description: 'Low confidence field: fieldA',
        }),
      );
    });

    it('should return reviewRequired true when match score is below threshold', () => {
      const data = {
        documentType: 'scaleTicket' as const,
        extractionConfidence: 'high' as const,
        lowConfidenceFields: [],
        rawText: 'test' as const,
      };

      const result = buildExtractionOutput(data, 0.4);

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons).toContainEqual({
        code: 'LOW_LAYOUT_MATCH_SCORE',
        description: 'Layout match score (0.40) below review threshold (0.5)',
      });
    });
  });

  describe('calculateMatchScore', () => {
    it('should return correct score based on matched patterns', () => {
      const text = 'hello world';
      const patterns = [/hello/, /world/, /foo/];

      const score = calculateMatchScore(text, patterns);

      expect(score).toBeCloseTo(0.67, 1);
    });

    it('should return 0 when no patterns provided', () => {
      const score = calculateMatchScore('text', []);

      expect(score).toBe(0);
    });

    it('should return 1 when all patterns match', () => {
      const text = 'hello world';
      const patterns = [/hello/, /world/];

      const score = calculateMatchScore(text, patterns);

      expect(score).toBe(1);
    });

    it('should return 0 when no patterns match', () => {
      const text = 'hello world';
      const patterns = [/foo/, /bar/];

      const score = calculateMatchScore(text, patterns);

      expect(score).toBe(0);
    });
  });

  describe('isAboveMatchThreshold', () => {
    it('should return true for scores above threshold', () => {
      expect(isAboveMatchThreshold(0.5)).toBe(true);
      expect(isAboveMatchThreshold(MATCH_THRESHOLDS.layout)).toBe(true);
    });

    it('should return false for scores below threshold', () => {
      expect(isAboveMatchThreshold(0.2)).toBe(false);
      expect(isAboveMatchThreshold(0)).toBe(false);
    });
  });

  describe('textractConfidenceToExtraction', () => {
    it('should return high when confidence is at or above threshold', () => {
      expect(
        textractConfidenceToExtraction(MATCH_THRESHOLDS.textractConfidence),
      ).toBe('high');
      expect(textractConfidenceToExtraction(99.5)).toBe('high');
    });

    it('should return low when confidence is below threshold', () => {
      expect(
        textractConfidenceToExtraction(MATCH_THRESHOLDS.textractConfidence - 1),
      ).toBe('low');
      expect(textractConfidenceToExtraction(50)).toBe('low');
    });
  });

  describe('createFieldFromTextractConfidence', () => {
    it('should create a high confidence field when textract confidence is high', () => {
      const field = createFieldFromTextractConfidence('value', 95, 'raw');

      expect(field).toEqual({
        confidence: 'high',
        parsed: 'value',
        rawMatch: 'raw',
      });
    });

    it('should create a low confidence field when textract confidence is low', () => {
      const field = createFieldFromTextractConfidence('value', 70);

      expect(field).toEqual({
        confidence: 'low',
        parsed: 'value',
      });
    });
  });

  describe('mergeConfidence', () => {
    it('should return high when both parsing and textract confidence are high', () => {
      expect(mergeConfidence('high', 95)).toBe('high');
    });

    it('should return low when parsing confidence is low', () => {
      expect(mergeConfidence('low', 99)).toBe('low');
    });

    it('should return low when textract confidence is below threshold', () => {
      expect(mergeConfidence('high', 70)).toBe('low');
    });

    it('should return low when both are low', () => {
      expect(mergeConfidence('low', 50)).toBe('low');
    });
  });

  describe('finalizeExtraction', () => {
    const rawText = 'some document text' as NonEmptyString;

    it('should build extraction output with no issues when all fields present and high confidence', () => {
      const partialData = {
        documentType: 'scaleTicket' as const,
        fieldA: createHighConfidenceField('a'),
        fieldB: createHighConfidenceField('b'),
        rawText,
      };

      const result = finalizeExtraction({
        allFields: ['fieldA', 'fieldB'],
        confidenceFields: [partialData.fieldA, partialData.fieldB],
        documentType: 'scaleTicket',
        matchScore: 0.8,
        partialData,
        rawText,
      });

      expect(result.data.lowConfidenceFields).toEqual([]);
      expect(result.data.extractionConfidence).toBe('high');
      expect(result.reviewRequired).toBe(false);
    });

    it('should report low confidence fields', () => {
      const partialData = {
        documentType: 'scaleTicket' as const,
        fieldA: createLowConfidenceField('a'),
        rawText,
      };

      const result = finalizeExtraction({
        allFields: ['fieldA'],
        confidenceFields: [partialData.fieldA],
        documentType: 'scaleTicket',
        matchScore: 0.8,
        partialData,
        rawText,
      });

      expect(result.data.lowConfidenceFields).toEqual(['fieldA']);
      expect(result.data.extractionConfidence).toBe('low');
      expect(result.reviewRequired).toBe(true);
    });

    it('should report blank fields apart from low confidence reads', () => {
      const partialData = {
        documentType: 'transportManifest' as const,
        fieldA: createBlankField(''),
        fieldB: createLowConfidenceField(''),
        group: { name: createBlankField('') },
        rawText,
      };

      const result = finalizeExtraction({
        allFields: ['fieldA', 'fieldB', 'group'],
        confidenceFields: [partialData.fieldA, partialData.fieldB],
        documentType: 'transportManifest',
        matchScore: 0.8,
        partialData,
        rawText,
      });

      expect(result.data.blankFields).toEqual(['fieldA', 'group.name']);
      expect(result.data.lowConfidenceFields).toEqual(['fieldB']);
      expect(result.reviewReasons).toEqual([
        {
          code: 'LOW_CONFIDENCE_FIELD_B',
          description: 'Low confidence field: fieldB',
        },
        {
          code: 'BLANK_FIELD_FIELD_A',
          description: 'Field left blank on the document: fieldA',
        },
        {
          code: 'BLANK_FIELD_GROUP.NAME',
          description: 'Field left blank on the document: group.name',
        },
      ]);
    });

    it('should flag review when match score is below threshold', () => {
      const partialData = {
        documentType: 'scaleTicket' as const,
        rawText,
      };

      const result = finalizeExtraction({
        allFields: [],
        confidenceFields: [],
        documentType: 'scaleTicket',
        matchScore: 0.4,
        partialData,
        rawText,
      });

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons).toContainEqual(
        expect.objectContaining({
          description: expect.stringContaining('Layout match score') as string,
        }),
      );
    });
  });
});
