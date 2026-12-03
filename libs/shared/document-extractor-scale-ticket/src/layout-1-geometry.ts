import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  createHighConfidenceField,
  MATCH_THRESHOLDS,
} from '@carrot-fndn/shared/document-extractor';
import BigNumber from 'bignumber.js';

import {
  findLabeledWeight,
  readOrientedTicket,
  type TicketLine,
  ticketLines,
  unique,
  type WeightObservation,
} from './ticket-line-geometry';

const HEADING = /^ticket de pesagem\b/i;
const INITIAL = /^pesagem inicial:/i;
const FINAL = /^pesagem final:/i;
const NET = /^peso liquido:/i;
const DIGITS = /^\d+$/;
const GROUPED_KILOGRAMS = /^\d{1,3}(?:\.\d\d\d)+$/;

const readWeight = (observation: undefined | WeightObservation) => {
  if (!observation) {
    return;
  }

  const print = observation.rawMatch.replace(/kg$/i, '').trimEnd();
  const [whole = '', fractional = '0', ...extra] = print.split(',');

  if (
    (!DIGITS.test(whole) && !GROUPED_KILOGRAMS.test(whole)) ||
    !DIGITS.test(fractional) ||
    extra.length > 0
  ) {
    return;
  }

  const kilograms = new BigNumber(`${whole.replaceAll('.', '')}.${fractional}`);

  return kilograms.gt(0) &&
    kilograms.lte(Number.MAX_SAFE_INTEGER) &&
    kilograms.eq(kilograms.toNumber())
    ? {
        ...observation,
        kilograms,
        lowConfidence:
          observation.source.confidence < MATCH_THRESHOLDS.textractConfidence,
      }
    : undefined;
};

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

  const read = (label: TicketLine, pattern: RegExp, other?: TicketLine) => {
    const separateRows =
      other !== undefined &&
      Math.abs(other.y - label.y) >= (other.height + label.height) / 2;
    const rightEdge =
      !separateRows && other && other.x > label.x
        ? other.x - other.width / 2
        : Number.POSITIVE_INFINITY;

    return readWeight(
      findLabeledWeight(
        label,
        pattern,
        lines,
        Math.min(label.x + 2 * label.width, rightEdge),
        (value) =>
          !other ||
          !separateRows ||
          Math.abs(value.y - label.y) < Math.abs(value.y - other.y),
      ),
    );
  };
  const first = read(initial, INITIAL, final);
  const last = read(final, FINAL, initial);
  const net = read(netLabel, NET);

  return first &&
    last &&
    net &&
    new Set([first.source, last.source, net.source]).size === 3
    ? { first, last, net }
    : undefined;
};

type LayoutWeight = NonNullable<ReturnType<typeof readWeight>>;

const agreesWith = (
  observation: LayoutWeight,
  reference: LayoutWeight,
): boolean =>
  observation.lowConfidence || observation.kilograms.eq(reference.kilograms);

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

  const reference = copies.find(
    (copy) =>
      copy !== undefined &&
      !copy.first.lowConfidence &&
      !copy.last.lowConfidence &&
      !copy.net.lowConfidence &&
      copy.first.kilograms
        .minus(copy.last.kilograms)
        .abs()
        .eq(copy.net.kilograms),
  );

  // One copy must reconcile at full confidence. Another copy can have a
  // noisy weighing, but every printed net and reliable weighing must agree.
  return reference &&
    copies.every(
      (copy) =>
        copy !== undefined &&
        !copy.net.lowConfidence &&
        copy.net.kilograms.eq(reference.net.kilograms) &&
        agreesWith(copy.first, reference.first) &&
        agreesWith(copy.last, reference.last),
    )
    ? createHighConfidenceField(
        { unit: 'kg', value: reference.net.kilograms.toNumber() },
        reference.net.rawMatch,
      )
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
