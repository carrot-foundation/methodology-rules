import type { ScaleTicketExtractedData } from '@carrot-fndn/shared/document-extractor-scale-ticket';
import type { TextExtractionInput } from '@carrot-fndn/shared/text-extractor';
import type { AdditionalVerification } from '@carrot-fndn/shared/types';

import {
  createDocumentExtractor,
  type DocumentExtractorService,
  getDocumentExtractionInputError,
  NoMatchingLayoutError,
} from '@carrot-fndn/shared/document-extractor';
import '@carrot-fndn/shared/document-extractor-scale-ticket';
import {
  decimalMassDifference,
  isNonEmptyArray,
  logger,
} from '@carrot-fndn/shared/helpers';
import {
  textExtractor,
  TextractDeadlineError,
} from '@carrot-fndn/shared/text-extractor';

import type {
  ScaleTicketVerificationContext,
  ScaleTicketVerificationResult,
} from './scale-ticket-verification.types';

import { NET_WEIGHT_CALCULATION_TOLERANCE } from '../weighing.constants';
import { WEIGHING_FINDINGS } from '../weighing.findings';

const documentExtractor: DocumentExtractorService =
  createDocumentExtractor(textExtractor);

const layoutNotRecognizedResult = (): ScaleTicketVerificationResult => ({
  errors: [
    WEIGHING_FINDINGS.render('INVALID.SCALE_TICKET_LAYOUT_NOT_RECOGNIZED'),
  ],
});

export const isScaleTicketVerificationConfig = (
  config: AdditionalVerification,
): boolean => config['Verification Type'] === 'Scale Ticket';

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

  try {
    const extractionOutput =
      await documentExtractor.extract<ScaleTicketExtractedData>(
        textExtractorInput,
        { documentType: 'scaleTicket', layouts: layoutIds },
      );

    const ticketNetWeight = extractionOutput.data.netWeight?.parsed.value;

    if (ticketNetWeight === undefined) {
      return layoutNotRecognizedResult();
    }

    const diff = decimalMassDifference(
      ticketNetWeight,
      expectedNetWeight,
    ).abs();

    if (diff.gt(NET_WEIGHT_CALCULATION_TOLERANCE)) {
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
  } catch (error) {
    if (error instanceof TextractDeadlineError) {
      throw error;
    }

    if (error instanceof NoMatchingLayoutError) {
      return layoutNotRecognizedResult();
    }

    if (!getDocumentExtractionInputError(error)) {
      throw error;
    }

    logger.error(
      {
        err: error,
        expectedNetWeight,
      },
      'Scale ticket verification failed',
    );

    return {
      errors: [
        WEIGHING_FINDINGS.render('INVALID.SCALE_TICKET_EXTRACTION_FAILED'),
      ],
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
