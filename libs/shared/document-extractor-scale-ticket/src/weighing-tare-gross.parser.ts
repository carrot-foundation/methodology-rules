import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  blocksByPage,
  createHighConfidenceField,
  type DocumentParser,
  type ExtractionOutput,
  finalizeExtraction,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import {
  readWeighingTicketWeight,
  type WeightReading,
} from './weighing-ticket-weight.helpers';

const TARE = /^(?:(?:peso|eso|so|o) )?tara:/im;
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
  text: string;
  verticalText: boolean;
  x: number;
  y: number;
}

const isTareGrossTicket = (text: string): boolean =>
  TARE.test(text) &&
  GROSS.test(text) &&
  NET.test(text) &&
  (INVOICE.test(text) || LOSS.test(text)) &&
  !LEGACY_WEIGHINGS.every((pattern) => pattern.test(text));

const textPoints = (page: TextBlock[]): TextPoint[] =>
  page.flatMap(({ blockType, boundingBox, confidence, text }) => {
    if (blockType !== 'LINE' || !boundingBox || !text) {
      return [];
    }

    return [
      {
        ...(confidence !== undefined && { confidence }),
        text: stripAccents(text).trim(),
        verticalText: boundingBox.height > boundingBox.width,
        x: boundingBox.left + boundingBox.width / 2,
        y: boundingBox.top + boundingBox.height / 2,
      },
    ];
  });

const getWeightText = (text: string): string =>
  text.split(DATE_SUFFIX, 1)[0]!.trim();

const findTicket = ({ blocks, rawText }: TextExtractionResult) => {
  const pages = blocksByPage(blocks);

  if (pages.length !== 1 || !isTareGrossTicket(stripAccents(rawText))) {
    return;
  }

  const points = textPoints(pages[0]!);
  const [tareLabel, grossLabel, netLabel] = [TARE, GROSS, NET].map(
    (pattern) => {
      const matches = points.filter(({ text }) => pattern.test(text));

      return matches.length === 1 ? matches[0] : undefined;
    },
  );

  return tareLabel && grossLabel && netLabel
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
    const forwardPosition = (point: TextPoint): number =>
      orientation * (readingPosition(point) - readingPosition(label));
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
        ? readWeighingTicketWeight(getWeightText(inline), label.confidence)
        : undefined;
    }

    return candidates.length === 1
      ? readWeighingTicketWeight(candidates[0]!.text, candidates[0]!.confidence)
      : undefined;
  };

  const tare = readRow(tareLabel, TARE);
  const gross = readRow(grossLabel, GROSS);
  const net = readRow(netLabel, NET);

  return tare &&
    gross &&
    net &&
    tare.valueInKg > 0 &&
    net.valueInKg > 0 &&
    gross.valueInKg - tare.valueInKg === net.valueInKg
    ? createHighConfidenceField(
        { unit: 'kg', value: net.valueInKg },
        net.rawMatch,
      )
    : undefined;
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
    const netWeight = ticket ? readNetWeight(ticket) : undefined;

    return finalizeExtraction<ScaleTicketExtractedData>({
      allFields: ['netWeight'],
      confidenceFields: [netWeight],
      documentType: this.documentType,
      matchScore: Number(ticket !== undefined),
      partialData: netWeight ? { netWeight } : {},
      rawText,
    });
  }
}

registerParser(
  'scaleTicket',
  'weighing-tare-gross',
  ScaleTicketTareGrossParser,
);
