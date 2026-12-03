import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  type DocumentParser,
  registerParser,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import {
  readLabeledWeight,
  readOrientedTicket,
  ticketLines,
  unique,
} from './ticket-line-geometry';
import {
  corroborateWeighingTicketNet,
  finalizeWeighingTicket,
} from './weighing-ticket-weight.helpers';

const HEADING = /^ticket:\s*\d+$/i;
const FIRST = /^p?rimeira pesagem:/i;
const SECOND = /^s?egund[ae] pesagem:/i;
const NET = /^(?:peso )?(?:liquido|iguido):/i;
const KG = /^\d[\d.,]*\s*kg$/i;

const findRows = (lines: ReturnType<typeof ticketLines>) => {
  const heading = unique(lines.filter(({ text }) => HEADING.test(text)));
  const [first, second, net] = [FIRST, SECOND, NET].map((pattern) =>
    unique(lines.filter(({ text }) => pattern.test(text))),
  );

  if (!heading || !first || !second || !net) {
    return;
  }

  const gap = second.y - first.y;
  const netGap = net.y - second.y;
  const leftEdge = (line: typeof first) => line.x - line.width / 2;

  if (
    heading.y >= first.y ||
    gap <= 0 ||
    netGap < gap / 2 ||
    netGap > gap * 2 ||
    Math.abs(leftEdge(first) - leftEdge(second)) > first.width / 2 ||
    Math.abs(leftEdge(first) - leftEdge(net)) > first.width
  ) {
    return;
  }

  return { first, net, second };
};

const findTicket = (extraction: TextExtractionResult) => {
  const lines = ticketLines(extraction);
  const anchor = unique(lines.filter(({ text }) => FIRST.test(text)));

  if (!anchor) {
    return;
  }

  return readOrientedTicket(lines, anchor, (points) => {
    const rows = findRows(points);

    return rows ? { ...rows, lines: points } : undefined;
  });
};

export class ScaleTicketFirstSecondWeighingParser implements DocumentParser<ScaleTicketExtractedData> {
  readonly documentType = 'scaleTicket';
  readonly layoutId = 'first-second-weighing';
  readonly textractMode = 'detect';

  getMatchScore(extraction: TextExtractionResult): number {
    return Number(findTicket(extraction) !== undefined);
  }

  parse(extraction: TextExtractionResult) {
    const ticket = findTicket(extraction);

    if (!ticket) {
      return finalizeWeighingTicket(extraction.rawText, 0);
    }

    const { first, lines, net, second } = ticket;
    const rowTolerance = Math.min(second.y - first.y, net.y - second.y) / 2;
    const read = (label: typeof first, pattern: RegExp) => {
      const inline = label.text.replace(pattern, '').trim();

      return inline && !KG.test(inline)
        ? undefined
        : readLabeledWeight(
            label,
            pattern,
            lines,
            first.x + 3 * first.width,
            (line) =>
              KG.test(line.text) && Math.abs(line.y - label.y) < rowTolerance,
          );
    };

    return finalizeWeighingTicket(
      extraction.rawText,
      1,
      corroborateWeighingTicketNet(
        read(first, FIRST),
        read(second, SECOND),
        read(net, NET),
        true,
      ),
    );
  }
}

registerParser(
  'scaleTicket',
  'first-second-weighing',
  ScaleTicketFirstSecondWeighingParser,
);
