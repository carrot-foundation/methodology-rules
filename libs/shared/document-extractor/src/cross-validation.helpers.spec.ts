import type { NonEmptyString } from '@carrot-fndn/shared/types';

import { TextractDeadlineError } from '@carrot-fndn/shared/text-extractor';

import type {
  AttachmentInfo,
  CrossValidationConfig,
  CrossValidationInput,
} from './cross-validation.types';
import type {
  BaseExtractedData,
  DocumentExtractorConfig,
  ExtractionOutput,
} from './document-extractor.types';

import { crossValidateAttachments } from './cross-validation.helpers';
import {
  type DocumentExtractorService,
  NoMatchingLayoutError,
} from './document-extractor.service';

interface TestEventData {
  documentType: string;
  expectedValue: string;
}

interface TestExtractedData extends BaseExtractedData {
  value: string;
}

const createMockExtractor = (
  extractResult?: ExtractionOutput<TestExtractedData>,
  error?: Error,
): DocumentExtractorService => ({
  extract: vi.fn().mockImplementation(() => {
    if (error) {
      return Promise.reject(error);
    }

    return Promise.resolve(extractResult);
  }),
});

const createConfig = (
  overrides?: Partial<CrossValidationConfig<TestEventData, TestExtractedData>>,
): CrossValidationConfig<TestEventData, TestExtractedData> => ({
  getExtractorConfig: (
    eventData: TestEventData,
  ): DocumentExtractorConfig | undefined => {
    if (eventData.documentType === 'CDF') {
      return {
        documentType: 'recyclingManifest',
        layouts: [
          'cdf-sinfat',
          'cdf-custom-1',
          'cdf-sinir',
        ] as NonEmptyString[],
      };
    }

    if (eventData.documentType === 'MTR') {
      return {
        documentType: 'transportManifest',
        layouts: ['mtr-sinir', 'mtr-sigor', 'mtr-sinfat'] as NonEmptyString[],
      };
    }

    return undefined;
  },
  validate: () => ({ failMessages: [] }),
  ...overrides,
});

const createAttachmentInfo = (id: string): AttachmentInfo => ({
  attachmentId: id,
  s3Bucket: 'test-bucket',
  s3Key: `test-key-${id}`,
});

const createEventData = (
  documentType: string,
  expectedValue: string,
): TestEventData => ({
  documentType,
  expectedValue,
});

const createExtractionOutput = (
  overrides?: Partial<ExtractionOutput<TestExtractedData>>,
): ExtractionOutput<TestExtractedData> => ({
  data: {
    documentType: 'recyclingManifest',
    extractionConfidence: 'high',
    lowConfidenceFields: [],
    rawText: 'test raw text' as never,
    value: 'extracted-value',
  },
  reviewReasons: [],
  reviewRequired: false,
  ...overrides,
});

describe('crossValidateAttachments', () => {
  it('should return empty result when inputs array is empty', async () => {
    const extractor = createMockExtractor();
    const config = createConfig();

    const result = await crossValidateAttachments([], config, extractor);

    expect(result).toEqual({
      crossValidation: {},
      extractionMetadata: {},
      failMessages: [],
      failReasons: [],
      observations: [],
      passMessages: [],
      reviewReasons: [],
      reviewRequired: false,
    });
    expect(extractor.extract).not.toHaveBeenCalled();
  });

  it('should set reviewRequired when document type is unknown', async () => {
    const extractor = createMockExtractor();
    const config = createConfig();
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('UNKNOWN_TYPE', 'value'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.reviewRequired).toBe(true);
    expect(result.reviewReasons).toEqual([
      {
        code: 'UNKNOWN_DOCUMENT_TYPE',
        description:
          'Unknown document type, cannot perform cross-validation for attachment att-1',
      },
    ]);
    expect(extractor.extract).not.toHaveBeenCalled();
  });

  it('should extract document and call validate function', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const validateFunction = vi.fn().mockReturnValue({ failMessages: [] });
    const config = createConfig({ validate: validateFunction });
    const eventData = createEventData('CDF', 'expected');
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData,
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(extractor.extract).toHaveBeenCalledWith(
      { s3Bucket: 'test-bucket', s3Key: 'test-key-att-1' },
      {
        documentType: 'recyclingManifest',
        layouts: [
          'cdf-sinfat',
          'cdf-custom-1',
          'cdf-sinir',
        ] as NonEmptyString[],
      },
    );
    expect(validateFunction).toHaveBeenCalledWith(extractionOutput, eventData);
    expect(result.failMessages).toEqual([]);
    expect(result.reviewRequired).toBe(false);
  });

  it.each([1, 2])(
    'keeps the existing flat payload when one attachment appears %i time(s)',
    async (inputCount) => {
      const extractionOutput = createExtractionOutput();
      const extractor = createMockExtractor(extractionOutput);
      const config = createConfig({
        validate: () => ({
          crossValidation: {
            documentNumber: { event: '123', extracted: '456' },
          },
          failMessages: [],
        }),
      });
      const inputs = Array.from({ length: inputCount }, () => ({
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      }));

      const result = await crossValidateAttachments(inputs, config, extractor);

      expect(result.crossValidation).toEqual({
        documentNumber: { event: '123', extracted: '456' },
      });
      expect(result).not.toHaveProperty('crossValidationByAttachment');
      expect(result.extractionMetadata['att-1']).toEqual({
        documentType: 'recyclingManifest',
        layoutId: null,
        layouts: [
          'cdf-sinfat',
          'cdf-custom-1',
          'cdf-sinir',
        ] as NonEmptyString[],
        s3Uri: 's3://test-bucket/test-key-att-1',
      });
    },
  );

  it('keeps comparisons for each attachment with the same audit field', async () => {
    const extraction = createExtractionOutput();
    const extractor: DocumentExtractorService = {
      extract: vi
        .fn()
        .mockResolvedValueOnce({
          ...extraction,
          data: { ...extraction.data, value: 'extracted-first' },
        })
        .mockResolvedValueOnce({
          ...extraction,
          data: { ...extraction.data, value: 'extracted-second' },
        }),
    };
    const config = createConfig({
      validate: ({ data }, eventData) => ({
        crossValidation: {
          documentNumber: {
            event: eventData.expectedValue,
            extracted: data.value,
          },
        },
        failMessages: [],
      }),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('MTR', 'synthetic-first'),
      },
      {
        attachmentInfo: createAttachmentInfo('att-2'),
        eventData: createEventData('MTR', 'synthetic-second'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.crossValidation).toEqual({
      documentNumber: {
        event: 'synthetic-second',
        extracted: 'extracted-second',
      },
    });
    expect(result).toHaveProperty('crossValidationByAttachment', {
      'att-1': {
        documentNumber: {
          event: 'synthetic-first',
          extracted: 'extracted-first',
        },
      },
      'att-2': {
        documentNumber: {
          event: 'synthetic-second',
          extracted: 'extracted-second',
        },
      },
    });
  });

  it('should include extraction metadata with null layouts when not provided', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const config = createConfig({
      getExtractorConfig: () => ({ documentType: 'recyclingManifest' }),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.extractionMetadata['att-1']).toEqual({
      documentType: 'recyclingManifest',
      layoutId: null,
      layouts: null,
      s3Uri: 's3://test-bucket/test-key-att-1',
    });
  });

  it('should fall back to extracted documentType when config omits it', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const config = createConfig({
      getExtractorConfig: () => ({}),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.extractionMetadata['att-1']).toEqual(
      expect.objectContaining({
        documentType: 'recyclingManifest',
      }),
    );
  });

  it('should collect fail messages from validation', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const config = createConfig({
      validate: () => ({
        failMessages: ['Value mismatch: expected X got Y'],
      }),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.failMessages).toEqual(['Value mismatch: expected X got Y']);
  });

  it('should set reviewRequired when extraction result requires review', async () => {
    const extractionOutput = createExtractionOutput({
      reviewReasons: [
        {
          code: 'LOW_CONFIDENCE_VALUE',
          description: 'Low confidence extraction',
        },
      ],
      reviewRequired: true,
    });
    const extractor = createMockExtractor(extractionOutput);
    const config = createConfig();
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.reviewRequired).toBe(true);
    expect(result.reviewReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'LOW_CONFIDENCE_VALUE' }),
      ]),
    );
  });

  it('should record a finding when OCR cannot read the document', async () => {
    const error = new Error('Extraction failed');

    error.name = 'BadDocumentException';

    const extractor = createMockExtractor(undefined, error);
    const config = createConfig();
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.failMessages).toEqual([
      'Document extraction failed for attachment att-1: Extraction failed',
    ]);
    expect(result.failReasons).toEqual([
      {
        code: 'EXTRACTION_FAILED',
        description:
          'Document extraction failed for attachment att-1: Extraction failed',
      },
    ]);
  });

  it.each([
    new TextractDeadlineError(),
    Object.assign(new Error('OCR request throttled'), {
      name: 'ThrottlingException',
    }),
  ])('should propagate $name without recording a finding', async (error) => {
    const extractor = createMockExtractor(undefined, error);
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    await expect(
      crossValidateAttachments(inputs, createConfig(), extractor),
    ).rejects.toBe(error);
  });

  it('should fail with a layout not recognized reason when no layout matches the document', async () => {
    const extractor = createMockExtractor(
      undefined,
      new NoMatchingLayoutError('transportManifest', ['layout-a', 'layout-b']),
    );
    const config = createConfig();
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('MTR', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);
    const description =
      'Attachment att-1 does not match any supported layout: No matching parser found for document type "transportManifest" among layouts: layout-a, layout-b';

    expect(result.failMessages).toEqual([description]);
    expect(result.failReasons).toEqual([
      { code: 'LAYOUT_NOT_RECOGNIZED', description },
    ]);
  });

  it('should propagate non-Error exceptions', async () => {
    const extractor = createMockExtractor();

    vi.mocked(
      extractor.extract as (...arguments_: unknown[]) => unknown,
    ).mockRejectedValue('string error');
    const config = createConfig();
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    await expect(
      crossValidateAttachments(inputs, config, extractor),
    ).rejects.toBe('string error');
  });

  it('should record the low-confidence fields of every attachment once in crossValidation', async () => {
    const extractor: DocumentExtractorService = {
      extract: vi
        .fn()
        .mockResolvedValueOnce(
          createExtractionOutput({
            data: {
              ...createExtractionOutput().data,
              lowConfidenceFields: ['transportDate', 'wasteTypes[0].code'],
            },
            reviewRequired: true,
          }),
        )
        .mockResolvedValueOnce(
          createExtractionOutput({
            data: {
              ...createExtractionOutput().data,
              lowConfidenceFields: ['transportDate', 'vehiclePlate'],
            },
            reviewRequired: true,
          }),
        ),
    };
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('MTR', 'value1'),
      },
      {
        attachmentInfo: createAttachmentInfo('att-2'),
        eventData: createEventData('MTR', 'value2'),
      },
    ];

    const result = await crossValidateAttachments(
      inputs,
      createConfig(),
      extractor,
    );

    expect(result.crossValidation['lowConfidenceFields']).toEqual([
      'transportDate',
      'wasteTypes[0].code',
      'vehiclePlate',
    ]);
  });

  it('should record no low-confidence fields when the extraction needs no review', async () => {
    const extractor = createMockExtractor(createExtractionOutput());
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('MTR', 'value1'),
      },
    ];

    const result = await crossValidateAttachments(
      inputs,
      createConfig(),
      extractor,
    );

    expect(result.crossValidation).not.toHaveProperty('lowConfidenceFields');
  });

  it('should process multiple inputs and aggregate results', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    let callCount = 0;
    const config = createConfig({
      validate: () => {
        callCount++;

        return {
          failMessages: callCount === 1 ? ['Error from first'] : [],
        };
      },
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'value1'),
      },
      {
        attachmentInfo: createAttachmentInfo('att-2'),
        eventData: createEventData('MTR', 'value2'),
      },
    ];

    const deadlineMs = 10_000;
    const result = await crossValidateAttachments(
      inputs,
      config,
      extractor,
      deadlineMs,
    );

    expect(extractor.extract).toHaveBeenNthCalledWith(
      1,
      { deadlineMs, s3Bucket: 'test-bucket', s3Key: 'test-key-att-1' },
      expect.objectContaining({ documentType: 'recyclingManifest' }),
    );
    expect(extractor.extract).toHaveBeenNthCalledWith(
      2,
      { deadlineMs, s3Bucket: 'test-bucket', s3Key: 'test-key-att-2' },
      expect.objectContaining({ documentType: 'transportManifest' }),
    );
    expect(extractor.extract).toHaveBeenCalledTimes(2);
    expect(result.failMessages).toEqual(['Error from first']);
    expect(result.extractionMetadata['att-1']).toBeDefined();
    expect(result.extractionMetadata['att-2']).toBeDefined();
  });

  it('should continue processing after unknown document type', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const validateFunction = vi.fn().mockReturnValue({ failMessages: [] });
    const config = createConfig({ validate: validateFunction });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('UNKNOWN', 'value1'),
      },
      {
        attachmentInfo: createAttachmentInfo('att-2'),
        eventData: createEventData('CDF', 'value2'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.reviewRequired).toBe(true);
    expect(result.reviewReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'UNKNOWN_DOCUMENT_TYPE',
          description: expect.stringContaining('att-1') as string,
        }),
      ]),
    );
    expect(extractor.extract).toHaveBeenCalledTimes(1);
    expect(validateFunction).toHaveBeenCalledTimes(1);
  });

  it('should set reviewRequired without reviewReasons when validate omits them', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const config = createConfig({
      validate: () => ({
        failMessages: [],
        reviewRequired: true,
      }),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.reviewRequired).toBe(true);
    expect(result.reviewReasons).toHaveLength(0);
  });

  it('should collect reviewReasons from validate callback', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const config = createConfig({
      validate: () => ({
        failMessages: [],
        reviewReasons: [
          {
            code: 'NAME_SIMILARITY_LOW',
            description: 'Name similarity low: 45%',
          },
        ],
        reviewRequired: true,
      }),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.reviewRequired).toBe(true);
    expect(result.reviewReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ description: 'Name similarity low: 45%' }),
      ]),
    );
    expect(result.failMessages).toHaveLength(0);
  });

  it('should collect observations from validate callback without requiring review', async () => {
    const observation = {
      code: 'DATE_WITHIN_TOLERANCE',
      description: 'Date differs within the accepted window',
    };
    const extractor = createMockExtractor(createExtractionOutput());
    const config = createConfig({
      validate: () => ({ failMessages: [], observations: [observation] }),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.observations).toEqual([observation]);
    expect(result.reviewRequired).toBe(false);
  });

  it('should collect passMessage from validate callback', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const config = createConfig({
      validate: () => ({
        failMessages: [],
        passMessage: 'Valid CDF attachment declared for 500 kg',
      }),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.passMessages).toEqual([
      'Valid CDF attachment declared for 500 kg',
    ]);
    expect(result.failMessages).toHaveLength(0);
  });

  it('should merge extractionMetadata into _extraction_xxx entry', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const config = createConfig({
      validate: () => ({
        extractionMetadata: {
          layoutConfig: { unsupportedFields: ['vehiclePlate'] },
        },
        failMessages: [],
      }),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.extractionMetadata['att-1']).toEqual(
      expect.objectContaining({
        documentType: 'recyclingManifest',
        layoutConfig: { unsupportedFields: ['vehiclePlate'] },
      }),
    );
  });

  it('should collect failReasons from validate callback', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const config = createConfig({
      validate: () => ({
        failMessages: ['Tax ID mismatch'],
        failReasons: [
          {
            code: 'TAX_ID_MISMATCH',
            description: 'Tax ID mismatch',
          },
        ],
      }),
    });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'expected'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.failReasons).toEqual([
      expect.objectContaining({ code: 'TAX_ID_MISMATCH' }),
    ]);
    expect(result.failMessages).toEqual(['Tax ID mismatch']);
  });

  it('should continue processing after an unreadable document', async () => {
    const extractionOutput = createExtractionOutput();
    const extractor = createMockExtractor(extractionOutput);
    const error = new Error('First extraction failed');

    error.name = 'BadDocumentException';

    let callCount = 0;

    vi.mocked(
      extractor.extract as (...arguments_: unknown[]) => unknown,
    ).mockImplementation(() => {
      callCount++;

      if (callCount === 1) {
        return Promise.reject(error);
      }

      return Promise.resolve(extractionOutput);
    });
    const validateFunction = vi.fn().mockReturnValue({ failMessages: [] });
    const config = createConfig({ validate: validateFunction });
    const inputs: CrossValidationInput<TestEventData>[] = [
      {
        attachmentInfo: createAttachmentInfo('att-1'),
        eventData: createEventData('CDF', 'value1'),
      },
      {
        attachmentInfo: createAttachmentInfo('att-2'),
        eventData: createEventData('CDF', 'value2'),
      },
    ];

    const result = await crossValidateAttachments(inputs, config, extractor);

    expect(result.failMessages[0]).toContain('First extraction failed');
    expect(extractor.extract).toHaveBeenCalledTimes(2);
    expect(validateFunction).toHaveBeenCalledTimes(1);
  });
});
