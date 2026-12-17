import { DocumentIdSchema } from '@carrot-fndn/shared/types';
import { z } from 'zod';

export const RuleOutputStatusSchema = z.enum([
  'FAILED',
  'PASSED',
  'REVIEW_REQUIRED',
]);
export type RuleOutputStatus = z.infer<typeof RuleOutputStatusSchema>;
// eslint-disable-next-line no-redeclare -- intentional declaration merging: type + const share the name to preserve enum-like dot-notation
export const RuleOutputStatus = RuleOutputStatusSchema.enum;

export const RuleEnvironmentSchema = z.enum(['DEVELOPMENT', 'PRODUCTION']);
export interface IRuleDataProcessor {
  process(
    data: RuleInput,
    execution?: RuleExecutionContext,
  ): Promise<RuleOutput>;
}

export type RuleEnvironment = z.infer<typeof RuleEnvironmentSchema>;

export interface RuleExecutionContext {
  textractDeadlineMs: number;
}

export const RuleInputSchema = z.object({
  documentId: DocumentIdSchema,
  documentKeyPrefix: z.string().nonempty(),
  environment: RuleEnvironmentSchema.optional(),
  parentDocumentId: DocumentIdSchema.optional(),
  requestId: z.string(),
  responseToken: z.string(),
  responseUrl: z.url(),
  ruleName: z.string().optional(),
});
export type RuleInput = z.infer<typeof RuleInputSchema>;

export const RuleProcessorTimingSchema = z
  .object({
    attemptId: z.uuid(),
    finishedAt: z.iso.datetime({ precision: 3 }),
    startedAt: z.iso.datetime({ precision: 3 }),
  })
  .refine(
    ({ finishedAt, startedAt }) =>
      Date.parse(finishedAt) >= Date.parse(startedAt),
    { message: 'Rule completion must not precede its start' },
  );

export const RuleOutputSchema = z.object({
  requestId: z.string(),
  responseToken: z.string(),
  responseUrl: z.url(),
  resultComment: z.string().optional(),
  resultContent: z.record(z.string(), z.any()).optional(),
  resultStatus: RuleOutputStatusSchema,
  timing: RuleProcessorTimingSchema.optional(),
});
export type RuleOutput = z.infer<typeof RuleOutputSchema>;
