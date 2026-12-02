import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  blocksByPage,
  calculateMatchScore,
  createHighConfidenceField,
  type DocumentParser,
  type ExtractionOutput,
  finalizeExtraction,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import {
  readWholeKilograms,
  type WeightReading,
} from './scale-ticket-weight.helpers';

const MANUAL_HEADER = /^peso manual$/im;
const ENTRY_CLOCK = /^entrada balanca\b/im;
const EXIT_CLOCK = /^saida balanca\b/im;
const WEIGHTS_HEADER = /^peso$/im;
const COLUMN_LABELS = [/^entrada:$/i, /^saida:$/i, /^liquido:$/i];

type TextBlock = TextExtractionResult['blocks'][number];

interface TextPoint {
  size: number;
  text: string;
  x: number;
  y: number;
}

const toTextPoints = (page: TextBlock[]): TextPoint[] =>
  page.flatMap(({ blockType, boundingBox, text }) => {
    if (blockType !== 'LINE' || !boundingBox || !text) {
      return [];
    }

    const { height, left, top, width } = boundingBox;

    return [
      {
        size: Math.min(width, height),
        text: stripAccents(text).trim(),
        x: left + width / 2,
        y: top + height / 2,
      },
    ];
  });

const readPageNetWeight = (page: TextBlock[]): undefined | WeightReading => {
  const points = toTextPoints(page);
  const [entry, exit, net] = COLUMN_LABELS.map((label) => {
    const matches = points.filter((point) => label.test(point.text));

    return matches.length === 1 ? matches[0] : undefined;
  });

  if (!entry || !exit || !net) {
    return undefined;
  }

  // The three labels establish the row even when the photo is rotated and
  // Textract lists the numbers after labels from other columns.
  const dx = net.x - entry.x;
  const dy = net.y - entry.y;
  const length = Math.hypot(dx, dy);
  const position = ({ x, y }: TextPoint): number =>
    ((x - entry.x) * dx + (y - entry.y) * dy) / length;
  const distanceFromRow = ({ x, y }: TextPoint): number =>
    Math.abs(((x - entry.x) * dy - (y - entry.y) * dx) / length);
  const rowTolerance = Math.max(entry.size, exit.size, net.size);
  const exitPosition = position(exit);

  if (
    !(exitPosition > 0 && exitPosition < length) ||
    distanceFromRow(exit) > rowTolerance
  ) {
    return undefined;
  }

  const readColumn = (
    start: number,
    end: number,
  ): undefined | WeightReading => {
    const readings = points.flatMap((point) => {
      const offset = position(point);

      if (
        offset <= start ||
        offset >= end ||
        distanceFromRow(point) > rowTolerance
      ) {
        return [];
      }

      const reading = readWholeKilograms(point.text);

      return reading ? [reading] : [];
    });

    return readings.length === 1 && readings[0]!.valueInKg > 0
      ? readings[0]
      : undefined;
  };

  const entryWeight = readColumn(0, exitPosition);
  const exitWeight = readColumn(exitPosition, length);
  const netWeight = readColumn(length, length + (length - exitPosition));

  return entryWeight &&
    exitWeight &&
    netWeight &&
    Math.abs(entryWeight.valueInKg - exitWeight.valueInKg) ===
      netWeight.valueInKg
    ? netWeight
    : undefined;
};

export class ScaleTicketPesoManualColumnsParser implements DocumentParser<ScaleTicketExtractedData> {
  readonly documentType = 'scaleTicket';
  readonly layoutId = 'peso-manual-columns';
  readonly textractMode = 'detect';

  getMatchScore({ rawText }: TextExtractionResult): number {
    const text = stripAccents(rawText);

    return MANUAL_HEADER.test(text)
      ? calculateMatchScore(text, [
          MANUAL_HEADER,
          ENTRY_CLOCK,
          EXIT_CLOCK,
          WEIGHTS_HEADER,
        ])
      : 0;
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { blocks, rawText } = extractionResult;
    const matchScore = this.getMatchScore(extractionResult);
    const pages = blocksByPage(blocks);
    const page = pages.length === 1 ? pages[0] : undefined;
    const weight = page && matchScore > 0 ? readPageNetWeight(page) : undefined;
    const netWeight = weight
      ? createHighConfidenceField(
          { unit: 'kg', value: weight.valueInKg },
          weight.rawMatch,
        )
      : undefined;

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
  'peso-manual-columns',
  ScaleTicketPesoManualColumnsParser,
);
