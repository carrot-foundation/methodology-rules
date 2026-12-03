import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  blocksByPage,
  type DocumentParser,
  type ExtractionOutput,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import {
  corroborateWeighingTicketNet,
  finalizeWeighingTicket,
  readWeighingTicketWeight,
  type WeightReading,
} from './weighing-ticket-weight.helpers';

const TARE = /^(?:(?:peso|eso|so|o) )?tara:/im;
const CROPPED_TARE = /^ara:/i;
const GROSS = /^(?:(?:peso|eso|so|o) )?bruto:/im;
const NET = /^(?:(?:peso|eso|so|o) )?liquido:/im;
const LOSS = /^quebra\b/im;
const INVOICE = /^peso nota fiscal\b/im;
const DATE_SUFFIX = / \d\d\/\d\d\//;
const WEIGHT_WITH_UNIT = /^\d[\d.,]* ?kg$/i;
const WEIGHT_TEXT = /^\d[\d.,]*$/;
const WEIGHT_SEPARATOR = /[.,]/;
const LEGACY_WEIGHINGS = [/^pesagem inicial:/im, /^pesagem final:/im];

type TextBlock = TextExtractionResult['blocks'][number];

interface TextPoint {
  confidence?: number;
  height: number;
  text: string;
  verticalText: boolean;
  width: number;
  x: number;
  y: number;
}

const isTareGrossTicket = (text: string): boolean =>
  GROSS.test(text) &&
  NET.test(text) &&
  (INVOICE.test(text) || LOSS.test(text)) &&
  !LEGACY_WEIGHINGS.some((pattern) => pattern.test(text));

const textPoints = (page: TextBlock[]): TextPoint[] =>
  page.flatMap(({ blockType, boundingBox, confidence, text }) => {
    if (blockType !== 'LINE' || !boundingBox || !text) {
      return [];
    }

    return [
      {
        ...(confidence !== undefined && { confidence }),
        height: boundingBox.height,
        text: stripAccents(text).trim(),
        verticalText: boundingBox.height > boundingBox.width,
        width: boundingBox.width,
        x: boundingBox.left + boundingBox.width / 2,
        y: boundingBox.top + boundingBox.height / 2,
      },
    ];
  });

const getWeightText = (text: string): string =>
  text.split(DATE_SUFFIX, 1)[0]!.trim();

const findTicket = ({ blocks, rawText }: TextExtractionResult) => {
  const pages = blocksByPage(blocks);
  const text = stripAccents(rawText);

  if (pages.length !== 1 || !isTareGrossTicket(text)) {
    return;
  }

  const points = textPoints(pages[0]!);
  const [tareLabel, grossLabel, netLabel] = [
    /^(?:(?:peso|eso|so|o) )?(?:tara|ara):/i,
    GROSS,
    NET,
  ].map((pattern) => {
    const matches = points.filter(({ text: line }) => pattern.test(line));

    return matches.length === 1 ? matches[0] : undefined;
  });

  if (!tareLabel || !grossLabel || !netLabel) {
    return;
  }

  const rotatedCrop =
    tareLabel.verticalText &&
    grossLabel.verticalText &&
    netLabel.verticalText &&
    /^ara:/im.test(text) &&
    CROPPED_TARE.test(tareLabel.text) &&
    INVOICE.test(text) &&
    LOSS.test(text);

  return (TARE.test(text) && TARE.test(tareLabel.text)) || rotatedCrop
    ? { grossLabel, netLabel, points, tareLabel }
    : undefined;
};

const readNetWeight = ({
  grossLabel,
  netLabel,
  points,
  tareLabel,
}: NonNullable<ReturnType<typeof findTicket>>) => {
  // Joined label and value blocks shift the centers sideways, so use the
  // long axis of the printed labels to detect quarter-turn rotation.
  const horizontal =
    [tareLabel, grossLabel, netLabel].filter(({ verticalText }) => verticalText)
      .length > 1;
  const position = (point: TextPoint): number =>
    horizontal ? point.x : point.y;
  const readingPosition = (point: TextPoint): number =>
    horizontal ? -point.y : point.x;
  const orientation = Math.sign(position(netLabel) - position(tareLabel));
  const firstGap = orientation * (position(grossLabel) - position(tareLabel));
  const secondGap = orientation * (position(netLabel) - position(grossLabel));

  if (firstGap <= 0 || secondGap <= 0) {
    return;
  }

  // Half the smaller gap keeps a recognized number in at most one row.
  const rowTolerance = Math.min(firstGap, secondGap) / 2;
  const readRow = (
    label: TextPoint,
    pattern: RegExp,
  ): undefined | WeightReading => {
    const inline = label.text.replace(pattern, '').trim();
    // An inline date can shift a joined label's center past its weight.
    const labelLength = horizontal ? label.height : label.width;
    const inlineOffset = inline ? labelLength / 2 : 0;
    const forwardPosition = (point: TextPoint): number =>
      orientation * (readingPosition(point) - readingPosition(label)) +
      inlineOffset;
    const rowPoints = points.filter(
      (point) =>
        forwardPosition(point) > 0 &&
        Math.abs(position(point) - position(label)) < rowTolerance,
    );
    let boundary = Number.POSITIVE_INFINITY;

    for (const point of rowPoints) {
      if (INVOICE.test(point.text) || LOSS.test(point.text)) {
        boundary = Math.min(boundary, forwardPosition(point));
      }
    }

    const candidates = rowPoints.flatMap((point) => {
      const text = getWeightText(point.text);

      // Grouped values can lose their unit in a crop. A bare integer is
      // not enough to distinguish a weight from another numeric field.
      return forwardPosition(point) < boundary &&
        (WEIGHT_WITH_UNIT.test(text) ||
          (WEIGHT_SEPARATOR.test(text) && WEIGHT_TEXT.test(text)))
        ? [{ ...point, text }]
        : [];
    });

    if (inline) {
      return candidates.length === 0
        ? readWeighingTicketWeight(getWeightText(inline), label.confidence ?? 0)
        : undefined;
    }

    return candidates.length === 1
      ? readWeighingTicketWeight(
          candidates[0]!.text,
          candidates[0]!.confidence ?? 0,
        )
      : undefined;
  };

  return corroborateWeighingTicketNet(
    readRow(tareLabel, CROPPED_TARE.test(tareLabel.text) ? CROPPED_TARE : TARE),
    readRow(grossLabel, GROSS),
    readRow(netLabel, NET),
  );
};

export class ScaleTicketTareGrossParser implements DocumentParser<ScaleTicketExtractedData> {
  readonly documentType = 'scaleTicket';
  readonly layoutId = 'weighing-tare-gross';
  readonly textractMode = 'detect';

  getMatchScore(extractionResult: TextExtractionResult): number {
    return Number(findTicket(extractionResult) !== undefined);
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { rawText } = extractionResult;
    const ticket = findTicket(extractionResult);
    const reading = ticket ? readNetWeight(ticket) : undefined;

    return finalizeWeighingTicket(
      rawText,
      Number(ticket !== undefined),
      reading,
    );
  }
}

registerParser(
  'scaleTicket',
  'weighing-tare-gross',
  ScaleTicketTareGrossParser,
);
