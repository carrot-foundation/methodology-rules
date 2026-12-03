import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import { INVOICE_COMPARISON_WEIGHING_LABEL } from './net-invoice-comparison.layout';
import {
  readOrientedTicket,
  type TicketLine,
  ticketLines,
  unique,
  WEIGHT_OBSERVATION,
} from './ticket-line-geometry';
import {
  corroborateWeighingTicketNet,
  readWeighingTicketWeight,
} from './weighing-ticket-weight.helpers';

const ENTRY = /^entrada$/i;
const EXIT = /^saida$/i;
const COMPARISON = /^peso liquido \(comparar com a nf\)$/i;
const NET = /^peso liquido\b/i;
const INVOICE = /^(?:peso da nf\b|nf\(kg\)|diferenca de origem\b)/i;
const DATE = /^\d{2}\/\d{2}\/\d{4}(?:\s|$)/;
const PARENTHESIZED_WEIGHT = /^\(([^()]+)\)$/;

const centerInColumn = (line: TicketLine, column: TicketLine): boolean =>
  Math.abs(line.x - column.x) <= column.width / 2;

const precedingHeadings = (lines: TicketLine[], comparison: TicketLine) => {
  const headings = lines.filter(
    (line) => line.y < comparison.y && centerInColumn(line, comparison),
  );
  const entry = unique(headings.filter(({ text }) => ENTRY.test(text)));
  const exit = unique(headings.filter(({ text }) => EXIT.test(text)));

  return entry && exit && entry.y < exit.y
    ? { comparison, entry, exit, lines }
    : undefined;
};

export const findPositionedInvoiceComparison = (
  extraction: TextExtractionResult,
) => {
  const lines = ticketLines(extraction);
  const anchor = unique(lines.filter(({ text }) => COMPARISON.test(text)));

  if (!anchor) {
    return;
  }

  return readOrientedTicket(lines, anchor, precedingHeadings);
};

const read = (line: TicketLine, text = line.text) =>
  readWeighingTicketWeight(text, line.confidence);

const readWeighing = (
  lines: TicketLine[],
  start: TicketLine,
  end: TicketLine,
  comparison: TicketLine,
) => {
  const section = lines.filter((line) => line.y > start.y && line.y < end.y);
  const date = unique(
    section.filter(
      (line) => centerInColumn(line, comparison) && DATE.test(line.text),
    ),
  );

  if (!date) {
    return;
  }

  const labels = section.filter(({ text }) =>
    INVOICE_COMPARISON_WEIGHING_LABEL.test(text),
  );

  if (labels.length > 1) {
    return;
  }

  const [label] = labels;

  if (label && label.y <= date.y) {
    return;
  }

  // Weights share the date's value column. Neighboring papers can have
  // numbers at the same height outside that column.
  const values = section.filter(
    (line) =>
      line.y > date.y &&
      line.x >= Math.min(date.x - date.width / 2, start.x - start.width / 2) &&
      line.x <= Math.max(date.x + date.width / 2, start.x + start.width / 2) &&
      (!label ||
        Math.abs(line.y - label.y) <= Math.max(line.height, label.height)) &&
      WEIGHT_OBSERVATION.test(line.text),
  );
  const value = unique(values);

  const inline = label?.text
    .replace(INVOICE_COMPARISON_WEIGHING_LABEL, '')
    .trim();

  if (inline && label) {
    return values.length === 0 ? read(label, inline) : undefined;
  }

  return value && read(value);
};

const unparenthesized = (text: string) =>
  PARENTHESIZED_WEIGHT.exec(text)?.[1] ?? text;

const readPrintedNet = (
  lines: TicketLine[],
  comparison: TicketLine,
  exit: TicketLine,
) => {
  const below = lines.filter(
    (line) =>
      line.y > comparison.y && line.y - comparison.y < comparison.y - exit.y,
  );
  const labels = below.filter(({ text }) => NET.test(text));
  const invoice = below
    .filter(({ text }) => INVOICE.test(text))
    .sort((a, b) => a.y - b.y)[0];

  if (labels.length > 1 || !invoice) {
    return;
  }

  const [label] = labels;
  const inline = label?.text
    .replace(NET, '')
    .trimStart()
    .replace(/^\(kg\)/i, '')
    .trimStart()
    .replace(/^:/, '')
    .trim();
  const readNet = (line: TicketLine, text = line.text) =>
    read(line, unparenthesized(text));
  const beforeInvoice = (line: TicketLine) =>
    line.y + line.height / 2 <= invoice.y - invoice.height / 2;
  const separateInvoiceColumn =
    label !== undefined &&
    invoice.x + invoice.width / 2 < label.x - label.width / 2;
  const candidates = below.filter((line) => {
    if (!label) {
      // A cropped net label can be recovered only within the form's
      // comparison column and above its independently identified invoice row.
      return (
        beforeInvoice(line) &&
        centerInColumn(line, comparison) &&
        WEIGHT_OBSERVATION.test(unparenthesized(line.text))
      );
    }

    return (
      line.x > label.x + label.width / 2 &&
      line.x < comparison.x + 1.5 * comparison.width &&
      Math.abs(line.y - label.y) <= 2 * Math.max(line.height, label.height) &&
      // When both labels share a column, the invoice starts the next
      // field. A side-by-side invoice can start higher only when its label
      // is wholly left of the printed net column.
      (beforeInvoice(line) || separateInvoiceColumn) &&
      WEIGHT_OBSERVATION.test(unparenthesized(line.text))
    );
  });
  const value = unique(candidates);

  if (inline && label) {
    return candidates.length === 0 &&
      (beforeInvoice(label) || separateInvoiceColumn)
      ? readNet(label, inline)
      : undefined;
  }

  return value && readNet(value);
};

export const readPositionedInvoiceNet = ({
  comparison,
  entry,
  exit,
  lines,
}: NonNullable<ReturnType<typeof findPositionedInvoiceComparison>>) =>
  corroborateWeighingTicketNet(
    readWeighing(lines, entry, exit, comparison),
    readWeighing(lines, exit, comparison, comparison),
    readPrintedNet(lines, comparison, exit),
    true,
  );
