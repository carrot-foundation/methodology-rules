import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  readLabeledWeight,
  readOrientedTicket,
  type TicketLine,
  ticketLines,
  unique,
} from './ticket-line-geometry';
import {
  corroborateWeighingTicketNet,
  type WeightReading,
} from './weighing-ticket-weight.helpers';

const HEADING = /^ticket de pesagem\b/i;
const INITIAL = /^pesagem inicial:/i;
const FINAL = /^pesagem final:/i;
const NET = /^peso liquido:/i;

const readCopy = (lines: TicketLine[]) => {
  const [initial, final, netLabel] = [INITIAL, FINAL, NET].map((pattern) =>
    unique(lines.filter(({ text }) => pattern.test(text))),
  );

  if (
    !initial ||
    !final ||
    !netLabel ||
    netLabel.y <= Math.max(initial.y, final.y)
  ) {
    return;
  }

  const read = (label: TicketLine, pattern: RegExp, boundary?: TicketLine) =>
    readLabeledWeight(
      label,
      pattern,
      lines,
      Math.min(
        label.x + 2 * label.width,
        boundary ? boundary.x - boundary.width / 2 : Number.POSITIVE_INFINITY,
      ),
    );
  const first = read(initial, INITIAL, final.x > initial.x ? final : undefined);
  const last = read(final, FINAL, initial.x > final.x ? initial : undefined);
  const net = read(netLabel, NET);

  return first && last && net ? { first, last, net } : undefined;
};

const agreesWith = (
  observation: WeightReading,
  reference: WeightReading,
): boolean =>
  observation.lowConfidence || observation.valueInKg === reference.valueInKg;

const readCopies = (lines: TicketLine[]) => {
  const headings = lines
    .filter(({ text }) => HEADING.test(text))
    .sort((a, b) => a.y - b.y);
  const copies = headings.map((heading, index) => {
    const next = headings[index + 1];

    return readCopy(
      lines.filter((line) => line.y > heading.y && (!next || line.y < next.y)),
    );
  });

  const [reference] = copies.flatMap((copy) => {
    if (!copy) {
      return [];
    }

    const result = corroborateWeighingTicketNet(
      copy.first,
      copy.last,
      copy.net,
      true,
    );

    return result && 'netWeight' in result
      ? [{ ...copy, field: result.netWeight }]
      : [];
  });

  // One copy must reconcile at full confidence. Another copy can have a
  // noisy weighing, but every printed net and reliable weighing must agree.
  return reference &&
    copies.every(
      (copy) =>
        copy !== undefined &&
        !copy.net.lowConfidence &&
        copy.net.valueInKg === reference.net.valueInKg &&
        agreesWith(copy.first, reference.first) &&
        agreesWith(copy.last, reference.last),
    )
    ? reference.field
    : undefined;
};

export const hasDuplicateLayout1Headings = ({
  rawText,
}: TextExtractionResult): boolean =>
  rawText.split('\n').filter((text) => HEADING.test(text.trim())).length > 1;

export const readPositionedLayout1Net = (extraction: TextExtractionResult) => {
  const lines = ticketLines(extraction);
  const anchor = lines.find(({ text }) => INITIAL.test(text));

  if (!anchor) {
    return;
  }

  return readOrientedTicket(lines, anchor, readCopies);
};
