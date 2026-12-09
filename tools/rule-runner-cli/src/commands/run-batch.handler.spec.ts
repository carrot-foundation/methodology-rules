import { RuleDataProcessor } from '@carrot-fndn/shared/app/types';
import { logger } from '@carrot-fndn/shared/helpers';
import { readFile } from 'node:fs/promises';

import { writeJsonLog } from '../utils/batch-summary';
import { loadProcessor } from '../utils/processor-loader';
import { handleRunBatch } from './run-batch.handler';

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

describe('handleRunBatch', () => {
  const originalExitCode = process.exitCode;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadProcessor).mockResolvedValue(new StubProcessor());
  });

  afterEach(() => {
    process.exitCode = originalExitCode;
    vi.restoreAllMocks();
  });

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
