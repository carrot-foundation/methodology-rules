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
const LOSS = /^quebra:/im;
const INVOICE = /^peso nota fiscal:/im;
const DATE_SUFFIX = / \d\d\/\d\d\//;
const WEIGHT_WITH_UNIT = /^\d[\d.]* ?kg$/i;
const GROUPED_WEIGHT = /^\d{1,3}(?:\.\d\d\d)+$/;

type TextBlock = TextExtractionResult['blocks'][number];

interface TextPoint {
  text: string;
  x: number;
  y: number;
}

const isTareGrossTicket = (text: string): boolean =>
  TARE.test(text) &&
  GROSS.test(text) &&
  NET.test(text) &&
  (INVOICE.test(text) || LOSS.test(text));

const textPoints = (page: TextBlock[]): TextPoint[] =>
  page.flatMap(({ blockType, boundingBox, text }) => {
    if (blockType !== 'LINE' || !boundingBox || !text) {
      return [];
    }

    return [
      {
        text: stripAccents(text).trim(),
        x: boundingBox.left + boundingBox.width / 2,
        y: boundingBox.top + boundingBox.height / 2,
      },
    ];
  });

const getWeightText = (text: string): string =>
  text.split(DATE_SUFFIX, 1)[0]!.trim();

const readNetWeight = (page: TextBlock[]) => {
  const points = textPoints(page);
  const rowLabels = [TARE, GROSS, NET].map((pattern) => {
    const matches = points.filter(({ text }) => pattern.test(text));

    return matches.length === 1 ? matches[0] : undefined;
  });
  const [tareLabel, grossLabel, netLabel] = rowLabels;

  if (!tareLabel || !grossLabel || !netLabel) {
    return;
  }

  // Use the dominant axis of the printed label column. Label centers shift
  // sideways when OCR joins a label and its value in one block.
  const horizontal =
    Math.abs(netLabel.x - tareLabel.x) > Math.abs(netLabel.y - tareLabel.y);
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

    if (inline) {
      return readWeighingTicketWeight(getWeightText(inline));
    }

    const candidates = points.flatMap((point) => {
      const afterLabel =
        orientation * (readingPosition(point) - readingPosition(label)) > 0;

      if (
        !afterLabel ||
        Math.abs(position(point) - position(label)) >= rowTolerance
      ) {
        return [];
      }

      const text = getWeightText(point.text);

      // Grouped values can lose their unit in a crop. A bare integer is
      // not enough to distinguish a weight from another numeric field.
      return WEIGHT_WITH_UNIT.test(text) || GROUPED_WEIGHT.test(text)
        ? [text]
        : [];
    });

    return candidates.length === 1
      ? readWeighingTicketWeight(candidates[0]!)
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

  getMatchScore({ rawText }: TextExtractionResult): number {
    return Number(isTareGrossTicket(stripAccents(rawText)));
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { blocks, rawText } = extractionResult;
    const pages = blocksByPage(blocks);
    const page = pages.length === 1 ? pages[0] : undefined;
    const matchScore = this.getMatchScore(extractionResult);
    const netWeight = page && matchScore > 0 ? readNetWeight(page) : undefined;

    return finalizeExtraction<ScaleTicketExtractedData>({
      allFields: ['netWeight'],
      confidenceFields: [netWeight],
      documentType: this.documentType,
      matchScore,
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
