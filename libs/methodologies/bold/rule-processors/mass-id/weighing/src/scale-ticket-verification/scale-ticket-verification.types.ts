import type {
  ScaleTicketExtractedData,
  ScaleTicketWeightRead,
  WeightReadReason,
} from '@carrot-fndn/shared/document-extractor-scale-ticket';
import type { RenderedRuleFinding } from '@carrot-fndn/shared/rule/result';
import type { TextExtractionInput } from '@carrot-fndn/shared/text-extractor';
import type { AdditionalVerification } from '@carrot-fndn/shared/types';

// The two net weights the report shows for a mismatch, in kg: the "Weighing" event's and the ticket's
export interface ScaleTicketCrossValidation {
  netWeight: { event: number; extracted: number };
}

export interface ScaleTicketReadDetails {
  candidates?: ScaleTicketWeightRead['candidates'];
  layoutId?: string;
  matchesEvent?: boolean;
  profiles?: Array<ScaleTicketReaderDetails & { layoutId: string }>;
  reasonCodes: ScaleTicketReadReason[];
  state?: ScaleTicketWeightRead['state'];
  wouldAccept?: boolean;
  wouldReview?: boolean;
}

export interface ScaleTicketReaderDetails extends Omit<
  ScaleTicketWeightRead,
  'candidates'
> {
  candidates?: ScaleTicketWeightRead['candidates'];
  matchesEvent?: boolean;
}

export type ScaleTicketReadReason =
  | 'DIAGNOSTIC_FAILED'
  | 'EXPERIMENTAL_LAYOUT_TIE'
  | 'EXTRACTION_FAILED'
  | 'LAYOUT_ID_IGNORED'
  | 'LEGACY_LAYOUT_TIE'
  | 'LEGACY_NET_READ_UNCERTAIN'
  | 'LOW_LAYOUT_MATCH_SCORE'
  | 'NET_NOT_READ_BY_LAYOUT'
  | 'NO_CONFIGURED_LAYOUT_MATCH'
  | 'NO_REGISTERED_LAYOUT'
  | WeightReadReason;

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
