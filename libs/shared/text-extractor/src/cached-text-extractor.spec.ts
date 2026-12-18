import { logger } from '@carrot-fndn/shared/helpers';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type {
  TextExtractionInput,
  TextExtractionResult,
  TextExtractor,
} from './text-extractor.types';

import { CachedTextExtractor } from './cached-text-extractor';
import { TextractDeadlineError } from './text-extraction.errors';
import { loadCachedResult, saveCachedResult } from './textract-cache';

vi.mock('./textract-cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./textract-cache')>();

  return {
    computeLocalFileCacheKey: actual.computeLocalFileCacheKey,
    computeStringHash: actual.computeStringHash,
    loadCachedResult: vi.fn(),
    saveCachedResult: vi.fn(),
  };
});

const mockLoadCachedResult = vi.mocked(loadCachedResult);
const mockSaveCachedResult = vi.mocked(saveCachedResult);

const stubResult: TextExtractionResult = {
  blocks: [{ blockType: 'LINE', id: 'b1', text: 'hello' }],
  rawText: 'hello' as TextExtractionResult['rawText'],
};

describe('CachedTextExtractor', () => {
  // eslint-disable-next-line sonarjs/publicly-writable-directories
  const cacheDirectory = '/tmp/test-cache';
  let delegate: vi.Mocked<TextExtractor>;
  let extractor: CachedTextExtractor;

  beforeEach(() => {
    delegate = {
      extractText: vi.fn().mockResolvedValue(stubResult),
    };
    extractor = new CachedTextExtractor(delegate, cacheDirectory);

    vi.spyOn(logger, 'info').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should bypass the source cache for supplied bytes', async () => {
    const input = { filePath: 'rendered-mtr.png' };
    const image = new Uint8Array([1]);

    await expect(extractor.extractText(input, image)).resolves.toBe(stubResult);
    expect(delegate.extractText).toHaveBeenCalledWith(input, image);
    expect(mockLoadCachedResult).not.toHaveBeenCalled();
    expect(mockSaveCachedResult).not.toHaveBeenCalled();
  });

  describe('cache miss', () => {
    beforeEach(() => {
      mockLoadCachedResult.mockResolvedValue(undefined);
    });

    it('should delegate to wrapped extractor and save result to disk', async () => {
      const input: TextExtractionInput = {
        s3Bucket: 'my-bucket',
        s3Key: 'my-key',
      };

      const result = await extractor.extractText(input);

      expect(result).toStrictEqual(stubResult);
      expect(delegate.extractText).toHaveBeenCalledWith(input);
      expect(mockSaveCachedResult).toHaveBeenCalledWith(
        cacheDirectory,
        expect.any(String),
        stubResult,
      );
    });

    it('should forward the deadline and leave the cache empty if Textract aborts', async () => {
      const input = {
        deadlineMs: Date.now() + 100,
        s3Bucket: 'my-bucket',
        s3Key: 'my-key',
      };
      const error = new TextractDeadlineError();

      delegate.extractText.mockRejectedValueOnce(error);

      await expect(extractor.extractText(input)).rejects.toBe(error);
      expect(delegate.extractText).toHaveBeenCalledWith(input);
      expect(mockSaveCachedResult).not.toHaveBeenCalled();
    });
  });

  describe('cache hit', () => {
    beforeEach(() => {
      mockLoadCachedResult.mockResolvedValue(stubResult);
    });

    it('should return cached result without calling delegate', async () => {
      const input: TextExtractionInput = {
        s3Bucket: 'my-bucket',
        s3Key: 'my-key',
      };

      const result = await extractor.extractText(input);

      expect(result).toStrictEqual(stubResult);
      expect(delegate.extractText).not.toHaveBeenCalled();
      expect(mockSaveCachedResult).not.toHaveBeenCalled();
    });

    it('should use a cached result when a deadline is supplied', async () => {
      await expect(
        extractor.extractText({
          deadlineMs: Date.now() + 100,
          s3Bucket: 'my-bucket',
          s3Key: 'my-key',
        }),
      ).resolves.toStrictEqual(stubResult);
      expect(delegate.extractText).not.toHaveBeenCalled();
    });
  });

  describe('S3 cache key format', () => {
    beforeEach(() => {
      mockLoadCachedResult.mockResolvedValue(undefined);
    });

    it('should compute cache key from s3://bucket/key format', async () => {
      const input: TextExtractionInput = {
        s3Bucket: 'my-bucket',
        s3Key: 'path/to/file.pdf',
      };

      await extractor.extractText(input);

      const callArguments = mockLoadCachedResult.mock.calls[0];

      expect(callArguments).toBeDefined();
      expect(callArguments![0]).toBe(cacheDirectory);
      expect(callArguments![1]).toMatch(/^[a-f0-9]{64}$/); // SHA-256 hex string
    });
  });

  it('reuses unchanged bytes and refreshes changed bytes at the same path', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'textract-local-'));
    const filePath = path.join(directory, 'source.pdf');
    const cachePath = path.join(directory, 'cache');
    const actual =
      await vi.importActual<typeof import('./textract-cache')>(
        './textract-cache',
      );
    mockLoadCachedResult.mockImplementation(actual.loadCachedResult);
    mockSaveCachedResult.mockImplementation(actual.saveCachedResult);
    delegate.extractText.mockImplementation((_input, bytes) =>
      Promise.resolve({ blocks: [], rawText: Buffer.from(bytes!).toString() }),
    );
    extractor = new CachedTextExtractor(delegate, cachePath);

    try {
      await writeFile(filePath, 'first');
      await expect(extractor.extractText({ filePath })).resolves.toMatchObject({
        rawText: 'first',
      });
      expect(mockSaveCachedResult).toHaveBeenCalledWith(
        cachePath,
        `local-${await actual.computeFileHash(filePath)}`,
        { blocks: [], rawText: 'first' },
      );
      await writeFile(filePath, 'first');
      await expect(extractor.extractText({ filePath })).resolves.toMatchObject({
        rawText: 'first',
      });
      expect(delegate.extractText).toHaveBeenCalledTimes(1);

      await writeFile(filePath, 'second');
      await expect(extractor.extractText({ filePath })).resolves.toMatchObject({
        rawText: 'second',
      });
      expect(delegate.extractText).toHaveBeenCalledTimes(2);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('extracts the hashed snapshot when the source path is replaced during extraction', async () => {
    const directory = await mkdtemp(
      path.join(os.tmpdir(), 'textract-snapshot-'),
    );
    const filePath = path.join(directory, 'source.pdf');
    const cachePath = path.join(directory, 'cache');
    const actual =
      await vi.importActual<typeof import('./textract-cache')>(
        './textract-cache',
      );
    mockLoadCachedResult.mockImplementation(actual.loadCachedResult);
    mockSaveCachedResult.mockImplementation(actual.saveCachedResult);
    delegate.extractText.mockImplementationOnce(async (_input, bytes) => {
      await writeFile(filePath, 'replacement');

      return { blocks: [], rawText: Buffer.from(bytes!).toString() };
    });
    extractor = new CachedTextExtractor(delegate, cachePath);

    try {
      await writeFile(filePath, 'original');
      await expect(
        extractor.extractText({
          filePath,
          s3Bucket: 'elsewhere',
          s3Key: 'example.pdf',
        }),
      ).resolves.toMatchObject({ rawText: 'original' });
      await writeFile(filePath, 'original');
      await expect(extractor.extractText({ filePath })).resolves.toMatchObject({
        rawText: 'original',
      });
      expect(delegate.extractText).toHaveBeenCalledTimes(1);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('lets the delegate handle an unreadable local path', async () => {
    const input = {
      filePath: path.join(os.tmpdir(), 'nonexistent', 'source.pdf'),
    };

    await expect(extractor.extractText(input)).resolves.toStrictEqual(
      stubResult,
    );
    expect(delegate.extractText).toHaveBeenCalledWith(input);
    expect(mockLoadCachedResult).not.toHaveBeenCalled();
    expect(mockSaveCachedResult).not.toHaveBeenCalled();
  });

  describe('no cacheable input', () => {
    it('should delegate without caching when no s3 or filePath provided', async () => {
      const input: TextExtractionInput = {};

      const result = await extractor.extractText(input);

      expect(result).toStrictEqual(stubResult);
      expect(delegate.extractText).toHaveBeenCalledWith(input);
      expect(mockLoadCachedResult).not.toHaveBeenCalled();
      expect(mockSaveCachedResult).not.toHaveBeenCalled();
    });
  });
});
