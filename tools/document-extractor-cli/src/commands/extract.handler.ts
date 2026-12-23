import {
  bold,
  formatAsJson,
  green,
  processBatch,
  red,
  yellow,
} from '@carrot-fndn/shared/cli';
import {
  type BaseExtractedData,
  type BoldDocumentType,
  createDocumentExtractor,
  type ExtractionOutput,
  getDefaultLayouts,
  getRegisteredLayouts,
} from '@carrot-fndn/shared/document-extractor';
import { logger } from '@carrot-fndn/shared/helpers';
import {
  computeLocalFileCacheKey,
  computeStringHash,
  loadCachedResult,
  pdfPageRenderer,
  pdfTextLayerExtractor,
  saveCachedResult,
  textExtractor,
  uncachedTextExtractor,
} from '@carrot-fndn/shared/text-extractor';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { formatAsHuman } from '../formatters/human.formatter';
import { resolveFilePaths } from '../utils/file-resolver';
import { parseS3Uri } from '../utils/s3-uri.parser';
import { promptForDocumentType, promptForFilePath } from './extract.prompts';

const LOGS_DIR = path.resolve(__dirname, '../../logs');
const CACHE_DIR = path.resolve(__dirname, '../../data/cache');

const createCliDocumentExtractor = (localFileBytes: Uint8Array | undefined) =>
  createDocumentExtractor(
    textExtractor,
    // Only local inputs have a byte snapshot to bind OCR and text-layer reads.
    localFileBytes && {
      extractText: (input) =>
        pdfTextLayerExtractor.extractText(input, localFileBytes),
    },
    localFileBytes && ((input) => pdfPageRenderer(input, localFileBytes)),
  );

interface ExtractOptions {
  cache?: boolean | undefined;
  concurrency: number;
  debug?: boolean | undefined;
  documentType?: BoldDocumentType | undefined;
  json?: boolean | undefined;
  layout?: string | undefined;
  outputFailures?: string | undefined;
}

interface FileFailure {
  error: string;
  filePath: string;
}

interface FileSuccess {
  filePath: string;
  result: ExtractionOutput<BaseExtractedData>;
}

const resolveDocumentType = async (
  option: BoldDocumentType | undefined,
  isInteractive: boolean,
): Promise<BoldDocumentType | undefined> => {
  if (option) {
    return option;
  }

  if (!isInteractive) {
    return undefined;
  }

  return promptForDocumentType();
};

const resolveLayouts = (
  option: string | undefined,
  documentType: BoldDocumentType,
): string[] => {
  if (option) {
    return [option];
  }

  const registered = getRegisteredLayouts()
    .filter((layout) => layout.documentType === documentType)
    .map((layout) => layout.layoutId);

  if (registered.length > 0) {
    return registered;
  }

  return getDefaultLayouts(documentType);
};

const resolveInputFilePaths = async (
  filePaths: string[],
): Promise<string[]> => {
  if (filePaths.length > 0) {
    const allResolved: string[] = [];

    for (const pattern of filePaths) {
      const resolved = await resolveFilePaths(pattern);

      allResolved.push(...resolved);
    }

    return allResolved;
  }

  const inputPath = await promptForFilePath();

  return resolveFilePaths(inputPath);
};

const groupByTypeAndLayout = (items: FileSuccess[]): Map<string, number> => {
  const counts = new Map<string, number>();

  for (const item of items) {
    const type = item.result.data.documentType;
    const layout = item.result.layoutId ?? 'unknown';
    const key = `${type} / ${layout}`;

    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return counts;
};

const groupReviewReasons = (items: FileSuccess[]): Map<string, number> => {
  const counts = new Map<string, number>();

  for (const item of items) {
    for (const reason of item.result.reviewReasons) {
      counts.set(reason.description, (counts.get(reason.description) ?? 0) + 1);
    }
  }

  return counts;
};

const writeFailuresJson = async (
  failures: FileFailure[],
  outputPath: string | undefined,
): Promise<void> => {
  const timestamp = new Date().toISOString().replaceAll(':', '-');

  await mkdir(LOGS_DIR, { recursive: true });

  const failurePath =
    outputPath ?? path.join(LOGS_DIR, `extraction-failures-${timestamp}.json`);

  const data = failures.map((f) => ({
    error: f.error,
    filePath: f.filePath,
  }));

  await writeFile(failurePath, JSON.stringify(data, null, 2), 'utf8');

  logger.info(`Failures JSON written to: ${failurePath}`);
};

const writeReviewRequiredJson = async (items: FileSuccess[]): Promise<void> => {
  const timestamp = new Date().toISOString().replaceAll(':', '-');

  await mkdir(LOGS_DIR, { recursive: true });

  const filePath = path.join(
    LOGS_DIR,
    `extraction-review-required-${timestamp}.json`,
  );

  const data = items.map((item) => ({
    documentType: item.result.data.documentType,
    filePath: item.filePath,
    layoutId: item.result.layoutId,
    reviewReasons: item.result.reviewReasons,
  }));

  await writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');

  logger.info(`Review-required JSON written to: ${filePath}`);
};

const logFileResult = (
  fileResult: FileSuccess,
  isBatch: boolean,
  options: ExtractOptions,
): void => {
  if (isBatch) {
    logger.info(`--- ${fileResult.filePath} ---`);
  }

  if (options.json === true) {
    logger.info(formatAsJson(fileResult.result));
  } else {
    logger.info(
      formatAsHuman(fileResult.result, {
        debug: options.debug === true,
      }),
    );
  }
};

const formatBreakdown = (items: FileSuccess[]): string => {
  const lines: string[] = [];

  for (const [key, count] of groupByTypeAndLayout(items)) {
    lines.push(`  ${key}: ${String(count)}`);
  }

  return lines.join('\n');
};

const logSummary = (
  totalFiles: number,
  successes: FileSuccess[],
  failures: FileFailure[],
): void => {
  const highConfidence = successes.filter((s) => !s.result.reviewRequired);
  const reviewRequired = successes.filter((s) => s.result.reviewRequired);

  const lines: string[] = [
    bold('=== Extraction Summary ==='),
    `Total files: ${String(totalFiles)}`,
    '',
    green(`Successful (high confidence): ${String(highConfidence.length)}`),
    formatBreakdown(highConfidence),
    '',
    yellow(`Review required: ${String(reviewRequired.length)}`),
    formatBreakdown(reviewRequired),
  ];

  if (reviewRequired.length > 0) {
    const reasons = [...groupReviewReasons(reviewRequired)].sort(
      (a, b) => b[1] - a[1],
    );

    lines.push('  Reasons:');

    for (const [reason, count] of reasons) {
      lines.push(`    ${String(count)} × ${reason}`);
    }
  }

  lines.push('', red(`Failed: ${String(failures.length)}`));

  logger.info(`\n${lines.join('\n')}`);
};

export const handleExtract = async (
  filePaths: string[],
  options: ExtractOptions,
): Promise<void> => {
  const resolvedPaths = await resolveInputFilePaths(filePaths);
  const isInteractive = filePaths.length === 0;
  const documentType = await resolveDocumentType(
    options.documentType,
    isInteractive,
  );

  const layouts =
    documentType === undefined
      ? undefined
      : resolveLayouts(options.layout, documentType);

  const { concurrency } = options;
  const cacheEnabled = options.cache !== false;
  const isBatch = resolvedPaths.length > 1;

  const processSingleFile = async (filePath: string): Promise<FileSuccess> => {
    const s3Uri = parseS3Uri(filePath);
    const textExtractionInput = s3Uri
      ? { s3Bucket: s3Uri.bucket, s3Key: s3Uri.key }
      : { filePath };

    const localFileBytes = s3Uri ? undefined : await readFile(filePath);
    let cacheKey: string | undefined;
    if (cacheEnabled && localFileBytes) {
      cacheKey = await computeLocalFileCacheKey(localFileBytes);
    } else if (cacheEnabled && s3Uri) {
      cacheKey = computeStringHash(`s3://${s3Uri.bucket}/${s3Uri.key}`);
    }

    const cachedResult = cacheKey
      ? await loadCachedResult(CACHE_DIR, cacheKey)
      : undefined;
    if (cachedResult && cacheKey) {
      logger.info(`Using cached Textract output (...${cacheKey.slice(-8)})`);
    }

    const extractionDescription = documentType
      ? `Extracting: ${documentType}, layouts: ${layouts?.join(', ') ?? 'auto'}`
      : `Extracting (auto-detect): ${filePath}`;
    logger.info(extractionDescription);

    const textExtractionResult =
      cachedResult ??
      (localFileBytes
        ? await uncachedTextExtractor.extractText(
            textExtractionInput,
            localFileBytes,
          )
        : undefined);

    const documentExtractor = createCliDocumentExtractor(localFileBytes);
    const result = await documentExtractor.extract(textExtractionInput, {
      documentType,
      layouts,
      textExtractionResult,
    });

    if (
      cacheEnabled &&
      !cachedResult &&
      result.textExtractionResult &&
      cacheKey
    ) {
      await saveCachedResult(CACHE_DIR, cacheKey, result.textExtractionResult);
      logger.info(`Cached Textract output (...${cacheKey.slice(-8)})`);
    }

    if (result.layoutId) {
      logger.info(`Selected layout: ${result.layoutId}`);
    }

    if (!documentType) {
      logger.info(`Detected document type: ${result.data.documentType}`);
    }

    return { filePath, result };
  };

  const batchOptions = {
    concurrency,
    items: resolvedPaths,
    onItemFailure: (filePath: string, error: string) => {
      logger.error(`Failed: ${filePath} — ${error}`);
    },
    onItemSuccess: (_filePath: string, fileResult: FileSuccess) => {
      logFileResult(fileResult, isBatch, options);
    },
    processItem: processSingleFile,
    ...(isBatch && {
      onBatchStart: (
        batchNumber: number,
        totalBatches: number,
        batchSize: number,
      ) => {
        logger.info(
          `Processing batch ${String(batchNumber)}/${String(totalBatches)} (${String(batchSize)} files)...`,
        );
      },
    }),
  };

  const { failures, successes } = await processBatch(batchOptions);

  const mappedFailures: FileFailure[] = failures.map((f) => ({
    error: f.error,
    filePath: f.item,
  }));
  const mappedSuccesses: FileSuccess[] = successes.map((s) => s.result);

  if (isBatch) {
    logSummary(resolvedPaths.length, mappedSuccesses, mappedFailures);
  }

  if (isBatch && mappedFailures.length > 0) {
    await writeFailuresJson(mappedFailures, options.outputFailures);
  }

  const reviewRequiredItems = mappedSuccesses.filter(
    (s) => s.result.reviewRequired,
  );

  if (isBatch && reviewRequiredItems.length > 0) {
    await writeReviewRequiredJson(reviewRequiredItems);
  }

  if (reviewRequiredItems.length > 0) {
    process.exitCode = 2;
  }

  if (mappedFailures.length > 0) {
    process.exitCode = 1;
  }
};
