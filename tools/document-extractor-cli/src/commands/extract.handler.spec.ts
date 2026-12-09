import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  clearRegistry,
  registerParser,
} from '@carrot-fndn/shared/document-extractor';
import { logger } from '@carrot-fndn/shared/helpers';
import {
  computeFileHash,
  computeLocalFileCacheKey,
  computeStringHash,
  loadCachedResult,
  saveCachedResult,
} from '@carrot-fndn/shared/text-extractor';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { extractCommand } from './extract.command';
import { handleExtract } from './extract.handler';

const fixture = vi.hoisted(() => ({
  cacheDirectory: '',
  extractS3Text: vi.fn(),
  extractText: vi.fn(),
}));

vi.mock('@carrot-fndn/shared/text-extractor', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@carrot-fndn/shared/text-extractor')>();

  return {
    ...actual,
    loadCachedResult: vi.fn((_directory: string, hash: string) =>
      actual.loadCachedResult(fixture.cacheDirectory, hash),
    ),
    saveCachedResult: vi.fn(
      (_directory: string, hash: string, result: TextExtractionResult) =>
        actual.saveCachedResult(fixture.cacheDirectory, hash, result),
    ),
    textExtractor: { extractText: fixture.extractS3Text },
    uncachedTextExtractor: { extractText: fixture.extractText },
  };
});

class SyntheticParser {
  readonly documentType = 'scaleTicket' as const;
  readonly layoutId = 'synthetic';

  getMatchScore() {
    return 1;
  }

  parse(result: TextExtractionResult) {
    return {
      data: {
        documentType: this.documentType,
        extractionConfidence: 'high' as const,
        lowConfidenceFields: [],
        rawText: result.rawText,
      },
      reviewReasons: [],
      reviewRequired: false,
    };
  }
}

const options = {
  concurrency: 1,
  documentType: 'scaleTicket',
  json: true,
  layout: 'synthetic',
} as const;

describe('local file OCR caching', () => {
  let directory: string;
  let filePath: string;
  const originalExitCode = process.exitCode;

  beforeEach(async () => {
    vi.clearAllMocks();
    clearRegistry();
    registerParser('scaleTicket', 'synthetic', SyntheticParser);
    directory = await mkdtemp(path.join(os.tmpdir(), 'extract-cli-cache-'));
    filePath = path.join(directory, 'source.pdf');
    fixture.cacheDirectory = path.join(directory, 'cache');
    process.exitCode = undefined;
    vi.spyOn(logger, 'info').mockImplementation(() => {});
  });

  afterEach(async () => {
    process.exitCode = originalExitCode;
    vi.restoreAllMocks();
    clearRegistry();
    await rm(directory, { force: true, recursive: true });
  });

  it('caches OCR for the bytes read before the file is replaced', async () => {
    await writeFile(filePath, 'original');
    fixture.extractText.mockImplementationOnce(
      async (_input, snapshot?: Uint8Array) => {
        expect(logger.info).toHaveBeenCalledWith(
          'Extracting: scaleTicket, layouts: synthetic',
        );
        await writeFile(filePath, 'replacement');

        return {
          blocks: [],
          rawText: snapshot
            ? Buffer.from(snapshot).toString()
            : await readFile(filePath, 'utf8'),
        };
      },
    );

    await handleExtract([filePath], options);
    expect(process.exitCode).toBeUndefined();
    expect(saveCachedResult).toHaveBeenCalledWith(
      expect.any(String),
      `local-${await computeFileHash(Buffer.from('original'))}`,
      { blocks: [], rawText: 'original' },
    );

    await writeFile(filePath, 'original');
    await handleExtract([filePath], options);
    expect(process.exitCode).toBeUndefined();
    expect(fixture.extractText).toHaveBeenCalledOnce();
  });

  const s3Text = { blocks: [], rawText: 'remote snapshot' };
  const s3Hash = computeStringHash('s3://example-bucket/source.pdf');

  it.each([
    { cache: true, reads: 1, writes: [{ hash: s3Hash, result: s3Text }] },
    { cache: false, reads: 0, writes: [] },
  ])(
    'keeps the configured S3 extractor when the CLI cache is $cache',
    async ({ cache, reads, writes }) => {
      fixture.extractS3Text.mockResolvedValueOnce(s3Text);

      await handleExtract(['s3://example-bucket/source.pdf'], {
        ...options,
        cache,
      });

      expect(process.exitCode).toBeUndefined();
      expect(fixture.extractS3Text).toHaveBeenCalledWith({
        s3Bucket: 'example-bucket',
        s3Key: 'source.pdf',
      });
      expect(fixture.extractText).not.toHaveBeenCalled();
      expect(loadCachedResult).toHaveBeenCalledTimes(reads);
      expect(
        vi.mocked(saveCachedResult).mock.calls.map(([, hash, result]) => ({
          hash,
          result,
        })),
      ).toEqual(writes);
    },
  );

  it('bypasses disk cache through the --no-cache command option', async () => {
    await writeFile(filePath, 'fresh');
    const cacheKey = await computeLocalFileCacheKey(filePath);
    await saveCachedResult(fixture.cacheDirectory, cacheKey, {
      blocks: [],
      rawText: 'stale',
    });
    vi.clearAllMocks();
    fixture.extractText.mockResolvedValueOnce({ blocks: [], rawText: 'fresh' });

    await extractCommand.parseAsync(
      [
        '--no-cache',
        '--document-type',
        'scaleTicket',
        '--layout',
        'synthetic',
        '--json',
        filePath,
      ],
      { from: 'user' },
    );

    expect(process.exitCode).toBeUndefined();
    expect(fixture.extractText).toHaveBeenCalledWith({ filePath });
    expect(loadCachedResult).not.toHaveBeenCalled();
    expect(saveCachedResult).not.toHaveBeenCalled();
  });
});
