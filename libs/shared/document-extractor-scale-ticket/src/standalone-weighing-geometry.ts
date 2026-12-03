import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  type TicketLine,
  ticketLines,
  unique,
  WEIGHT_OBSERVATION,
} from './ticket-line-geometry';
import {
  corroborateWeighingTicketNet,
  readWeighingTicketWeight,
} from './weighing-ticket-weight.helpers';

const TABLE = /^pesagem$/i;
const WEIGHT = /^peso$/i;
const DATE_HEADER = /^data\/hora$/i;
const DATE = /^\d\d\/\d\d\/\d{4} \d\d:\d\d/;
const NET = /^peso liquido$/i;
const INVOICE = /^peso da n\.f\.$/i;

const read = (line: TicketLine) =>
  readWeighingTicketWeight(line.text, line.confidence);

const slope = (anchor: TicketLine, value: TicketLine) =>
  (anchor.y - value.y) / (anchor.x - value.x);

const findColumns = (lines: TicketLine[]) => {
  const [table, weight, date, net, invoice] = [
    TABLE,
    WEIGHT,
    DATE_HEADER,
    NET,
    INVOICE,
  ].map((pattern) => unique(lines.filter(({ text }) => pattern.test(text))));

  if (
    !table ||
    !weight ||
    !date ||
    !net ||
    !invoice ||
    weight.width <= weight.height ||
    weight.x >= date.x ||
    table.y >= date.y ||
    invoice.y <= net.y ||
    Math.abs(weight.y - date.y) > Math.max(weight.height, date.height)
  ) {
    return;
  }

  return { date, invoice, net, weight };
};

export const readSkewedStandaloneNet = (extraction: TextExtractionResult) => {
  const lines = ticketLines(extraction);
  const columns = findColumns(lines);

  if (!columns) {
    return;
  }

  const { date, invoice, net, weight } = columns;
  const dates = lines
    .filter(
      (line) =>
        DATE.test(line.text) &&
        line.y > date.y &&
        line.y < net.y &&
        Math.abs(line.x - date.x) <= date.width / 2,
    )
    .sort((a, b) => a.y - b.y);
  const [first, second] = dates;

  if (dates.length !== 2 || !first || !second || second.y <= first.y) {
    return;
  }

  const halfGap = (second.y - first.y) / 2;
  const readRow = (anchor: TicketLine) =>
    unique(
      lines.filter(
        (line) =>
          Math.abs(line.y - anchor.y) < halfGap &&
          line.x > weight.x - weight.width &&
          line.x < anchor.x - anchor.width / 2 &&
          WEIGHT_OBSERVATION.test(line.text),
      ),
    );
  const firstWeight = readRow(first);
  const secondWeight = readRow(second);

  if (!firstWeight || !secondWeight) {
    return;
  }

  const firstSlope = slope(first, firstWeight);
  const secondSlope = slope(second, secondWeight);
  const slopes = [firstSlope, secondSlope];

  if (
    firstSlope * secondSlope < 0 ||
    slopes.some((angle) => Math.abs(angle) > 0.35)
  ) {
    return;
  }

  // The net may appear before its label in OCR order. Project the angle
  // measured from both date/weight rows and stay above the invoice row.
  const netWeight = unique(
    lines.filter((line) => {
      const dx = line.x - net.x;

      if (
        dx <= net.width / 2 ||
        line.y <= secondWeight.y ||
        !WEIGHT_OBSERVATION.test(line.text)
      ) {
        return false;
      }

      const projected = slopes.map((angle) => line.y - dx * angle);
      const aboveInvoice = slopes.every(
        (angle) =>
          line.y - (line.x - invoice.x) * angle + line.height / 2 <
          invoice.y - invoice.height / 2,
      );
      const tolerance = Math.min(net.height / 2, (invoice.y - net.y) / 3);

      return (
        Math.abs(dx * (firstSlope - secondSlope)) <= net.height &&
        aboveInvoice &&
        projected.some((row) => Math.abs(row - net.y) <= tolerance)
      );
    }),
  );

  return corroborateWeighingTicketNet(
    read(firstWeight),
    read(secondWeight),
    netWeight && read(netWeight),
    true,
  );
};
