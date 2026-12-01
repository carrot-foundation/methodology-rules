import type {
  TextExtractionInput,
  TextExtractionResult,
} from '@carrot-fndn/shared/text-extractor';
import type { AdditionalVerification } from '@carrot-fndn/shared/types';

import {
  createDocumentExtractor,
  type ExtractionOutput,
  getParser,
  MATCH_THRESHOLDS,
  NoMatchingLayoutError,
} from '@carrot-fndn/shared/document-extractor';
import {
  diagnosticScaleTicketProfiles,
  readScaleTicketWeights,
  type ScaleTicketExtractedData,
  type ScaleTicketWeightRead,
} from '@carrot-fndn/shared/document-extractor-scale-ticket';
import { isNonEmptyArray, logger } from '@carrot-fndn/shared/helpers';
import { textExtractor } from '@carrot-fndn/shared/text-extractor';
import BigNumber from 'bignumber.js';

import type {
  ScaleTicketReadDetails,
  ScaleTicketReaderDetails,
  ScaleTicketReadReason,
  ScaleTicketVerificationContext,
  ScaleTicketVerificationResult,
} from './scale-ticket-verification.types';

import { NET_WEIGHT_CALCULATION_TOLERANCE } from '../weighing.constants';
import { WEIGHING_FINDINGS } from '../weighing.findings';
import { ScaleTicketReadDetailsSchema } from './scale-ticket-verification.types';

const documentExtractor = createDocumentExtractor(textExtractor);

const layoutNotRecognizedResult = (): ScaleTicketVerificationResult => ({
  errors: [
    WEIGHING_FINDINGS.render('INVALID.SCALE_TICKET_LAYOUT_NOT_RECOGNIZED'),
  ],
});

export const isScaleTicketVerificationConfig = (
  config: AdditionalVerification,
): boolean => config['Verification Type'] === 'Scale Ticket';

type TicketExtraction = ExtractionOutput<ScaleTicketExtractedData>;

const compareTicketWeight = (
  output: TicketExtraction,
  expectedNetWeight: number,
): ScaleTicketVerificationResult => {
  const ticketNetWeight = output.data.netWeight?.parsed.value;

  if (ticketNetWeight === undefined) {
    return layoutNotRecognizedResult();
  }

  if (
    Math.abs(ticketNetWeight - expectedNetWeight) >
    NET_WEIGHT_CALCULATION_TOLERANCE
  ) {
    return {
      crossValidation: {
        netWeight: { event: expectedNetWeight, extracted: ticketNetWeight },
      },
      errors: [
        WEIGHING_FINDINGS.render('INVALID.SCALE_TICKET_NET_WEIGHT_MISMATCH', {
          expectedNetWeight,
          ticketNetWeight,
        }),
      ],
    };
  }

  return { errors: [] };
};

const describeReader = (
  { candidates, ...reading }: ScaleTicketWeightRead,
  expectedNetWeight: number,
  includeCandidates: boolean,
): ScaleTicketReaderDetails => {
  const net = reading.wouldAccept
    ? candidates.find(({ role }) => role === 'net')
    : undefined;

  return {
    ...reading,
    ...(includeCandidates && { candidates }),
    ...(net !== undefined &&
      Number.isFinite(expectedNetWeight) && {
        matchesEvent: new BigNumber(net.kg)
          .minus(expectedNetWeight)
          .abs()
          .lte(NET_WEIGHT_CALCULATION_TOLERANCE),
      }),
  };
};

const isLegacyNetUncertain = (
  output: TicketExtraction,
  generic: ScaleTicketWeightRead,
): boolean => {
  const net = output.data.netWeight;

  if (!net) {
    return false;
  }

  const { unit, value } = net.parsed;

  if (
    net.blank === true ||
    net.confidence !== 'high' ||
    !Number.isFinite(value) ||
    value <= 0 ||
    unit.toLowerCase() !== 'kg'
  ) {
    return true;
  }

  if (output.layoutId !== 'layout-1') {
    return false;
  }

  const evidence = generic.candidates.find(({ role }) => role === 'net');

  return (
    generic.state !== 'read' ||
    evidence?.kg !== value ||
    (evidence.confidence ?? 0) < MATCH_THRESHOLDS.textractConfidence
  );
};

const hasLayout1WeightConflict = ({ data }: TicketExtraction): boolean => {
  const first = data.initialWeight?.parsed;
  const last = data.finalWeight?.parsed;
  const net = data.netWeight?.parsed;

  if (!first || !last || !net) {
    return false;
  }

  return (
    [first, last, net].every(
      ({ unit, value }) =>
        unit.toLowerCase() === 'kg' && Number.isFinite(value) && value >= 0,
    ) && !new BigNumber(first.value).minus(last.value).abs().eq(net.value)
  );
};

const configuredLayoutReasons = (
  layoutIds: NonNullable<AdditionalVerification['Layout IDs']>,
  text: TextExtractionResult,
  baselineReason: ScaleTicketReadReason | undefined,
): Set<ScaleTicketReadReason> => {
  const distinctLayouts = [...new Set(layoutIds)];
  const parsers = distinctLayouts.flatMap(
    (layoutId) => getParser({ documentType: 'scaleTicket', layoutId }) ?? [],
  );
  const reasons = new Set<ScaleTicketReadReason>();

  const hasIgnoredIds =
    parsers.length > 0 && parsers.length < distinctLayouts.length;
  const scores = parsers.map((parser) => parser.getMatchScore(text));
  const bestScore = Math.max(...scores);

  if (baselineReason) {
    if (parsers.length === 0) {
      reasons.add('NO_REGISTERED_LAYOUT');
    } else if (hasIgnoredIds && bestScore < MATCH_THRESHOLDS.layout) {
      reasons.add('NO_CONFIGURED_LAYOUT_MATCH');
    } else {
      reasons.add(baselineReason);
    }
  }

  if (hasIgnoredIds) {
    reasons.add('LAYOUT_ID_IGNORED');
  }

  if (
    bestScore >= MATCH_THRESHOLDS.layout &&
    scores.filter((score) => score === bestScore).length > 1
  ) {
    reasons.add('LEGACY_LAYOUT_TIE');
  }

  return reasons;
};

const buildReadDetails = ({
  baselineReason,
  expectedNetWeight,
  hasFailures,
  layoutIds,
  output,
  text,
}: {
  baselineReason: ScaleTicketReadReason | undefined;
  expectedNetWeight: number;
  hasFailures: boolean;
  layoutIds: NonNullable<AdditionalVerification['Layout IDs']>;
  output: TicketExtraction | undefined;
  text: TextExtractionResult;
}): ScaleTicketReadDetails => {
  const reasons = configuredLayoutReasons(layoutIds, text, baselineReason);
  const generic = readScaleTicketWeights(text);
  const { layoutId } = output ?? {};
  const legacyNet = output?.data.netWeight;

  if (
    output?.reviewReasons.some(
      ({ code }) => code === 'LOW_LAYOUT_MATCH_SCORE',
    ) === true
  ) {
    reasons.add('LOW_LAYOUT_MATCH_SCORE');
  }

  if (output !== undefined && legacyNet === undefined) {
    reasons.add('NET_NOT_READ_BY_LAYOUT');
  }

  if (output !== undefined && isLegacyNetUncertain(output, generic)) {
    reasons.add('LEGACY_NET_READ_UNCERTAIN');
  }

  if (
    output?.layoutId === 'layout-1' &&
    (hasLayout1WeightConflict(output) ||
      (generic.reasonCodes.length === 1 &&
        generic.reasonCodes.includes('WEIGHTS_NOT_RECONCILED')))
  ) {
    reasons.add('WEIGHTS_NOT_RECONCILED');
  }

  const profiles = diagnosticScaleTicketProfiles.flatMap((profile) =>
    profile.getMatchScore(text) === 1
      ? [
          {
            ...describeReader(
              profile.diagnose(text),
              expectedNetWeight,
              hasFailures,
            ),
            layoutId: profile.layoutId,
          },
        ]
      : [],
  );

  if (profiles.length > 1) {
    reasons.add('EXPERIMENTAL_LAYOUT_TIE');
  }

  const wouldReview = [...reasons].some(
    (reason) => reason !== 'LAYOUT_ID_IGNORED',
  );

  return {
    ...(hasFailures && describeReader(generic, expectedNetWeight, true)),
    ...(layoutId && { layoutId }),
    ...(profiles.length > 0 && { profiles }),
    reasonCodes: [
      ...new Set([...reasons, ...(hasFailures ? generic.reasonCodes : [])]),
    ],
    wouldReview,
  };
};

export const verifyScaleTicketNetWeight = async ({
  config,
  expectedNetWeight,
  textExtractorInput,
}: {
  config: AdditionalVerification;
  expectedNetWeight: number;
  textExtractorInput: TextExtractionInput | undefined;
}): Promise<ScaleTicketVerificationResult> => {
  if (!isScaleTicketVerificationConfig(config)) {
    return { errors: [] };
  }

  if (!textExtractorInput) {
    return {
      errors: [WEIGHING_FINDINGS.render('INVALID.SCALE_TICKET_MISSING_SOURCE')],
    };
  }

  const layoutIds = config['Layout IDs'];

  if (!isNonEmptyArray(layoutIds)) {
    return {
      errors: [
        WEIGHING_FINDINGS.render(
          'INVALID.SCALE_TICKET_UNSUPPORTED_LAYOUT',
          'undefined',
        ),
      ],
    };
  }

  let text: TextExtractionResult | undefined;
  let output: TicketExtraction | undefined;
  let baselineReason: ScaleTicketReadReason | undefined;
  let baseline: ScaleTicketVerificationResult;

  try {
    text = await textExtractor.extractText(textExtractorInput);
    output = await documentExtractor.extract<ScaleTicketExtractedData>(
      textExtractorInput,
      {
        documentType: 'scaleTicket',
        layouts: layoutIds,
        textExtractionResult: text,
      },
    );
    baseline = compareTicketWeight(output, expectedNetWeight);
  } catch (error) {
    if (error instanceof NoMatchingLayoutError) {
      baselineReason = 'NO_CONFIGURED_LAYOUT_MATCH';
      baseline = layoutNotRecognizedResult();
    } else {
      logger.error(
        { err: error, expectedNetWeight },
        'Scale ticket verification failed',
      );
      baselineReason = 'EXTRACTION_FAILED';
      baseline = {
        errors: [
          WEIGHING_FINDINGS.render('INVALID.SCALE_TICKET_EXTRACTION_FAILED'),
        ],
      };
    }
  }

  if (!text) {
    return {
      ...baseline,
      scaleTicketRead: {
        reasonCodes: ['EXTRACTION_FAILED'],
        wouldReview: true,
      },
    };
  }

  // An experimental reader must never affect the result from the configured parser.
  try {
    return {
      ...baseline,
      scaleTicketRead: ScaleTicketReadDetailsSchema.parse(
        buildReadDetails({
          baselineReason,
          expectedNetWeight,
          hasFailures: baseline.errors.length > 0,
          layoutIds,
          output,
          text,
        }),
      ),
    };
  } catch {
    return {
      ...baseline,
      scaleTicketRead: { reasonCodes: ['DIAGNOSTIC_FAILED'] },
    };
  }
};

export const buildScaleTicketVerificationContext = ({
  config,
  expectedNetWeight,
}: {
  config: AdditionalVerification | undefined;
  expectedNetWeight: number | undefined;
}): ScaleTicketVerificationContext => ({
  config,
  expectedNetWeight,
});
