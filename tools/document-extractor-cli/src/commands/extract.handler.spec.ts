import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import { formatAsJson } from '@carrot-fndn/shared/cli';
import {
  clearRegistry,
  createDocumentExtractor,
  registerParser,
} from '@carrot-fndn/shared/document-extractor';
import {
  type MtrExtractedData,
  MtrSinfatParser,
} from '@carrot-fndn/shared/document-extractor-transport-manifest';
import { logger } from '@carrot-fndn/shared/helpers';
import {
  computeFileHash,
  computeLocalFileCacheKey,
  computeStringHash,
  loadCachedResult,
  pdfPageRenderer,
  pdfTextLayerExtractor,
  saveCachedResult,
  stubPdfWithLines,
  stubTextExtractionResult,
  textExtractor,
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
    pdfPageRenderer: vi.fn(),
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

describe('extract command', () => {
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

  it.each([
    { cache: true, cached: false, scenario: 'cold cache' },
    { cache: true, cached: true, scenario: 'warm cache' },
    { cache: false, cached: false, scenario: 'cache disabled' },
  ])(
    'matches manifest Lambda extraction with $scenario',
    async ({ cache, cached }) => {
      registerParser('transportManifest', 'mtr-sinfat', MtrSinfatParser);
      const lines = [
        'Manifesto de Transporte de Residuos',
        'Fundacao Estadual de Protecao Ambiental',
        'MTR nº 0000000001',
      ];
      const ocr = stubTextExtractionResult(lines.join('\n'));
      const pdf = await stubPdfWithLines(
        [...lines, 'Data de Emissao: 15/03/2024'].map((text) => ({ text })),
      );

      await writeFile(filePath, pdf);

      if (cached) {
        const key = await computeLocalFileCacheKey(pdf);

        await saveCachedResult(fixture.cacheDirectory, key, ocr);
      } else {
        const replacement = await stubPdfWithLines(
          [...lines, 'Data de Emissao: 16/03/2024'].map((text) => ({ text })),
        );

        fixture.extractText.mockImplementationOnce(async () => {
          await writeFile(filePath, replacement);

          return ocr;
        });
      }

      fixture.extractS3Text.mockResolvedValueOnce(ocr);

      const expected = await createDocumentExtractor(
        textExtractor,
        pdfTextLayerExtractor,
      ).extract<MtrExtractedData>(
        { filePath },
        { documentType: 'transportManifest', layouts: ['mtr-sinfat'] },
      );

      expect(expected.data.issueDate?.parsed).toBe('15/03/2024');
      expect(expected.data.lowConfidenceFields).not.toContain('issueDate');

      const extractOptions = {
        ...options,
        cache,
        documentType: 'transportManifest',
        layout: 'mtr-sinfat',
      } as const;
      const expectedOutput = formatAsJson(expected);

      await handleExtract([filePath], extractOptions);

      expect(logger.info).toHaveBeenCalledWith(expectedOutput);
      expect(process.exitCode).toBe(expected.reviewRequired ? 2 : undefined);
      expect(fixture.extractText).toHaveBeenCalledTimes(cached ? 0 : 1);
    },
  );

  const s3Text = { blocks: [], rawText: 'remote snapshot' };
  const s3Hash = computeStringHash('s3://example-bucket/source.pdf');

  it('should only use cached OCR when an S3 manifest has no local PDF snapshot', async () => {
    registerParser('transportManifest', 'mtr-sinfat', MtrSinfatParser);
    const ocr = stubTextExtractionResult(
      [
        'Manifesto de Transporte de Residuos',
        'Fundacao Estadual de Protecao Ambiental',
        'MTR nº 0000000001',
        'Gerador',
        'Razao Social: Gerador Sintetico',
        'CPF/CNPJ:',
      ].join('\n'),
    );
    const parsed = new MtrSinfatParser().parse(ocr);

    expect(parsed.data.generator?.taxId).toMatchObject({
      confidence: 'low',
      parsed: '',
    });
    expect(parsed.reviewReasons.map(({ code }) => code)).not.toContain(
      'LOW_LAYOUT_MATCH_SCORE',
    );
    await saveCachedResult(fixture.cacheDirectory, s3Hash, ocr);

    await handleExtract(['s3://example-bucket/source.pdf'], {
      ...options,
      cache: true,
      documentType: 'transportManifest',
      layout: 'mtr-sinfat',
    });

    expect(fixture.extractS3Text).not.toHaveBeenCalled();
    expect(pdfPageRenderer).not.toHaveBeenCalled();
  });

  it.each([
    { cache: true, reads: 1, writes: [{ hash: s3Hash, result: s3Text }] },
    { cache: false, reads: 0, writes: [] },
  ])(
    'keeps the configured S3 extractor when the CLI cache is $cache',
    async ({ cache, reads, writes }) => {
      registerParser('transportManifest', 'mtr-sinfat', MtrSinfatParser);
      const readTextLayer = vi
        .spyOn(pdfTextLayerExtractor, 'extractText')
        .mockRejectedValue(new Error('unexpected S3 PDF read'));

      fixture.extractS3Text.mockResolvedValueOnce(s3Text);

      await handleExtract(['s3://example-bucket/source.pdf'], {
        ...options,
        cache,
        documentType: 'transportManifest',
        layout: 'mtr-sinfat',
      });

      expect(process.exitCode).toBe(2);
      expect(fixture.extractS3Text).toHaveBeenCalledWith({
        s3Bucket: 'example-bucket',
        s3Key: 'source.pdf',
      });
      expect(fixture.extractText).not.toHaveBeenCalled();
      expect(readTextLayer).not.toHaveBeenCalled();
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
    expect(fixture.extractText).toHaveBeenCalledWith(
      { filePath },
      Buffer.from('fresh'),
    );
    expect(loadCachedResult).not.toHaveBeenCalled();
    expect(saveCachedResult).not.toHaveBeenCalled();
  });
});
