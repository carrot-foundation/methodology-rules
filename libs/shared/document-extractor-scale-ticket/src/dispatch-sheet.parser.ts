import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  type DocumentParser,
  registerParser,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import {
  DISPATCH_TITLE,
  hasDispatchAndWeighingTickets,
} from './ticket-layout-signatures';
import {
  type TicketLine,
  ticketLines,
  unique,
  WEIGHT_OBSERVATION,
  withinRow,
} from './ticket-line-geometry';
import {
  corroborateWeighingTicketNet,
  finalizeWeighingTicket,
  readWeighingTicketWeight,
} from './weighing-ticket-weight.helpers';

const GROSS = /^peso bruto$/i;
const TARE = /^taragem$/i;
const NET = /^liquido$/i;
// This table prints one decimal place. A separator followed by three
// digits can be a thousands group and must never be treated as zeroes.
const DECIMAL_KILOGRAMS = /^\d+[.,]0$/;
const UNSUPPORTED_WEIGHT_UNIT = /^(?:g|lb|mg|t|ton|toneladas?)\.?$/i;

const hasUnsupportedUnit = (
  lines: TicketLine[],
  gross: TicketLine,
  tare: TicketLine,
  net: TicketLine,
): boolean => {
  const leftEdge = gross.x - gross.width / 2;
  const rightEdge = net.x + (net.x - tare.x) / 2;

  return lines.some(
    (line) =>
      line.x >= leftEdge &&
      line.x < rightEdge &&
      withinRow(net, line) &&
      UNSUPPORTED_WEIGHT_UNIT.test(line.text.replaceAll(/[()]/g, '').trim()),
  );
};

const findTable = (extraction: TextExtractionResult) => {
  const lines = ticketLines(extraction);
  const title = unique(lines.filter(({ text }) => DISPATCH_TITLE.test(text)));
  const [gross, tare, net] = [GROSS, TARE, NET].map((label) =>
    unique(lines.filter(({ text }) => label.test(text))),
  );

  if (
    !title ||
    hasDispatchAndWeighingTickets(lines) ||
    !gross ||
    !tare ||
    !net ||
    title.y >= gross.y ||
    gross.x >= tare.x ||
    tare.x >= net.x ||
    !withinRow(gross, tare) ||
    !withinRow(gross, net)
  ) {
    return;
  }

  return { gross, lines, net, tare };
};

export class ScaleTicketDispatchSheetParser implements DocumentParser<ScaleTicketExtractedData> {
  readonly documentType = 'scaleTicket';
  readonly layoutId = 'dispatch-sheet';
  readonly textractMode = 'detect';

  getMatchScore(extraction: TextExtractionResult): number {
    return Number(findTable(extraction) !== undefined);
  }

  parse(extraction: TextExtractionResult) {
    const table = findTable(extraction);

    if (!table) {
      return finalizeWeighingTicket(extraction.rawText, 0);
    }

    const { gross, lines, net, tare } = table;
    // The printed amounts occupy one row directly below their column labels.
    const readColumn = (label: typeof gross) =>
      unique(
        lines.filter(
          (line) =>
            Math.abs(line.x - label.x) <= label.width / 2 &&
            line.y - label.y > label.height / 2 &&
            line.y - label.y <= 2 * label.height &&
            WEIGHT_OBSERVATION.test(line.text),
        ),
      );
    const [grossValue, tareValue, netValue] = [gross, tare, net].map((label) =>
      readColumn(label),
    );
    const read = (line: typeof grossValue) =>
      line && DECIMAL_KILOGRAMS.test(line.text)
        ? readWeighingTicketWeight(
            line.text.replace(/[.,]0$/, ''),
            line.confidence,
          )
        : undefined;

    const reading =
      grossValue &&
      tareValue &&
      netValue &&
      withinRow(grossValue, tareValue) &&
      withinRow(grossValue, netValue) &&
      !hasUnsupportedUnit(lines, grossValue, tareValue, netValue)
        ? corroborateWeighingTicketNet(
            read(tareValue),
            read(grossValue),
            read(netValue),
          )
        : undefined;

    return finalizeWeighingTicket(extraction.rawText, 1, reading);
  }
}

registerParser('scaleTicket', 'dispatch-sheet', ScaleTicketDispatchSheetParser);
