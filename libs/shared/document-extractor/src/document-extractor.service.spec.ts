import type { NonEmptyString } from '@carrot-fndn/shared/types';
import type { Mocked } from 'vitest';

import {
  stubTextExtractionResult,
  type TextExtractionResult,
  type TextExtractor,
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

  getMatchScore(): number {
    return 0.95;
  }

  parse(result: TextExtractionResult): ExtractionOutput<BaseExtractedData> {
    return buildExtractionOutput(
      JSON.parse(result.rawText) as BaseExtractedData,
      this.getMatchScore(),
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
