import { RuleDataProcessor } from '@carrot-fndn/shared/app/types';
import { logger } from '@carrot-fndn/shared/helpers';
import { readFile } from 'node:fs/promises';

import { writeJsonLog } from '../utils/batch-summary';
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
  auditDocumentId: ' audit ',
  auditedDocumentId: 'mass',
  methodologyExecutionId: 'execution',
};

const options = {
  cache: false,
  concurrency: 4,
  debug: false,
  inputFile: 'input.json',
  json: true,
};

const processRule = vi.fn<RuleDataProcessor['process']>();

class StubProcessor extends RuleDataProcessor {
  override process = processRule;
}

const originalExitCode = process.exitCode;

beforeEach(() => {
  vi.clearAllMocks();
  processRule.mockReset();
  vi.mocked(loadProcessor).mockResolvedValue(new StubProcessor());
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = originalExitCode;
  vi.restoreAllMocks();
});

describe('handleRunBatch', () => {
  it.each(
    Object.keys(entry).flatMap((field) =>
      [undefined, null, '', '  ', 42].map((value) => ({ field, value })),
    ),
  )(
    'rejects invalid $field ($value) before processing any entry',
    async ({ field, value }) => {
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify([entry, { ...entry, [field]: value }]),
      );

      await expect(handleRunBatch('test-rule', options)).rejects.toThrow(
        `Entry at index 1, field ${field}`,
      );
      expect(loadProcessor).not.toHaveBeenCalled();
      expect(processRule).not.toHaveBeenCalled();
    },
  );

  it('preserves identifiers, result order, totals and all three failure exports', async () => {
    const { stubRuleOutput } = await import('@carrot-fndn/shared/testing');
    const entries = Array.from({ length: 4 }, (_, index) => ({
      ...entry,
      methodologyExecutionId: `${entry.methodologyExecutionId}-${String(index)}`,
    }));
    vi.mocked(readFile).mockResolvedValue(JSON.stringify(entries));
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    vi.spyOn(logger, 'error').mockImplementation(() => {});
    const output = stubRuleOutput({ resultContent: {} });
    processRule
      .mockResolvedValueOnce({ ...output, resultStatus: 'PASSED' })
      .mockResolvedValueOnce({ ...output, resultStatus: 'REVIEW_REQUIRED' })
      .mockResolvedValueOnce({ ...output, resultStatus: 'FAILED' })
      .mockRejectedValueOnce(new Error('synthetic error'));

    await handleRunBatch('test-rule', options);

    expect(processRule).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        documentId: ' audit ',
        documentKeyPrefix: 'execution-0/documents',
        parentDocumentId: 'mass',
      }),
    );
    const logs = log.mock.calls.map(([message]) => String(message));
    expect(
      logs.filter((message) => message.includes('"methodologyExecutionId"')),
    ).toEqual(
      entries
        .slice(0, 3)
        .map(({ methodologyExecutionId }) =>
          expect.stringContaining(methodologyExecutionId),
        ),
    );
    expect(logs.at(-1)).toMatch(
      /Total documents: 4[\s\S]*Passed: 1[\s\S]*Review required: 1[\s\S]*Failed \(rule\): 1[\s\S]*Errors: 1/,
    );
    expect(writeJsonLog).toHaveBeenNthCalledWith(
      1,
      [
        expect.objectContaining({
          error: 'synthetic error',
          methodologyExecutionId: 'execution-3',
        }),
      ],
      'rule-errors',
      undefined,
    );
    expect(writeJsonLog).toHaveBeenNthCalledWith(
      2,
      [
        expect.objectContaining({
          methodologyExecutionId: 'execution-2',
          resultStatus: 'FAILED',
        }),
      ],
      'rule-failures',
    );
    expect(writeJsonLog).toHaveBeenNthCalledWith(
      3,
      [
        expect.objectContaining({
          methodologyExecutionId: 'execution-1',
          resultStatus: 'REVIEW_REQUIRED',
        }),
      ],
      'review-required',
    );
  });
});

const singleDocumentArguments = [
  '--audit-document-id',
  entry.auditDocumentId,
  '--audited-document-id',
  entry.auditedDocumentId,
  '--methodology-execution-id',
  entry.methodologyExecutionId,
];

const cases = [
  {
    arguments_: singleDocumentArguments,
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

const parseRun = async (arguments_: string[]): Promise<void> => {
  runCommand.setOptionValue('inputFile', undefined);
  runCommand.setOptionValue('json', false);

  await runCommand.parseAsync(['test-rule', '--no-cache', ...arguments_], {
    from: 'user',
  });
};

const runWithProcessingError = async (arguments_: string[]) => {
  processRule.mockRejectedValue(new Error(processingError));
  const logError = vi.spyOn(logger, 'error').mockImplementation(() => {});

  await parseRun(arguments_);

  return logError;
};

describe('run exit codes', () => {
  beforeEach(() => {
    vi.mocked(readFile).mockResolvedValue(JSON.stringify([entry]));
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

      await handleRunBatch('test-rule', options);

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

  it('reports a single-document processor setup error without an outcome', async () => {
    const error = 'synthetic setup error';
    const logError = vi.spyOn(logger, 'error').mockImplementation(() => {});
    vi.mocked(loadProcessor).mockRejectedValueOnce(new Error(error));

    await parseRun([...singleDocumentArguments, '--json']);

    expect(processRule).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(logError.mock.calls).toEqual([[error, 'Error']]);
  });
});
