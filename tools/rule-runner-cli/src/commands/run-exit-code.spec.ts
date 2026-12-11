import { RuleDataProcessor } from '@carrot-fndn/shared/app/types';
import { logger } from '@carrot-fndn/shared/helpers';
import { readFile } from 'node:fs/promises';

import { loadProcessor } from '../utils/processor-loader';
import { handleRunBatch } from './run-batch.handler';
import { runCommand } from './run.command';
import { handleRun } from './run.handler';

vi.mock('node:fs/promises', () => ({ readFile: vi.fn() }));
vi.mock('../utils/processor-loader', () => ({ loadProcessor: vi.fn() }));
vi.mock('../utils/batch-summary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/batch-summary')>()),
  writeJsonLog: vi.fn(),
}));

const entry = {
  auditDocumentId: 'audit',
  auditedDocumentId: 'mass',
  methodologyExecutionId: 'execution',
};

const options = { cache: false, concurrency: 1, debug: false, json: true };

const cases = [
  {
    arguments_: [
      '--audit-document-id',
      entry.auditDocumentId,
      '--audited-document-id',
      entry.auditedDocumentId,
      '--methodology-execution-id',
      entry.methodologyExecutionId,
    ],
    document: {},
    identifier: '',
    mode: 'single',
  },
  {
    arguments_: ['--input-file', 'input.json'],
    document: entry,
    identifier: ` [${entry.methodologyExecutionId}]`,
    mode: 'batch',
  },
];

const processingError = 'synthetic processing error';
const processRule = vi.fn<RuleDataProcessor['process']>();

const runWithProcessingError = async (arguments_: string[]) => {
  processRule.mockRejectedValue(new Error(processingError));
  const logError = vi.spyOn(logger, 'error').mockImplementation(() => {});

  runCommand.setOptionValue('inputFile', undefined);
  runCommand.setOptionValue('json', false);

  await runCommand.parseAsync(['test-rule', '--no-cache', ...arguments_], {
    from: 'user',
  });

  return logError;
};

class StubProcessor extends RuleDataProcessor {
  override process = processRule;
}

describe('run exit codes', () => {
  const originalExitCode = process.exitCode;

  beforeEach(() => {
    processRule.mockReset();
    vi.mocked(loadProcessor).mockResolvedValue(new StubProcessor());
    vi.mocked(readFile).mockResolvedValue(JSON.stringify([entry]));
    process.exitCode = undefined;
  });

  afterEach(() => {
    process.exitCode = originalExitCode;
    vi.restoreAllMocks();
  });

  it.each([
    ['PASSED', undefined],
    ['FAILED', 1],
    ['REVIEW_REQUIRED', undefined],
  ] as const)(
    'uses the expected exit status for %s in both modes',
    async (resultStatus, expectedExitCode) => {
      const { stubRuleOutput } = await import('@carrot-fndn/shared/testing');

      processRule.mockResolvedValue(
        stubRuleOutput({ resultContent: {}, resultStatus }),
      );

      await handleRun('test-rule', { ...options, ...entry });
      expect(process.exitCode).toBe(expectedExitCode);
      process.exitCode = undefined;

      await handleRunBatch('test-rule', {
        ...options,
        inputFile: 'input.json',
      });

      expect(process.exitCode).toBe(expectedExitCode);
    },
  );

  it.each(cases)(
    'reports a $mode processing error as not evaluated in text output',
    async ({ arguments_, identifier }) => {
      const logError = await runWithProcessingError(arguments_);
      expect(process.exitCode).toBe(1);
      expect(logError).toHaveBeenCalledWith(
        `Outcome: NOT_EVALUATED${identifier}: ${processingError}`,
      );
    },
  );

  it.each(cases)(
    'reports a $mode processing error as not evaluated in JSON output',
    async ({ arguments_, document }) => {
      const logError = await runWithProcessingError([...arguments_, '--json']);
      const [message] = logError.mock.calls[0] ?? [];

      expect(process.exitCode).toBe(1);
      expect(JSON.parse(String(message))).toEqual({
        ...document,
        error: processingError,
        outcome: 'NOT_EVALUATED',
      });
    },
  );
});
