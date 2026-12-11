import { RuleDataProcessor } from '@carrot-fndn/shared/app/types';
import { logger } from '@carrot-fndn/shared/helpers';
import { stubRuleOutput } from '@carrot-fndn/shared/testing';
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

const processRule = vi.fn<RuleDataProcessor['process']>();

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
    ['PASSED', 0],
    ['FAILED', 1],
    ['REVIEW_REQUIRED', 0],
  ] as const)(
    'sets the exit code for %s to %i in both modes',
    async (resultStatus, expectedExitCode) => {
      processRule.mockResolvedValue(stubRuleOutput({ resultStatus }));

      await handleRun('test-rule', { ...options, ...entry });
      expect(process.exitCode ?? 0).toBe(expectedExitCode);
      process.exitCode = undefined;

      await handleRunBatch('test-rule', {
        ...options,
        inputFile: 'input.json',
      });

      expect(process.exitCode ?? 0).toBe(expectedExitCode);
    },
  );

  it.each([
    ['single', 'text'],
    ['single', 'json'],
    ['batch', 'text'],
    ['batch', 'json'],
  ] as const)(
    'reports a %s processing error as not evaluated in %s output',
    async (mode, format) => {
      const error = 'synthetic processing error';
      processRule.mockRejectedValue(new Error(error));
      const logError = vi.spyOn(logger, 'error').mockImplementation(() => {});
      const args = ['test-rule', '--no-cache'];

      runCommand.setOptionValue('inputFile', undefined);
      runCommand.setOptionValue('json', false);

      if (mode === 'single') {
        args.push(
          '--audit-document-id',
          entry.auditDocumentId,
          '--audited-document-id',
          entry.auditedDocumentId,
          '--methodology-execution-id',
          entry.methodologyExecutionId,
        );
      } else {
        args.push('--input-file', 'input.json');
      }

      if (format === 'json') {
        args.push('--json');
      }

      await runCommand.parseAsync(args, { from: 'user' });

      expect(process.exitCode).toBe(1);

      if (format === 'json') {
        const [message] = logError.mock.calls[0] ?? [];
        expect(JSON.parse(String(message))).toEqual({
          ...(mode === 'batch' ? entry : {}),
          error,
          outcome: 'NOT_EVALUATED',
        });

        return;
      }

      const identifier =
        mode === 'batch' ? ` [${entry.methodologyExecutionId}]` : '';
      expect(logError).toHaveBeenCalledWith(
        `Outcome: NOT_EVALUATED${identifier}: ${error}`,
      );
    },
  );
});
