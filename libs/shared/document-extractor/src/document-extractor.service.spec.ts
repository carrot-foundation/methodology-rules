import type { NonEmptyString } from '@carrot-fndn/shared/types';
import type { Mocked } from 'vitest';

import { logger } from '@carrot-fndn/shared/helpers';
import {
  stubTextExtractionResult,
  type TextExtractionInput,
  type TextExtractionResult,
  type TextExtractor,
  TextractDeadlineError,
  UnreadableDocumentError,
} from '@carrot-fndn/shared/text-extractor';

import type {
  BaseExtractedData,
  DocumentExtractorConfig,
  DocumentParser,
  ExtractionOutput,
} from './document-extractor.types';

import {
  buildExtractionOutput,
  createBlankField,
  createHighConfidenceField,
  createLowConfidenceField,
} from './confidence.helpers';
import {
  createDocumentExtractor,
  DocumentExtractor,
  NoMatchingLayoutError,
} from './document-extractor.service';
import { clearRegistry, registerParser } from './layout-registry.helpers';

const STUB_TEXT = 'scale ticket content';

const buildMockOutput = (
  documentType: 'scaleTicket' | 'transportManifest' = 'scaleTicket',
): ExtractionOutput<BaseExtractedData> => ({
  data: {
    documentType,
    extractionConfidence: 'high',
    lowConfidenceFields: [],
    rawText: STUB_TEXT,
  },
  reviewReasons: [],
  reviewRequired: false,
});

class JsonMtrParser implements DocumentParser<BaseExtractedData> {
  readonly documentType = 'transportManifest' as const;
  readonly layoutId = 'json-mtr' as NonEmptyString;

  getExtractionConfidence(data: BaseExtractedData): 'high' | 'low' {
    return data.lowConfidenceFields.some(
      (field) => field.endsWith('.taxId') || field === 'wasteTypes[0].code',
    )
      ? 'low'
      : 'high';
  }

  getMatchScore(result: TextExtractionResult): number {
    const data = JSON.parse(result.rawText) as { matchScore?: number };

    return data.matchScore ?? 0.95;
  }

  parse(result: TextExtractionResult): ExtractionOutput<BaseExtractedData> {
    return buildExtractionOutput(
      JSON.parse(result.rawText) as BaseExtractedData,
      this.getMatchScore(result),
    );
  }
}

class LowScoreParser implements DocumentParser<BaseExtractedData> {
  readonly documentType = 'scaleTicket' as const;
  readonly layoutId = 'low-score-layout' as NonEmptyString;

  getMatchScore(): number {
    return 0.1;
  }

  parse(): ExtractionOutput<BaseExtractedData> {
    return buildMockOutput();
  }
}

class StubParser implements DocumentParser<BaseExtractedData> {
  readonly documentType = 'scaleTicket' as const;
  readonly layoutId = 'stub-layout' as NonEmptyString;

  getMatchScore(): number {
    return 0.9;
  }

  parse(): ExtractionOutput<BaseExtractedData> {
    return buildMockOutput();
  }
}

class StubParser2 implements DocumentParser<BaseExtractedData> {
  readonly documentType = 'scaleTicket' as const;
  readonly layoutId = 'stub-layout-2' as NonEmptyString;

  getMatchScore(): number {
    return 0.8;
  }

  parse(): ExtractionOutput<BaseExtractedData> {
    return buildMockOutput();
  }
}

const mtrData = (fields: Record<string, unknown>, low: string[] = []) =>
  stubTextExtractionResult(
    JSON.stringify({
      documentType: 'transportManifest',
      extractionConfidence: 'low',
      lowConfidenceFields: low,
      rawText: STUB_TEXT,
      ...fields,
    }),
  );

describe('DocumentExtractor', () => {
  let mockTextExtractor: Mocked<TextExtractor>;
  let extractor: DocumentExtractor;
  let stubExtractionResult: TextExtractionResult;

  beforeEach(() => {
    clearRegistry();
    registerParser('scaleTicket', 'stub-layout', StubParser);

    stubExtractionResult = stubTextExtractionResult(STUB_TEXT);

    mockTextExtractor = {
      extractText: vi.fn().mockResolvedValue(stubExtractionResult),
    };

    extractor = new DocumentExtractor(mockTextExtractor);
  });

  describe('textExtractionResult pass-through', () => {
    it('should not call textExtractor.extractText when textExtractionResult is provided', async () => {
      const preComputed = stubTextExtractionResult(STUB_TEXT);

      await extractor.extract(
        { filePath: 'test.pdf' },
        {
          documentType: 'scaleTicket',
          layouts: ['stub-layout'] as NonEmptyString[],
          textExtractionResult: preComputed,
        },
      );

      expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
    });

    it('should call textExtractor.extractText when textExtractionResult is not provided', async () => {
      await extractor.extract(
        { filePath: 'test.pdf' },
        {
          documentType: 'scaleTicket',
          layouts: ['stub-layout'] as NonEmptyString[],
        },
      );

      expect(mockTextExtractor.extractText).toHaveBeenCalledWith({
        filePath: 'test.pdf',
      });
    });

    it('should include textExtractionResult in the output', async () => {
      const result = await extractor.extract(
        { filePath: 'test.pdf' },
        {
          documentType: 'scaleTicket',
          layouts: ['stub-layout'] as NonEmptyString[],
        },
      );

      expect(result.textExtractionResult).toStrictEqual(stubExtractionResult);
    });
  });

  describe('auto-detect (no documentType)', () => {
    it('should auto-detect document type using selectBestParserGlobal', async () => {
      const result = await extractor.extract({ filePath: 'test.pdf' }, {});

      expect(result.layoutId).toBe('stub-layout');
      expect(result.textExtractionResult).toStrictEqual(stubExtractionResult);
    });

    it('should throw when no parser matches globally', async () => {
      clearRegistry();

      await expect(
        extractor.extract({ filePath: 'test.pdf' }, {}),
      ).rejects.toThrow('No matching parser found across any document type');
    });
  });

  describe('single layout', () => {
    it('should use the single layout parser', async () => {
      const result = await extractor.extract(
        { filePath: 'test.pdf' },
        {
          documentType: 'scaleTicket',
          layouts: ['stub-layout'] as NonEmptyString[],
        },
      );

      expect(result.layoutId).toBe('stub-layout');
      expect(result.textExtractionResult).toStrictEqual(stubExtractionResult);
    });

    it('should throw when parser is not found for layout', async () => {
      await expect(
        extractor.extract(
          { filePath: 'test.pdf' },
          {
            documentType: 'scaleTicket',
            layouts: ['nonexistent-layout'] as NonEmptyString[],
          },
        ),
      ).rejects.toThrow(
        'No parser found for document type "scaleTicket" with layout "nonexistent-layout"',
      );
    });
  });

  describe('multiple layouts', () => {
    beforeEach(() => {
      registerParser('scaleTicket', 'stub-layout-2', StubParser2);
    });

    it('should select the best parser among multiple layouts', async () => {
      const result = await extractor.extract(
        { filePath: 'test.pdf' },
        {
          documentType: 'scaleTicket',
          layouts: ['stub-layout', 'stub-layout-2'] as NonEmptyString[],
        },
      );

      expect(result.layoutId).toBe('stub-layout');
      expect(result.textExtractionResult).toStrictEqual(stubExtractionResult);
    });

    it('should throw when no parser matches among layouts', async () => {
      clearRegistry();
      registerParser('scaleTicket', 'low-score-layout', LowScoreParser);
      registerParser('scaleTicket', 'stub-layout-2', LowScoreParser);

      await expect(
        extractor.extract(
          { filePath: 'test.pdf' },
          {
            documentType: 'scaleTicket',
            layouts: ['low-score-layout', 'stub-layout-2'] as NonEmptyString[],
          },
        ),
      ).rejects.toThrow(
        new NoMatchingLayoutError('scaleTicket', [
          'low-score-layout',
          'stub-layout-2',
        ]),
      );
      expect(
        new NoMatchingLayoutError('scaleTicket', ['low-score-layout']).message,
      ).toBe(
        'No matching parser found for document type "scaleTicket" among layouts: low-score-layout',
      );
    });

    it.each([
      { layouts: ['unknown-layout', 'unknown-layout-2'] },
      { layouts: ['low-score-layout', 'unknown-layout'] },
    ])(
      'should throw a plain error when no layout matches and $layouts includes an unregistered layout',
      async ({ layouts }) => {
        clearRegistry();
        registerParser('scaleTicket', 'low-score-layout', LowScoreParser);

        const extraction = extractor.extract(
          { filePath: 'test.pdf' },
          {
            documentType: 'scaleTicket',
            layouts,
          },
        );

        await expect(extraction).rejects.toThrow(
          `No parser found for document type "scaleTicket" with layouts: ${layouts.join(', ')}`,
        );
        await expect(extraction).rejects.not.toBeInstanceOf(
          NoMatchingLayoutError,
        );
      },
    );
  });

  describe('layout resolution from registry', () => {
    it('should resolve layouts from registry when none provided', async () => {
      const result = await extractor.extract(
        { filePath: 'test.pdf' },
        { documentType: 'scaleTicket' },
      );

      expect(result.layoutId).toBe('stub-layout');
    });

    it('should throw when no layouts found for document type', async () => {
      await expect(
        extractor.extract(
          { filePath: 'test.pdf' },
          { documentType: 'transportManifest' },
        ),
      ).rejects.toThrow(
        'No layouts found for document type "transportManifest"',
      );
    });

    it('should resolve layouts from registry with empty layouts array', async () => {
      const result = await extractor.extract(
        { filePath: 'test.pdf' },
        { documentType: 'scaleTicket', layouts: [] },
      );

      expect(result.layoutId).toBe('stub-layout');
    });
  });

  describe('accent normalization', () => {
    it('should normalize accents in block text', async () => {
      const accentedResult: TextExtractionResult = {
        blocks: [
          { blockType: 'LINE', id: 'b1', text: 'Resíduo' },
          { blockType: 'LINE', id: 'b2', text: 'Período' },
        ],
        rawText: 'Resíduo Período',
      };

      mockTextExtractor.extractText.mockResolvedValue(accentedResult);

      const result = await extractor.extract(
        { filePath: 'test.pdf' },
        {
          documentType: 'scaleTicket',
          layouts: ['stub-layout'] as NonEmptyString[],
        },
      );

      expect(result.textExtractionResult?.blocks[0]?.text).toBe('Residuo');
      expect(result.textExtractionResult?.blocks[1]?.text).toBe('Periodo');
      expect(result.textExtractionResult?.rawText).toBe('Residuo Periodo');
    });
  });

  describe('PDF text-layer fallback', () => {
    const ocrResult = mtrData(
      {
        documentNumber: createHighConfidenceField('MTR-1'),
        generator: { taxId: createLowConfidenceField('') },
      },
      ['generator.taxId'],
    );
    const mtrConfig = {
      documentType: 'transportManifest' as const,
      layouts: ['json-mtr'] as NonEmptyString[],
      textExtractionResult: ocrResult,
    };
    const extractWithTextLayer = (
      textLayer: Promise<TextExtractionResult>,
      config: DocumentExtractorConfig = mtrConfig,
    ) =>
      new DocumentExtractor(mockTextExtractor, {
        extractText: () => textLayer,
      }).extract({ filePath: 'mtr.pdf' }, config);
    const extractOcrOnly = () =>
      extractor.extract({ filePath: 'mtr.pdf' }, mtrConfig);

    beforeEach(() => {
      registerParser('transportManifest', 'json-mtr', JsonMtrParser);
    });

    it.each([
      { config: mtrConfig, path: 'a single layout' },
      {
        config: {
          ...mtrConfig,
          layouts: ['json-mtr', 'stub-layout'] as NonEmptyString[],
        },
        path: 'several layouts',
      },
      { config: { textExtractionResult: ocrResult }, path: 'auto-detection' },
    ])(
      'should fill a low-confidence field through $path',
      async ({ config }) => {
        const result = await extractWithTextLayer(
          Promise.resolve(
            mtrData({
              documentNumber: createHighConfidenceField('MTR-1'),
              generator: {
                taxId: createHighConfidenceField('12.345.678/0001-90'),
              },
            }),
          ),
          config,
        );

        expect(result).toMatchObject({
          data: {
            generator: {
              taxId: createHighConfidenceField('12.345.678/0001-90'),
            },
            lowConfidenceFields: [],
          },
          layoutId: 'json-mtr',
          reviewReasons: [],
          reviewRequired: false,
          textExtractionResult: ocrResult,
        });
      },
    );

    it('should flag a disagreement without filling', async () => {
      const ocrOnly = await extractOcrOnly();
      const result = await extractWithTextLayer(
        Promise.resolve(
          mtrData({
            documentNumber: createHighConfidenceField('MTR-2'),
            generator: {
              taxId: createHighConfidenceField('12.345.678/0001-90'),
            },
          }),
        ),
      );

      expect(result).toEqual({
        ...ocrOnly,
        reviewReasons: [
          ...ocrOnly.reviewReasons,
          {
            code: 'TEXT_LAYER_MISMATCH',
            description: expect.stringContaining('documentNumber') as string,
          },
        ],
        reviewRequired: true,
      });
    });

    it.each([
      {
        description: 'no anchor agrees',
        textLayer: () =>
          Promise.resolve(
            mtrData({
              generator: {
                taxId: createHighConfidenceField('12.345.678/0001-90'),
              },
            }),
          ),
      },
    ])(
      'should return the OCR-only output when $description',
      async ({ textLayer }) => {
        expect(await extractWithTextLayer(textLayer())).toEqual(
          await extractOcrOnly(),
        );
      },
    );

    it.each([
      {
        error: Object.assign(new Error('no text'), { name: 'ZodError' }),
      },
      {
        error: Object.assign(new Error('not a PDF'), {
          name: 'InvalidPDFException',
        }),
      },
      { error: new UnreadableDocumentError('Unreadable document') },
    ])(
      'should keep OCR-only output for an unusable text layer ($error)',
      async ({ error }) => {
        expect(await extractWithTextLayer(Promise.reject(error))).toEqual(
          await extractOcrOnly(),
        );
      },
    );

    it.each([
      new Error('Storage request timed out'),
      'Unexpected text-layer rejection',
    ])(
      'should propagate unexpected text-layer failures (%s)',
      async (error) => {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- exercise non-Error rejections as well
        const textLayerFailure = Promise.reject(error);

        await expect(extractWithTextLayer(textLayerFailure)).rejects.toBe(
          error,
        );
      },
    );

    it('should keep the OCR-only output when the text layer would fill nothing', async () => {
      const config = {
        ...mtrConfig,
        textExtractionResult: mtrData({
          documentNumber: createHighConfidenceField('MTR-1'),
        }),
      };

      expect(
        await extractWithTextLayer(
          Promise.resolve(
            mtrData({ documentNumber: createHighConfidenceField('MTR-2') }),
          ),
          config,
        ),
      ).toEqual(await extractor.extract({ filePath: 'mtr.pdf' }, config));
    });

    it('should not read the text layer for other document types', async () => {
      const textLayerExtractor = { extractText: vi.fn() };

      await new DocumentExtractor(
        mockTextExtractor,
        textLayerExtractor,
      ).extract(
        { filePath: 'ticket.pdf' },
        {
          documentType: 'scaleTicket',
          layouts: ['stub-layout'] as NonEmptyString[],
        },
      );

      expect(textLayerExtractor.extractText).not.toHaveBeenCalled();
    });
  });

  it('should recover an empty low-confidence MTR tax ID after an unreadable text layer', async () => {
    registerParser('transportManifest', 'json-mtr', JsonMtrParser);
    const documentNumber = createHighConfidenceField('MTR-1');
    const name = createHighConfidenceField('Synthetic Generator');
    const taxId = createHighConfidenceField('00.000.000/0000-00');
    const pdfOcr = mtrData(
      {
        documentNumber,
        generator: { name, taxId: createLowConfidenceField('') },
      },
      ['generator.taxId'],
    );

    mockTextExtractor.extractText.mockResolvedValue(
      mtrData({ documentNumber, generator: { name, taxId } }),
    );

    const result = await new DocumentExtractor(
      mockTextExtractor,
      { extractText: vi.fn().mockRejectedValue(new UnreadableDocumentError()) },
      vi.fn().mockResolvedValue(new Uint8Array([1])),
    ).extract({ filePath: 'mtr.pdf' }, { textExtractionResult: pdfOcr });

    expect(result).toMatchObject({
      data: {
        extractionConfidence: 'high',
        generator: { name, taxId },
        lowConfidenceFields: [],
      },
      reviewReasons: [],
      reviewRequired: false,
      textExtractionResult: pdfOcr,
    });
  });

  describe('rendered PDF OCR guards', () => {
    const documentNumber = createHighConfidenceField('MTR-1');
    const name = createHighConfidenceField('Synthetic Company');
    const taxId = createHighConfidenceField('00.000.000/0000-00');
    const emptyTaxId = createLowConfidenceField('');
    const receiver = { taxId };
    const pdfFields = {
      documentNumber,
      generator: { name, taxId: emptyTaxId },
      receiver,
    };
    const imageFields = {
      documentNumber,
      generator: { name, taxId },
      receiver,
    };
    const wasteCode = createHighConfidenceField('123456');
    const pdfWasteEntry = {
      code: createLowConfidenceField(''),
      description: createHighConfidenceField('12345 - Synthetic waste'),
      quantity: createHighConfidenceField(1.25),
      unit: createHighConfidenceField('Tonelada'),
    };
    const recoveredWasteEntry = {
      ...pdfWasteEntry,
      classification: createHighConfidenceField('Synthetic class'),
      code: wasteCode,
      description: createHighConfidenceField('Synthetic waste'),
    };
    const pdfWithLowWasteCode = mtrData(
      { documentNumber, wasteTypes: [pdfWasteEntry] },
      ['wasteTypes[0].code'],
    );
    const pdfOcr = mtrData(pdfFields, ['generator.taxId']);
    const png = new Uint8Array([1]);
    const input = { filePath: 'mtr.pdf' };
    const render = vi.fn();
    const textLayer = { extractText: vi.fn() };
    const extract = (
      baseline = pdfOcr,
      extractionInput: TextExtractionInput = input,
    ) =>
      new DocumentExtractor(mockTextExtractor, textLayer, render).extract(
        extractionInput,
        { textExtractionResult: baseline },
      );

    beforeEach(() => {
      registerParser('transportManifest', 'json-mtr', JsonMtrParser);
      render.mockReset().mockResolvedValue(png);
      textLayer.extractText
        .mockReset()
        .mockRejectedValue(new UnreadableDocumentError());
      mockTextExtractor.extractText.mockResolvedValue(mtrData(imageFields));
    });

    it('should fill only the hauler tax ID after a text-layer merge', async () => {
      const transportDate = createBlankField('');
      const vehiclePlate = createLowConfidenceField('AAA0000');
      const issueDate = createHighConfidenceField('01/01/2000');
      const baseline = mtrData(
        {
          blankFields: ['transportDate'],
          documentNumber,
          hauler: { name, taxId: emptyTaxId },
          transportDate,
          vehiclePlate,
        },
        ['hauler.taxId', 'vehiclePlate'],
      );

      textLayer.extractText.mockResolvedValue(
        mtrData({ documentNumber, issueDate }),
      );
      mockTextExtractor.extractText.mockResolvedValue(
        mtrData({
          ...imageFields,
          hauler: {
            name: createHighConfidenceField('Synthétic company'),
            taxId,
          },
          transportDate: createHighConfidenceField('02/01/2000'),
          vehiclePlate: createHighConfidenceField('BBB0000'),
        }),
      );

      const result = await extract(baseline);

      expect(result).toMatchObject({
        data: {
          blankFields: ['transportDate'],
          extractionConfidence: 'high',
          hauler: { name, taxId },
          issueDate,
          lowConfidenceFields: ['vehiclePlate'],
          transportDate,
          vehiclePlate,
        },
        reviewRequired: true,
        textExtractionResult: baseline,
      });
      expect(result.data).not.toHaveProperty('generator');
      expect(result.reviewReasons.map(({ code }) => code)).toEqual([
        'LOW_CONFIDENCE_VEHICLE_PLATE',
        'BLANK_FIELD_TRANSPORT_DATE',
      ]);
      expect(mockTextExtractor.extractText).toHaveBeenCalledWith(
        { filePath: 'rendered-mtr.png' },
        png,
      );
    });

    it('should fill the waste code from the text layer before rendering', async () => {
      textLayer.extractText.mockResolvedValue(
        mtrData({ documentNumber, wasteTypes: [recoveredWasteEntry] }),
      );

      expect(await extract(pdfWithLowWasteCode)).toMatchObject({
        data: {
          extractionConfidence: 'high',
          lowConfidenceFields: [],
          wasteTypes: [{ ...pdfWasteEntry, code: wasteCode }],
        },
        reviewReasons: [],
        reviewRequired: false,
        textExtractionResult: pdfWithLowWasteCode,
      });
      expect(render).not.toHaveBeenCalled();
    });

    it('should retry a low waste code when the text layer is unreadable', async () => {
      mockTextExtractor.extractText.mockResolvedValue(
        mtrData({ ...imageFields, wasteTypes: [recoveredWasteEntry] }),
      );

      const result = await extract(pdfWithLowWasteCode);

      expect(result).toMatchObject({
        data: {
          extractionConfidence: 'high',
          lowConfidenceFields: [],
          wasteTypes: [{ ...pdfWasteEntry, code: wasteCode }],
        },
        reviewReasons: [],
        reviewRequired: false,
        textExtractionResult: pdfWithLowWasteCode,
      });
      expect(result.data).not.toHaveProperty('generator');
      expect(render).toHaveBeenCalledOnce();
    });

    it('should keep the waste review when the recovered row is different', async () => {
      mockTextExtractor.extractText.mockResolvedValue(
        mtrData({
          documentNumber,
          wasteTypes: [
            {
              ...recoveredWasteEntry,
              quantity: createHighConfidenceField(125),
            },
          ],
        }),
      );

      expect(await extract(pdfWithLowWasteCode)).toEqual(
        await extractor.extract(input, {
          textExtractionResult: pdfWithLowWasteCode,
        }),
      );
      expect(render).toHaveBeenCalledOnce();
    });

    it('should skip rendering for multiple waste entries without an eligible tax ID', async () => {
      await extract(
        mtrData(
          { documentNumber, wasteTypes: [pdfWasteEntry, pdfWasteEntry] },
          ['wasteTypes[0].code', 'wasteTypes[1].code'],
        ),
      );

      expect(render).not.toHaveBeenCalled();
    });

    it.each([
      {
        description: 'the PDF waste unit was unreadable',
        overrides: {
          documentNumber,
          wasteTypes: [
            { ...pdfWasteEntry, unit: createLowConfidenceField('') },
          ],
        },
      },
      {
        description: 'the PDF waste quantity was unreadable',
        overrides: {
          documentNumber,
          wasteTypes: [
            { ...pdfWasteEntry, quantity: createLowConfidenceField(undefined) },
          ],
        },
      },
      {
        description: 'the PDF document number was unreadable',
        overrides: {
          documentNumber: createLowConfidenceField(''),
          wasteTypes: [pdfWasteEntry],
        },
      },
      {
        description: 'the PDF waste description had no code fragment',
        overrides: {
          documentNumber,
          wasteTypes: [
            {
              ...pdfWasteEntry,
              description: createHighConfidenceField('Synthetic waste'),
            },
          ],
        },
      },
    ])(
      'should skip the waste image retry when $description',
      async ({ overrides }) => {
        await extract(mtrData(overrides, ['wasteTypes[0].code']));

        expect(render).not.toHaveBeenCalled();
        expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
      },
    );

    it.each([
      {
        description: 'the role name changes',
        overrides: {
          generator: {
            name: createHighConfidenceField('Other Company'),
            taxId,
          },
        },
      },
      {
        description: 'the document number changes',
        overrides: { documentNumber: createHighConfidenceField('MTR-2') },
      },
      {
        description: 'another high anchor conflicts',
        overrides: {
          receiver: { taxId: createHighConfidenceField('99.999.999/9999-99') },
        },
      },
      {
        description: 'the image layout score is low',
        overrides: { matchScore: 0.4 },
      },
    ])('should keep the baseline when $description', async ({ overrides }) => {
      mockTextExtractor.extractText.mockResolvedValue(
        mtrData({ ...imageFields, ...overrides }),
      );

      expect(await extract()).toEqual(
        await extractor.extract(input, { textExtractionResult: pdfOcr }),
      );
      expect(mockTextExtractor.extractText).toHaveBeenCalledTimes(1);
    });

    it.each([
      {
        description: 'the tax ID was explicitly blank',
        overrides: { generator: { name, taxId: createBlankField('') } },
      },
      {
        description: 'the tax ID has a low-confidence value',
        overrides: {
          generator: { name, taxId: createLowConfidenceField('0') },
        },
      },
      {
        description: 'the baseline layout score is low',
        overrides: { matchScore: 0.4 },
      },
    ])('should skip rendering when $description', async ({ overrides }) => {
      await extract(mtrData({ ...pdfFields, ...overrides }));

      expect(render).not.toHaveBeenCalled();
      expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
    });

    it('should skip rendering when the text layer records a mismatch', async () => {
      textLayer.extractText.mockResolvedValue(
        mtrData({
          ...imageFields,
          documentNumber: createHighConfidenceField('MTR-2'),
        }),
      );

      const result = await extract();

      expect(result.reviewReasons.map(({ code }) => code)).toContain(
        'TEXT_LAYER_MISMATCH',
      );
      expect(render).not.toHaveBeenCalled();
    });

    it('should keep the low tax ID when the text layer conflicts without filling a field', async () => {
      textLayer.extractText.mockResolvedValue(
        mtrData({
          ...pdfFields,
          documentNumber: createHighConfidenceField('MTR-2'),
        }),
      );

      expect(await extract()).toEqual(
        await extractor.extract(input, { textExtractionResult: pdfOcr }),
      );
      expect(render).not.toHaveBeenCalled();
    });

    it('should allow image OCR when an agreeing text layer fills no fields', async () => {
      textLayer.extractText.mockResolvedValue(pdfOcr);

      expect(await extract()).toMatchObject({
        data: { generator: { taxId } },
        reviewRequired: false,
      });
      expect(render).toHaveBeenCalledOnce();
    });

    it('should skip rendering for another document type', async () => {
      await new DocumentExtractor(mockTextExtractor, textLayer, render).extract(
        { filePath: 'ticket.pdf' },
        {
          documentType: 'scaleTicket',
          textExtractionResult: stubExtractionResult,
        },
      );

      expect(render).not.toHaveBeenCalled();
    });

    it('should keep the baseline when the PDF cannot be rendered as one page', async () => {
      render.mockResolvedValue(undefined);

      expect(await extract()).toEqual(
        await extractor.extract(input, { textExtractionResult: pdfOcr }),
      );
      expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
    });

    it('should keep the baseline when no image text is readable', async () => {
      mockTextExtractor.extractText.mockRejectedValue(
        new UnreadableDocumentError(),
      );

      expect(await extract()).toEqual(
        await extractor.extract(input, { textExtractionResult: pdfOcr }),
      );
    });

    describe('with an invocation deadline', () => {
      const now = 1_000_000;

      beforeEach(() => {
        vi.spyOn(Date, 'now').mockReturnValue(now);
      });

      it('should keep the baseline without rendering when the retry cannot finish in time', async () => {
        const info = vi.spyOn(logger, 'info');
        const deadlineMs = now + 29_999;

        expect(await extract(pdfOcr, { ...input, deadlineMs })).toEqual(
          await extractor.extract(input, { textExtractionResult: pdfOcr }),
        );
        expect(render).not.toHaveBeenCalled();
        expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
        expect(info).toHaveBeenCalledWith(
          {
            outcome: 'insufficient_time',
            remainingMs: 29_999,
            requiredMs: 30_000,
          },
          'Rendered PDF page OCR retry',
        );
      });

      it('should run the retry under the same deadline when it can finish in time', async () => {
        const deadlineMs = now + 30_000;

        expect(await extract(pdfOcr, { ...input, deadlineMs })).toMatchObject({
          data: { generator: { taxId } },
          reviewRequired: false,
        });
        expect(render).toHaveBeenCalledWith({ ...input, deadlineMs });
        expect(mockTextExtractor.extractText).toHaveBeenCalledWith(
          { deadlineMs, filePath: 'rendered-mtr.png' },
          png,
        );
      });

      it('should bound the rendered page OCR by the caller deadline', async () => {
        const deadlineMs = now + 30_000;
        const error = new TextractDeadlineError();

        mockTextExtractor.extractText.mockRejectedValueOnce(error);

        await expect(extract(pdfOcr, { ...input, deadlineMs })).rejects.toBe(
          error,
        );
        expect(mockTextExtractor.extractText).toHaveBeenCalledWith(
          { deadlineMs, filePath: 'rendered-mtr.png' },
          png,
        );
      });
    });

    it('should propagate unexpected renderer and OCR errors', async () => {
      const error = new Error('Service unavailable');

      render.mockRejectedValueOnce(error);
      await expect(extract()).rejects.toBe(error);

      mockTextExtractor.extractText.mockRejectedValue(error);
      await expect(extract()).rejects.toBe(error);
    });
  });

  describe('createDocumentExtractor', () => {
    it('should create a DocumentExtractorService instance', async () => {
      const service = createDocumentExtractor(mockTextExtractor);

      const result = await service.extract(
        { filePath: 'test.pdf' },
        {
          documentType: 'scaleTicket',
          layouts: ['stub-layout'] as NonEmptyString[],
        },
      );

      expect(result.layoutId).toBe('stub-layout');
    });
  });
});
