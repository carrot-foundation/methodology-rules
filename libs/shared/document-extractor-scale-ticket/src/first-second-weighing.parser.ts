import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  type DocumentParser,
  registerParser,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import {
  FIRST_SECOND_HEADING,
  FIRST_WEIGHING,
  hasDispatchAndWeighingTickets,
  SECOND_WEIGHING,
} from './ticket-layout-signatures';
import {
  findLabeledWeight,
  readOrientedTicket,
  ticketLines,
  unique,
} from './ticket-line-geometry';
import {
  corroborateWeighingTicketNet,
  finalizeWeighingTicket,
  readWeighingTicketWeight,
} from './weighing-ticket-weight.helpers';

const NET = /^(?:peso )?(?:liquido|iguido):/i;
const KG = /^\d[\d.,]*\s*kg$/i;

const findRows = (lines: ReturnType<typeof ticketLines>) => {
  const heading = unique(
    lines.filter(({ text }) => FIRST_SECOND_HEADING.test(text)),
  );
  const [first, second, net] = [FIRST_WEIGHING, SECOND_WEIGHING, NET].map(
    (pattern) => unique(lines.filter(({ text }) => pattern.test(text))),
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
  const anchor = unique(lines.filter(({ text }) => FIRST_WEIGHING.test(text)));

  if (!anchor || hasDispatchAndWeighingTickets(lines)) {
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
      const observation = findLabeledWeight(
        label,
        pattern,
        lines,
        first.x + 3 * first.width,
        (line) =>
          KG.test(line.text) && Math.abs(line.y - label.y) < rowTolerance,
      );

      return observation && KG.test(observation.rawMatch)
        ? readWeighingTicketWeight(
            observation.rawMatch,
            observation.source.confidence,
          )
        : undefined;
    };

    return finalizeWeighingTicket(
      extraction.rawText,
      1,
      corroborateWeighingTicketNet(
        read(first, FIRST_WEIGHING),
        read(second, SECOND_WEIGHING),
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
