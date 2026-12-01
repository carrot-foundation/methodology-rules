import type {
  ScaleTicketExtractedData,
  ScaleTicketWeightRead,
} from '@carrot-fndn/shared/document-extractor-scale-ticket';
import type { RenderedRuleFinding } from '@carrot-fndn/shared/rule/result';
import type { TextExtractionInput } from '@carrot-fndn/shared/text-extractor';
import type { AdditionalVerification } from '@carrot-fndn/shared/types';

import { SCALE_TICKET_WEIGHT_READ_REASONS } from '@carrot-fndn/shared/document-extractor-scale-ticket';
import { z } from 'zod';

// The two net weights the report shows for a mismatch, in kg: the "Weighing" event's and the ticket's
export interface ScaleTicketCrossValidation {
  netWeight: { event: number; extracted: number };
}

export interface ScaleTicketReaderDetails extends Omit<
  ScaleTicketWeightRead,
  'candidates'
> {
  candidates?: ScaleTicketWeightRead['candidates'];
  matchesEvent?: boolean;
}

const scaleTicketReadReason = z.enum([
  ...SCALE_TICKET_WEIGHT_READ_REASONS,
  'DIAGNOSTIC_FAILED',
  'EXPERIMENTAL_LAYOUT_TIE',
  'EXTRACTION_FAILED',
  'LAYOUT_ID_IGNORED',
  'LEGACY_LAYOUT_TIE',
  'LEGACY_NET_READ_UNCERTAIN',
  'LOW_LAYOUT_MATCH_SCORE',
  'NET_NOT_READ_BY_LAYOUT',
  'NO_CONFIGURED_LAYOUT_MATCH',
  'NO_REGISTERED_LAYOUT',
]);

const candidateSchema = z.strictObject({
  association: z.enum(['below', 'inline', 'right']),
  confidence: z.number().min(0).max(100).optional(),
  kg: z.number().min(0),
  page: z.int().positive().optional(),
  role: z.enum(['gross', 'net', 'tare']),
  unit: z.enum(['kg', 't']),
  unitSource: z.literal('profile').optional(),
});
const layoutIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*$/u);
const readDetailsShape = {
  candidates: z.array(candidateSchema).max(9).optional(),
  matchesEvent: z.boolean().optional(),
  reasonCodes: z.array(scaleTicketReadReason),
  state: z.enum(['ambiguous', 'blank', 'read', 'unobserved']).optional(),
  wouldAccept: z.boolean().optional(),
};

export const ScaleTicketReadDetailsSchema = z.strictObject({
  ...readDetailsShape,
  layoutId: layoutIdSchema.optional(),
  profiles: z
    .array(z.strictObject({ ...readDetailsShape, layoutId: layoutIdSchema }))
    .optional(),
  wouldReview: z.boolean().optional(),
});

export type ScaleTicketReadDetails = z.infer<
  typeof ScaleTicketReadDetailsSchema
>;
export type ScaleTicketReadReason = z.infer<typeof scaleTicketReadReason>;

export interface ScaleTicketVerificationContext {
  config: AdditionalVerification | undefined;
  expectedNetWeight: number | undefined;
  scaleTicketData?: ScaleTicketExtractedData | undefined;
}

export interface ScaleTicketVerificationDependencies {
  textExtractionInput: TextExtractionInput | undefined;
}

export interface ScaleTicketVerificationResult {
  crossValidation?: ScaleTicketCrossValidation;
  errors: RenderedRuleFinding[];
  scaleTicketRead?: ScaleTicketReadDetails;
}
