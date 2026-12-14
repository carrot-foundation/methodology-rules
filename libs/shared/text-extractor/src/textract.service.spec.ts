import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  type Block,
  BlockType,
  DetectDocumentTextCommand,
  TextractClient,
} from '@aws-sdk/client-textract';
import { logger } from '@carrot-fndn/shared/helpers';
import { sdkStreamMixin } from '@smithy/util-stream';
import { type AwsClientStub, mockClient } from 'aws-sdk-client-mock';
import { Readable } from 'node:stream';

import type { TextExtractionResult } from './text-extractor.types';

import { splitPdfPages } from './pdf-splitter.helpers';
import {
  TextractDeadlineError,
  UnreadableDocumentError,
} from './text-extraction.errors';
import { TextractService } from './textract.service';

vi.mock('node:fs/promises', () => ({
  readFile: vi.fn().mockResolvedValue(Buffer.from('test')),
}));

// Prevent AWS SDK credential chain from reading real config files in Vitest workers,
// which can cause "Cannot read properties of undefined (reading 'then')" when
// node:fs/promises is mocked (see aws/aws-sdk-js-v3#4756). We mock the loader so
// config file reads are never attempted; node-config-provider only needs
// getProfileName and loadSharedConfigFiles.
vi.mock('@smithy/shared-ini-file-loader', () => {
  const DEFAULT_PROFILE = 'default';
  const emptyConfig = { configFile: {}, credentialsFile: {} };

  return {
    getProfileName: (init?: { profile?: string }) =>
      init?.profile ?? process.env['AWS_PROFILE'] ?? DEFAULT_PROFILE,
    loadSharedConfigFiles: () => Promise.resolve(emptyConfig),
  };
});

vi.mock('./pdf-splitter.helpers', () => ({
  splitPdfPages: vi.fn(),
}));

const mockSplitPdfPages = vi.mocked(splitPdfPages);

describe('TextractService', () => {
  let textractClientMock: AwsClientStub<TextractClient>;
  let s3ClientMock: AwsClientStub<S3Client>;
  let service: TextractService;

  beforeEach(() => {
    textractClientMock = mockClient(TextractClient);
    s3ClientMock = mockClient(S3Client);
    service = new TextractService(new TextractClient({}), new S3Client({}));

    vi.spyOn(logger, 'debug').mockImplementation(() => {});
    vi.spyOn(logger, 'info').mockImplementation(() => {});
    vi.spyOn(logger, 'error').mockImplementation(() => {});
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    textractClientMock.reset();
    s3ClientMock.reset();
    vi.clearAllMocks();
  });

  it('should throw when input is invalid', async () => {
    await expect(service.extractText({})).rejects.toThrow(
      'Either filePath or both s3Bucket and s3Key must be provided',
    );
  });

  it('should skip Textract when the deadline has already passed', async () => {
    await expect(
      service.extractText({
        deadlineMs: Date.now() - 1,
        s3Bucket: 'bucket',
        s3Key: 'file.pdf',
      }),
    ).rejects.toThrow('Textract extraction deadline exceeded');

    expect(textractClientMock.calls()).toHaveLength(0);
  });

  it('should construct with default clients when none are provided', async () => {
    const defaultService = new TextractService();
    const blocks: Block[] = [
      {
        BlockType: BlockType.LINE,
        Text: 'Default client',
      },
    ];

    textractClientMock
      .on(DetectDocumentTextCommand)
      .resolves({ Blocks: blocks });

    const result = await defaultService.extractText({ filePath: 'file.pdf' });

    expect(result.rawText).toBe('Default client');
  });

  it('should extract text from local file', async () => {
    const blocks: Block[] = [
      {
        BlockType: BlockType.LINE,
        Confidence: 99.5,
        Id: '1',
        Text: 'Hello',
      },
      {
        BlockType: BlockType.LINE,
        Confidence: 95.2,
        Id: '2',
        Text: 'World',
      },
    ];

    textractClientMock
      .on(DetectDocumentTextCommand)
      .resolves({ Blocks: blocks });

    const result = await service.extractText({
      filePath: 'file.pdf',
    });

    const expected: TextExtractionResult = {
      blocks: [
        { blockType: 'LINE', confidence: 99.5, id: '1', text: 'Hello' },
        { blockType: 'LINE', confidence: 95.2, id: '2', text: 'World' },
      ],
      rawText: 'Hello\nWorld' as TextExtractionResult['rawText'],
    };

    expect(result).toEqual(expected);
    expect(logger.debug).toHaveBeenCalled();
  });

  it('uses the supplied local bytes as the Textract document', async () => {
    const bytes = Buffer.from('snapshot');

    textractClientMock
      .on(DetectDocumentTextCommand, {
        Document: { Bytes: bytes },
      })
      .resolves({ Blocks: [{ BlockType: BlockType.LINE, Text: 'Snapshot' }] });

    const result = await service.extractText({ filePath: 'file.pdf' }, bytes);

    expect(result.rawText).toBe('Snapshot');
  });

  it('should extract text from S3 object', async () => {
    const blocks: Block[] = [
      {
        BlockType: BlockType.LINE,
        Id: '1',
        Text: 'From S3',
      },
    ];

    textractClientMock
      .on(DetectDocumentTextCommand)
      .resolves({ Blocks: blocks });

    const result = await service.extractText({
      s3Bucket: 'bucket',
      s3Key: 'key',
    });

    expect(result.rawText).toBe('From S3');
    expect(result.blocks).toHaveLength(1);
    expect(logger.debug).toHaveBeenCalled();
  });

  it('should normalize S3 blocks without ids', async () => {
    const blocks: Block[] = [
      {
        BlockType: BlockType.LINE,
        Id: '1',
        Text: 'First',
      },
      {
        BlockType: BlockType.LINE,
        Text: 'Second',
      } as Block,
    ];

    textractClientMock
      .on(DetectDocumentTextCommand)
      .resolves({ Blocks: blocks });

    const result = await service.extractText({
      s3Bucket: 'bucket',
      s3Key: 'key',
    });

    expect(result.blocks).toEqual([
      { blockType: 'LINE', id: '1', text: 'First' },
      { blockType: 'LINE', id: '', text: 'Second' },
    ]);
  });

  it('should throw when Textract returns no blocks', async () => {
    textractClientMock.on(DetectDocumentTextCommand).resolves({});

    await expect(
      service.extractText({ filePath: 'file.pdf' }),
    ).rejects.toBeInstanceOf(UnreadableDocumentError);
  });

  it('should throw when Textract returns no blocks for S3 object', async () => {
    textractClientMock.on(DetectDocumentTextCommand).resolves({});

    await expect(
      service.extractText({ s3Bucket: 'bucket', s3Key: 'key' }),
    ).rejects.toBeInstanceOf(UnreadableDocumentError);
  });

  it('should log and rethrow when Textract call fails for local file', async () => {
    const error = new Error('Textract error');

    textractClientMock.on(DetectDocumentTextCommand).rejects(error);

    await expect(service.extractText({ filePath: 'file.pdf' })).rejects.toThrow(
      error,
    );

    expect(logger.error).toHaveBeenCalled();
  });

  it('should log and rethrow when Textract call fails for S3 object', async () => {
    const error = new Error('Textract error');

    textractClientMock.on(DetectDocumentTextCommand).rejects(error);

    await expect(
      service.extractText({ s3Bucket: 'bucket', s3Key: 'key' }),
    ).rejects.toThrow(error);

    expect(logger.error).toHaveBeenCalled();
  });

  it('should preserve BoundingBox geometry when complete', async () => {
    const blocks: Block[] = [
      {
        BlockType: BlockType.LINE,
        Geometry: {
          BoundingBox: {
            Height: 0.02,
            Left: 0.05,
            Top: 0.1,
            Width: 0.4,
          },
        },
        Id: '1',
        Text: 'With geometry',
      },
    ];

    textractClientMock
      .on(DetectDocumentTextCommand)
      .resolves({ Blocks: blocks });

    const result = await service.extractText({ filePath: 'file.pdf' });

    expect(result.blocks[0]!.boundingBox).toEqual({
      height: 0.02,
      left: 0.05,
      top: 0.1,
      width: 0.4,
    });
  });

  it('should omit boundingBox when BoundingBox is partial', async () => {
    const blocks: Block[] = [
      {
        BlockType: BlockType.LINE,
        Geometry: {
          BoundingBox: {
            Left: 0.05,
            Top: 0.1,
          },
        },
        Id: '1',
        Text: 'Partial geometry',
      },
    ];

    textractClientMock
      .on(DetectDocumentTextCommand)
      .resolves({ Blocks: blocks });

    const result = await service.extractText({ filePath: 'file.pdf' });

    expect(result.blocks[0]!.boundingBox).toBeUndefined();
  });

  it('should omit boundingBox when Geometry is missing', async () => {
    const blocks: Block[] = [
      {
        BlockType: BlockType.LINE,
        Id: '1',
        Text: 'No geometry',
      },
    ];

    textractClientMock
      .on(DetectDocumentTextCommand)
      .resolves({ Blocks: blocks });

    const result = await service.extractText({ filePath: 'file.pdf' });

    expect(result.blocks[0]!.boundingBox).toBeUndefined();
  });

  it('should handle blocks without text or blockType', async () => {
    const blocks: Block[] = [
      {
        BlockType: BlockType.LINE,
        Text: 'Has text',
      },
      {
        BlockType: BlockType.LINE,
      } as Block,
      {
        Text: 'No type',
      } as Block,
    ];

    textractClientMock
      .on(DetectDocumentTextCommand)
      .resolves({ Blocks: blocks });

    const result = await service.extractText({
      filePath: 'another-file.pdf',
    });

    expect(result.blocks).toEqual([
      { blockType: 'LINE', id: '', text: 'Has text' },
      { blockType: 'LINE', id: '' },
      { id: '', text: 'No type' },
    ]);
  });

  it('should throw when no LINE blocks are returned', async () => {
    const blocks: Block[] = [
      {
        BlockType: BlockType.WORD,
        Id: '1',
        Text: 'Word-only block',
      },
    ];

    textractClientMock
      .on(DetectDocumentTextCommand)
      .resolves({ Blocks: blocks });

    await expect(
      service.extractText({
        filePath: 'no-line-blocks.pdf',
      }),
    ).rejects.toBeInstanceOf(UnreadableDocumentError);
  });

  describe('page-splitting fallback on UnsupportedDocumentException', () => {
    const unsupportedError = new Error('Unsupported document');

    beforeEach(() => {
      unsupportedError.name = 'UnsupportedDocumentException';
      mockSplitPdfPages.mockResolvedValue([
        Buffer.from('page-1'),
        Buffer.from('page-2'),
      ]);
    });

    const page1Blocks: Block[] = [
      { BlockType: BlockType.LINE, Id: '1', Text: 'Page 1 line' },
    ];
    const page2Blocks: Block[] = [
      { BlockType: BlockType.LINE, Id: '2', Text: 'Page 2 line' },
    ];

    const unreadablePage = Object.assign(new Error('Unreadable page'), {
      name: 'BadDocumentException',
    });
    const throttledPage = Object.assign(new Error('OCR request throttled'), {
      name: 'ThrottlingException',
    });

    describe.each([
      { hasDeadline: false, scenario: 'without a deadline' },
      { hasDeadline: true, scenario: 'with a deadline' },
    ])('$scenario', ({ hasDeadline }) => {
      it.each([
        {
          errors: [unreadablePage, throttledPage],
          expected: throttledPage,
          scenario: 'OCR throttles after an unreadable page',
        },
        {
          errors: [throttledPage, unreadablePage],
          expected: throttledPage,
          scenario: 'OCR throttles before an unreadable page',
        },
        {
          errors: [unreadablePage, unreadablePage],
          expected: unreadablePage,
          scenario: 'both pages are unreadable',
        },
      ])(
        'should reject with the correct error when $scenario',
        async ({ errors, expected }) => {
          const failures = [unsupportedError, ...errors];

          textractClientMock.on(DetectDocumentTextCommand).callsFake(() => {
            throw (
              failures.shift() ?? new Error('Unexpected mocked OCR request')
            );
          });

          await expect(
            service.extractText({
              ...(hasDeadline && { deadlineMs: Date.now() + 60_000 }),
              filePath: 'multi-page.pdf',
            }),
          ).rejects.toBe(expected);
        },
      );
    });

    it('should abort pending page requests at the extraction deadline', async () => {
      vi.useFakeTimers();

      try {
        textractClientMock
          .on(DetectDocumentTextCommand)
          .rejectsOnce(unsupportedError)
          .rejectsOnce(unreadablePage)
          .callsFake(
            () =>
              new Promise((resolve) => {
                setTimeout(() => resolve({ Blocks: page2Blocks }), 1000);
              }),
          );

        const input = {
          deadlineMs: Date.now() + 100,
          filePath: 'multi-page.pdf',
        };
        const extraction = Promise.allSettled([service.extractText(input)]);

        await vi.advanceTimersByTimeAsync(100);

        // Observe settlement before advancing far enough for the slow mock to resolve.
        expect(
          await Promise.race([extraction, Promise.resolve('pending')]),
        ).toEqual([
          {
            reason: expect.any(TextractDeadlineError),
            status: 'rejected',
          },
        ]);

        const requests = textractClientMock.commandCalls(
          DetectDocumentTextCommand,
        );

        expect(requests).toHaveLength(3);

        for (const request of requests) {
          expect(request.args.at(1)).toEqual({
            abortSignal: expect.objectContaining({ aborted: true }),
          });
        }

        // Let the mock finish to verify a late result cannot replace the rejection.
        await vi.advanceTimersByTimeAsync(900);
        await extraction;
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([false, true])(
      'should enforce the deadline when splitting runs past it (unreadable=%s)',
      async (unreadable) => {
        vi.useFakeTimers();

        try {
          const deadlineMs = Date.now() + 100;

          textractClientMock
            .on(DetectDocumentTextCommand)
            .rejects(unsupportedError);
          mockSplitPdfPages.mockImplementationOnce(() => {
            vi.setSystemTime(deadlineMs + 1);

            return unreadable
              ? Promise.reject(unreadablePage)
              : Promise.resolve([Buffer.from('page')]);
          });

          await expect(
            service.extractText({ deadlineMs, filePath: 'multi-page.pdf' }),
          ).rejects.toThrow('Textract extraction deadline exceeded');
          expect(textractClientMock.calls()).toHaveLength(1);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it('should fallback to page splitting for local file input', async () => {
      let callCount = 0;

      textractClientMock.on(DetectDocumentTextCommand).callsFake(() => {
        callCount++;

        if (callCount === 1) {
          throw unsupportedError;
        }

        return { Blocks: callCount === 2 ? page1Blocks : page2Blocks };
      });

      const result = await service.extractText({
        filePath: 'multi-page.pdf',
      });

      expect(result.rawText).toBe('Page 1 line\nPage 2 line');
      expect(result.blocks).toHaveLength(2);
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('falling back to page splitting'),
      );
    });

    it('should fallback to page splitting for S3 input', async () => {
      let callCount = 0;

      textractClientMock.on(DetectDocumentTextCommand).callsFake(() => {
        callCount++;

        if (callCount === 1) {
          throw unsupportedError;
        }

        return { Blocks: callCount === 2 ? page1Blocks : page2Blocks };
      });

      const stream = sdkStreamMixin(
        Readable.from([Buffer.from('mock-pdf-bytes')]),
      );

      s3ClientMock.on(GetObjectCommand).resolves({ Body: stream });

      const result = await service.extractText({
        s3Bucket: 'bucket',
        s3Key: 'multi-page.pdf',
      });

      expect(result.rawText).toBe('Page 1 line\nPage 2 line');
      expect(result.blocks).toHaveLength(2);
      expect(s3ClientMock.commandCalls(GetObjectCommand)).toHaveLength(1);
    });

    it('should handle pages with no blocks', async () => {
      let callCount = 0;

      textractClientMock.on(DetectDocumentTextCommand).callsFake(() => {
        callCount++;

        if (callCount === 1) {
          throw unsupportedError;
        }

        return callCount === 2 ? { Blocks: page1Blocks } : {};
      });

      const result = await service.extractText({
        filePath: 'multi-page.pdf',
      });

      expect(result.rawText).toBe('Page 1 line');
      expect(result.blocks).toHaveLength(1);
    });

    it('should throw when S3 download returns empty body', async () => {
      textractClientMock
        .on(DetectDocumentTextCommand)
        .rejects(unsupportedError);
      s3ClientMock.on(GetObjectCommand).resolves({});

      await expect(
        service.extractText({ s3Bucket: 'bucket', s3Key: 'file.pdf' }),
      ).rejects.toThrow('Empty response body from S3');
    });

    it('should not fallback for other errors on local file', async () => {
      const otherError = new Error('Network error');

      textractClientMock.on(DetectDocumentTextCommand).rejects(otherError);

      await expect(
        service.extractText({ filePath: 'file.pdf' }),
      ).rejects.toThrow('Network error');

      expect(logger.error).toHaveBeenCalled();
    });

    it('should not fallback for other errors on S3', async () => {
      const otherError = new Error('Access denied');

      textractClientMock.on(DetectDocumentTextCommand).rejects(otherError);

      await expect(
        service.extractText({ s3Bucket: 'bucket', s3Key: 'key' }),
      ).rejects.toThrow('Access denied');

      expect(logger.error).toHaveBeenCalled();
    });
  });
});
