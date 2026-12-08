import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  clearRegistry,
  registerParser,
} from '@carrot-fndn/shared/document-extractor';
import { logger } from '@carrot-fndn/shared/helpers';
import {
  computeFileHash,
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
      await computeFileHash(Buffer.from('original')),
      { blocks: [], rawText: 'original' },
    );

    await writeFile(filePath, 'original');
    await handleExtract([filePath], options);
    expect(process.exitCode).toBeUndefined();
    expect(fixture.extractText).toHaveBeenCalledOnce();
  });

  it('bypasses disk cache through the --no-cache command option', async () => {
    await writeFile(filePath, 'fresh');
    const hash = await computeFileHash(filePath);
    await saveCachedResult(fixture.cacheDirectory, hash, {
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
