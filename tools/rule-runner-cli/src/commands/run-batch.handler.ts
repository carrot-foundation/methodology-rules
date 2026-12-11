import type { RuleOutput } from '@carrot-fndn/shared/rule/types';

import {
  bold,
  formatAsJson,
  green,
  processBatch,
  red,
  yellow,
} from '@carrot-fndn/shared/cli';
import { logger } from '@carrot-fndn/shared/helpers';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import type { RuleResultEntry } from '../utils/batch-summary';
import type { RunOptions } from './run.command';

import { formatAsHuman } from '../formatters/human.formatter';
import {
  appendBreakdown,
  buildReasonCodeBreakdown,
  writeJsonLog,
} from '../utils/batch-summary';
import { parseConfig } from '../utils/config-parser';
import { loadProcessor } from '../utils/processor-loader';
import { buildRuleInput } from '../utils/rule-input.builder';
import { logRunError } from '../utils/run-error-output';

interface EntryRuleResult extends RuleResultEntry {
  entry: InputEntry;
}

const batchIdentifier = z.string().refine((value) => value.trim().length > 0, {
  message: 'Expected a non-blank identifier',
});

const batchInput = z.array(
  z.object({
    auditDocumentId: batchIdentifier,
    auditedDocumentId: batchIdentifier,
    methodologyExecutionId: batchIdentifier,
  }),
);

type InputEntry = z.infer<typeof batchInput>[number];

interface ProcessResult {
  elapsedMs: number;
  output: RuleOutput;
}

const readInputFile = async (filePath: string): Promise<InputEntry[]> => {
  const content = await readFile(filePath, 'utf8');
  const parsed = batchInput.safeParse(JSON.parse(content));

  if (!parsed.success) {
    const details = parsed.error.issues.map(({ message, path: issuePath }) => {
      const [index, field] = issuePath;
      if (index === undefined) {
        return `Input file: ${message}`;
      }

      const location = `Entry at index ${String(index)}`;
      if (field === undefined) {
        return `${location}: ${message}`;
      }

      return `${location}, field ${String(field)}: ${message}`;
    });

    throw new TypeError(details.join('\n'));
  }

  return parsed.data;
};

const logBatchSummary = (
  total: number,
  passed: number,
  reviewRequired: number,
  failedRule: number,
  errors: number,
  reviewRequiredResults: EntryRuleResult[],
  ruleFailures: EntryRuleResult[],
): void => {
  const reviewRequiredBreakdown = buildReasonCodeBreakdown(
    reviewRequiredResults,
    'reviewReasons',
  );
  const failedBreakdown = buildReasonCodeBreakdown(ruleFailures, 'failReasons');
  const failedReviewBreakdown = buildReasonCodeBreakdown(
    ruleFailures,
    'reviewReasons',
  );

  const lines: string[] = [
    bold('=== Batch Execution Summary ==='),
    `Total documents: ${String(total)}`,
    green(`Passed: ${String(passed)}`),
    yellow(`Review required: ${String(reviewRequired)}`),
    yellow(`Failed (rule): ${String(failedRule)}`),
    red(`Errors: ${String(errors)}`),
  ];

  appendBreakdown(
    lines,
    'Review Reason Codes (Review Required):',
    reviewRequiredBreakdown,
    yellow,
  );
  appendBreakdown(lines, 'Fail Reason Codes:', failedBreakdown, red);
  appendBreakdown(
    lines,
    'Review Reason Codes (Failed):',
    failedReviewBreakdown,
    red,
  );

  logger.info(`\n${lines.join('\n')}`);
};

export const handleRunBatch = async (
  processorPath: string,
  options: RunOptions,
): Promise<void> => {
  if (!options.inputFile) {
    throw new Error('--input-file is required for batch mode');
  }

  const entries = await readInputFile(options.inputFile);

  logger.info(
    `DOCUMENT_BUCKET_NAME=${process.env['DOCUMENT_BUCKET_NAME'] ?? '(not set)'}`,
  );
  logger.info(
    `DOCUMENT_ATTACHMENT_BUCKET_NAME=${process.env['DOCUMENT_ATTACHMENT_BUCKET_NAME'] ?? '(not set)'}`,
  );

  if (options.cache !== false) {
    process.env['TEXTRACT_CACHE_DIR'] = path.resolve(
      __dirname,
      '../../../document-extractor-cli/data/cache',
    );
    logger.info(`Textract cache enabled: ${process.env['TEXTRACT_CACHE_DIR']}`);

    process.env['DOCUMENT_CACHE_DIR'] = path.resolve(
      __dirname,
      '../../../document-extractor-cli/data/document-cache',
    );
    logger.info(`Document cache enabled: ${process.env['DOCUMENT_CACHE_DIR']}`);
  }

  const config = parseConfig(options.config);
  const processor = await loadProcessor(processorPath, config);

  logger.info(`Running processor from: ${processorPath}`);
  logger.info(
    `Input file: ${options.inputFile} (${String(entries.length)} documents)`,
  );
  logger.info(`Concurrency: ${String(options.concurrency)}`);

  if (config) {
    logger.info(`Config: ${JSON.stringify(config)}`);
  }

  if (options.debug) {
    process.env['DEBUG'] = 'true';
  }

  let passedCount = 0;
  let reviewRequiredCount = 0;
  let failedRuleCount = 0;
  const ruleFailures: EntryRuleResult[] = [];
  const reviewRequiredResults: EntryRuleResult[] = [];

  const { failures } = await processBatch<InputEntry, ProcessResult>({
    concurrency: options.concurrency,
    items: entries,
    onBatchStart: (batchNumber, totalBatches, batchSize) => {
      logger.info(
        `Processing batch ${String(batchNumber)}/${String(totalBatches)} (${String(batchSize)} documents)...`,
      );
    },
    onItemFailure: (entry, error) => {
      logRunError(error, options.json, entry);
    },
    onItemSuccess: (entry, { elapsedMs, output }) => {
      if (output.resultStatus === 'PASSED') {
        passedCount++;
      } else if (output.resultStatus === 'REVIEW_REQUIRED') {
        reviewRequiredCount++;
        reviewRequiredResults.push({
          entry,
          resultComment: output.resultComment,
          resultContent: output.resultContent,
          resultStatus: output.resultStatus,
        });
      } else {
        failedRuleCount++;
        ruleFailures.push({
          entry,
          resultComment: output.resultComment,
          resultContent: output.resultContent,
          resultStatus: output.resultStatus,
        });
      }

      if (options.json) {
        logger.info(
          formatAsJson({
            auditDocumentId: entry.auditDocumentId,
            auditedDocumentId: entry.auditedDocumentId,
            methodologyExecutionId: entry.methodologyExecutionId,
            result: output,
          }),
        );
      } else {
        logger.info(`--- ${entry.methodologyExecutionId} ---`);
        logger.info(formatAsHuman(output, { debug: options.debug, elapsedMs }));
      }
    },
    processItem: async (entry): Promise<ProcessResult> => {
      const documentKeyPrefix = `${entry.methodologyExecutionId}/documents`;

      const ruleInput = buildRuleInput({
        documentId: entry.auditDocumentId,
        documentKeyPrefix,
        parentDocumentId: entry.auditedDocumentId,
      });

      const startTime = Date.now();
      const output = await processor.process(ruleInput);
      const elapsedMs = Date.now() - startTime;

      return { elapsedMs, output };
    },
    retainSuccesses: false,
  });

  logBatchSummary(
    entries.length,
    passedCount,
    reviewRequiredCount,
    failedRuleCount,
    failures.length,
    reviewRequiredResults,
    ruleFailures,
  );

  if (failures.length > 0) {
    const data = failures.map((f) => ({
      auditDocumentId: f.item.auditDocumentId,
      auditedDocumentId: f.item.auditedDocumentId,
      error: f.error,
      methodologyExecutionId: f.item.methodologyExecutionId,
    }));

    await writeJsonLog(data, 'rule-errors', options.outputFailures);
  }

  if (ruleFailures.length > 0) {
    const data = ruleFailures.map((f) => ({
      auditDocumentId: f.entry.auditDocumentId,
      auditedDocumentId: f.entry.auditedDocumentId,
      methodologyExecutionId: f.entry.methodologyExecutionId,
      resultComment: f.resultComment,
      resultContent: f.resultContent,
      resultStatus: f.resultStatus,
    }));

    await writeJsonLog(data, 'rule-failures');
  }

  if (reviewRequiredResults.length > 0) {
    const data = reviewRequiredResults.map((f) => ({
      auditDocumentId: f.entry.auditDocumentId,
      auditedDocumentId: f.entry.auditedDocumentId,
      methodologyExecutionId: f.entry.methodologyExecutionId,
      resultComment: f.resultComment,
      resultContent: f.resultContent,
      resultStatus: f.resultStatus,
    }));

    await writeJsonLog(data, 'review-required');
  }

  if (failures.length > 0 || failedRuleCount > 0) {
    process.exitCode = 1;
  }
};
