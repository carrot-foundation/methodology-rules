import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  blocksByPage,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import {
  readWeighingTicketWeight,
  type WeightReading,
} from './weighing-ticket-weight.helpers';

export const WEIGHT_OBSERVATION = /^\d[\d.,]*\s*(?:kg)?$/i;

export interface TicketLine {
  confidence: number;
  height: number;
  text: string;
  width: number;
  x: number;
  y: number;
}

export const unique = <T>(matches: T[]): T | undefined =>
  matches.length === 1 ? matches[0] : undefined;

export const ticketLines = ({ blocks }: TextExtractionResult): TicketLine[] => {
  const page = unique(blocksByPage(blocks));

  return (page ?? []).flatMap(
    ({ blockType, boundingBox, confidence, text }) => {
      if (blockType !== 'LINE' || !boundingBox || !text?.trim()) {
        return [];
      }

      const { height, left, top, width } = boundingBox;

      return [
        {
          confidence: confidence ?? 0,
          height,
          text: stripAccents(text).trim().replaceAll(/\s+/g, ' '),
          width,
          x: left + width / 2,
          y: top + height / 2,
        },
      ];
    },
  );
};

// OCR line order is independent of page orientation. Test both directions on
// the axis of the printed anchors and accept only a unique layout.
export const readOrientedTicket = <T>(
  lines: TicketLine[],
  anchor: TicketLine,
  read: (oriented: TicketLine[], orientedAnchor: TicketLine) => T | undefined,
): T | undefined => {
  const horizontal = anchor.width >= anchor.height;
  const readings = [1, -1].flatMap((direction) => {
    const orient = (line: TicketLine) => ({
      ...line,
      height: horizontal ? line.height : line.width,
      width: horizontal ? line.width : line.height,
      x: direction * (horizontal ? line.x : -line.y),
      y: direction * (horizontal ? line.y : line.x),
    });
    const result = read(
      lines.map((line) => orient(line)),
      orient(anchor),
    );

    return result === undefined ? [] : [result];
  });

  return unique(readings);
};

export const withinRow = (label: TicketLine, line: TicketLine): boolean =>
  Math.abs(line.y - label.y) <= Math.max(line.height, label.height);

export const readLabeledWeight = (
  label: TicketLine,
  pattern: RegExp,
  lines: TicketLine[],
  rightEdge: number,
  acceptsDetached: (line: TicketLine) => boolean = () => true,
): undefined | WeightReading => {
  const inline = label.text.replace(pattern, '').trim();
  const values = lines.filter(
    (line) =>
      line !== label &&
      line.x > label.x + label.width / 2 &&
      line.x < rightEdge &&
      withinRow(label, line) &&
      acceptsDetached(line) &&
      WEIGHT_OBSERVATION.test(line.text),
  );
  const detached = unique(values);

  if (inline) {
    return values.length === 0
      ? readWeighingTicketWeight(inline, label.confidence)
      : undefined;
  }

  return detached
    ? readWeighingTicketWeight(detached.text, detached.confidence)
    : undefined;
};
