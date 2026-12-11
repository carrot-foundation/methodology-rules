import type { RuleInput } from '@carrot-fndn/shared/rule/types';

import { RuleDataProcessor } from '@carrot-fndn/shared/app/types';
import { wrapRuleIntoLambdaHandler } from '@carrot-fndn/shared/lambda/wrapper';
import {
  mapToRuleOutput,
  reportRuleResults,
} from '@carrot-fndn/shared/rule/result';
import { RuleFindingSchema } from '@carrot-fndn/shared/rule/types';
import {
  createStubFromSchema,
  stubContext,
  stubRuleInput,
} from '@carrot-fndn/shared/testing';
import * as OtherSentry from '@sentry/aws-serverless';
import * as Sentry from '@sentry/serverless';

import { BaseProcessorErrors } from './base-processor.errors';

vi.mock('@carrot-fndn/shared/rule/result', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@carrot-fndn/shared/rule/result')>()),
  reportRuleResults: vi.fn(),
}));

vi.mock('@sentry/aws-serverless', () => ({
  captureException: vi.fn(),
}));

class TestProcessorErrors extends BaseProcessorErrors {
  override readonly ERROR_MESSAGE = { FAILED_BY_ERROR: 'Unable to process' };
}

const errors = new TestProcessorErrors();

class RejectingProcessor extends RuleDataProcessor {
  constructor(private readonly error: Error) {
    super();
  }

  process(input: RuleInput) {
    return Promise.resolve(
      mapToRuleOutput(
        input,
        'FAILED',
        errors.getFailedResultFromError(this.error),
      ),
    );
  }
}

describe('Lambda processor exception reporting', () => {
  const events: unknown[] = [];
  const initialize = Sentry.AWSLambda.init;

  beforeEach(() => {
    events.length = 0;
    vi.clearAllMocks();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SENTRY_DSN', 'https://0@o0.ingest.sentry.io/0');
    vi.spyOn(Sentry.AWSLambda, 'init').mockImplementation((options) => {
      initialize({
        ...options,
        defaultIntegrations: false,
        transport: () => ({
          flush: () => Promise.resolve(true),
          send: (envelope) => {
            for (const [header, payload] of envelope[1]) {
              if (header.type === 'event') {
                events.push(payload);
              }
            }

            return Promise.resolve({ statusCode: 200 });
          },
        }),
      });
    });
  });

  afterEach(async () => {
    await Sentry.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sends one error with rule tags and rejects with the original error', async () => {
    const error = new Error('Synthetic unexpected failure');
    const input = stubRuleInput({ ruleName: 'synthetic-test-rule' });
    const handler = wrapRuleIntoLambdaHandler(new RejectingProcessor(error));

    await expect(handler(input, stubContext(), () => {})).rejects.toBe(error);
    expect(reportRuleResults).not.toHaveBeenCalled();
    expect(events).toHaveLength(1);
    expect(OtherSentry.captureException).not.toHaveBeenCalled();
    expect(events[0]).toMatchObject({
      exception: {
        values: [expect.objectContaining({ value: error.message })],
      },
      tags: {
        documentId: input.documentId,
        documentKeyPrefix: input.documentKeyPrefix,
        requestId: input.requestId,
        ruleName: input.ruleName,
      },
    });
  });

  it('returns and reports a known finding without sending an exception', async () => {
    const finding = createStubFromSchema(RuleFindingSchema);
    const error = errors.getKnownError({
      finding,
      message: 'Synthetic domain failure',
    });
    const input = stubRuleInput({ ruleName: 'synthetic-test-rule' });
    const handler = wrapRuleIntoLambdaHandler(new RejectingProcessor(error));

    await expect(
      handler(input, stubContext(), () => {}),
    ).resolves.toMatchObject({
      resultContent: { findings: [finding] },
      resultStatus: 'FAILED',
    });
    expect(reportRuleResults).toHaveBeenCalledOnce();
    expect(events).toEqual([]);
  });
});
