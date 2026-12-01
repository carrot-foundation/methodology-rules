import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';
import type { NonEmptyString } from '@carrot-fndn/shared/types';

import {
  blocksByPage,
  isLabelValueBlank,
  MATCH_THRESHOLDS,
  parseBrazilianNumber,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

export interface ScaleTicketLayoutDefinition {
  associations: readonly Association[];
  fields: readonly FieldDefinition[];
  id: NonEmptyString;
  markers: readonly string[];
  numberFormat?: 'pt-BR';
}
export interface ScaleTicketWeightRead {
  candidates: WeightCandidate[];
  reasonCodes: WeightReadReason[];
  state: State;
  wouldAccept: boolean;
}
export type WeightReadReason =
  | 'AMBIGUOUS_WEIGHT'
  | 'CANDIDATE_LIMIT'
  | 'LAYOUT_MARKERS_MISSING'
  | 'LOW_OCR_CONFIDENCE'
  | 'NET_WEIGHT_BLANK'
  | 'NET_WEIGHT_NOT_OBSERVED'
  | 'PAGE_UNVERIFIED'
  | 'WEIGHINGS_MISSING'
  | 'WEIGHTS_NOT_RECONCILED'
  | 'WEIGHTS_ON_DIFFERENT_PAGES'
  | CandidateReason;
type Association = 'below' | 'inline' | 'right';
type Block = TextExtractionResult['blocks'][number];
type Box = NonNullable<Block['boundingBox']>;

interface BoxedTicketLine extends TicketLine {
  box: Box;
}

type CandidateReason =
  | 'AMBIGUOUS_NUMBER'
  | 'INVALID_WEIGHT'
  | 'UNIT_CONFLICT'
  | 'UNIT_MISSING';

interface FieldDefinition {
  aliases: readonly string[];
  role: Role;
  section?: {
    before: string;
    endsAt: readonly string[];
    startsAt: string;
  };
}

interface Label extends TicketLine {
  remainder: string;
  role: Role;
  unit?: Unit;
}

type Role = 'gross' | 'net' | 'tare';

type State = 'ambiguous' | 'blank' | 'read' | 'unobserved';

interface TicketLine {
  block: Block;
  text: string;
}

interface TicketPage {
  lines: TicketLine[];
  number?: number;
}

type Unit = 'kg' | 't';

interface WeightCandidate {
  association: Association;
  confidence?: number;
  kg: number;
  page?: number;
  role: Role;
  unit: Unit;
}

const GENERIC_LAYOUT = {
  associations: ['inline', 'right', 'below'],
  fields: [
    { aliases: ['peso bruto', 'bruto', 'gross weight'], role: 'gross' },
    {
      aliases: [
        'peso liquido',
        'peso liq.',
        'peso liq',
        'liquido',
        'net weight',
      ],
      role: 'net',
    },
    { aliases: ['peso tara', 'tara', 'tare weight'], role: 'tare' },
  ],
  id: 'generic',
  markers: [],
} as const satisfies ScaleTicketLayoutDefinition;

const CANDIDATES_PER_ROLE = 3;
const GRAMS_PER_KG = 1000;
const ROLES = ['gross', 'net', 'tare'] as const;
const WEIGHT_TEXT = /^(?<weight>[\d.,]+)\s*(?<unit>kg|t)?$/u;
const NUMERIC_GRAMMAR = /^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,3})?$/u;
const SINGLE_DOT_WITH_THREE_DIGITS = /^\d{1,3}\.\d{3}$/u;

const normalize = (text: string): string =>
  stripAccents(text).toLowerCase().replaceAll(/\s+/gu, ' ').trim();

const normalizeHeading = (text: string): string =>
  text.replace(/:$/u, '').trimEnd();

const ticketPages = (extraction: TextExtractionResult): TicketPage[] => {
  let pageNumber = 0;

  return blocksByPage(extraction.blocks).map((page) => ({
    lines: page.flatMap((block) =>
      block.blockType === 'LINE' && block.text
        ? [{ block, text: normalize(block.text) }]
        : [],
    ),
    ...(page[0]?.blockType === 'PAGE' && { number: ++pageNumber }),
  }));
};

const matchingPages = (
  pages: TicketPage[],
  definition: ScaleTicketLayoutDefinition,
): TicketPage[] =>
  pages.filter(
    ({ lines, number }) =>
      number !== undefined &&
      definition.markers.every((marker) =>
        lines.some(({ text }) => normalizeHeading(text) === marker),
      ),
  );

export const scaleTicketProfileMatchScore = (
  extraction: TextExtractionResult,
  definition: ScaleTicketLayoutDefinition,
): number =>
  matchingPages(ticketPages(extraction), definition).length === 1 ? 1 : 0;

const boxesAreUsable = (box: Box | undefined): box is Box =>
  box !== undefined &&
  Object.values(box).every((value) => Number.isFinite(value)) &&
  box.left >= 0 &&
  box.top >= 0 &&
  box.height > 0 &&
  box.width >= box.height;

const boxedLines = (lines: TicketLine[]): BoxedTicketLine[] =>
  lines.flatMap((line) => {
    const box = line.block.boundingBox;

    return boxesAreUsable(box) ? [{ ...line, box }] : [];
  });

const linesInSection = (
  lines: TicketLine[],
  section: FieldDefinition['section'],
): TicketLine[] => {
  if (!section) {
    return lines;
  }

  const boxed = boxedLines(lines);
  const [boundary, otherBoundary] = boxed.filter(
    ({ text }) => text === section.before,
  );

  if (!boundary || otherBoundary) {
    return [];
  }

  const [heading, otherHeading] = boxed.filter(
    ({ box, text }) => text === section.startsAt && box.top < boundary.box.top,
  );

  if (!heading || otherHeading) {
    return [];
  }

  const start = heading.box.top;
  let end = boundary.box.top;

  for (const { box, text } of boxed) {
    if (box.top > start && section.endsAt.includes(text)) {
      end = Math.min(end, box.top);
    }
  }

  return boxed.filter(({ box }) => box.top > start && box.top < end);
};

const parseLabel = (
  line: TicketLine,
  field: FieldDefinition,
): Label | undefined => {
  for (const alias of field.aliases) {
    if (!line.text.startsWith(alias)) {
      continue;
    }

    const suffix = line.text.slice(alias.length);

    if (suffix && !/^[ (:\t]/u.test(suffix)) {
      continue;
    }

    const tail = suffix.trimStart();
    const printedUnit = /^\((kg|t)\)/u.exec(tail);
    const unit = printedUnit?.[1];
    const remainder = tail
      .slice(printedUnit?.[0].length ?? 0)
      .replace(/^:/u, '')
      .trimStart();

    if (remainder && !/^[+\-\d.,]/u.test(remainder)) {
      continue;
    }

    return {
      ...line,
      remainder,
      role: field.role,
      ...(unit === 'kg' || unit === 't' ? { unit } : {}),
    };
  }

  return undefined;
};

const confidenceOf = (
  label: TicketLine,
  value: TicketLine,
): number | undefined => {
  const minimum = Math.min(
    Number(label.block.confidence),
    Number(value.block.confidence),
  );

  return Number.isFinite(minimum) && minimum >= 0 && minimum <= 100
    ? minimum
    : undefined;
};

const parseWeight = (
  text: string,
  label: Label,
  value: TicketLine,
  association: Association,
  page: number | undefined,
  numberFormat: ScaleTicketLayoutDefinition['numberFormat'],
): CandidateReason | WeightCandidate => {
  const match = WEIGHT_TEXT.exec(text);
  const numberText = match?.groups?.['weight'];

  if (!numberText || !NUMERIC_GRAMMAR.test(numberText)) {
    return 'INVALID_WEIGHT';
  }

  const explicitUnit = match.groups?.['unit'];

  if (explicitUnit && label.unit && explicitUnit !== label.unit) {
    return 'UNIT_CONFLICT';
  }

  const unit = explicitUnit ?? label.unit;

  if (unit !== 'kg' && unit !== 't') {
    return 'UNIT_MISSING';
  }

  if (
    numberFormat === undefined &&
    SINGLE_DOT_WITH_THREE_DIGITS.test(numberText)
  ) {
    return 'AMBIGUOUS_NUMBER';
  }

  const original = parseBrazilianNumber(numberText);
  const grams = Math.round(
    Number(original) * GRAMS_PER_KG * (unit === 't' ? 1000 : 1),
  );

  if (
    !Number.isSafeInteger(grams) ||
    grams < 0 ||
    (label.role !== 'tare' && grams === 0)
  ) {
    return 'INVALID_WEIGHT';
  }

  const confidence = confidenceOf(label, value);

  return {
    association,
    ...(confidence === undefined ? {} : { confidence }),
    kg: grams / GRAMS_PER_KG,
    ...(page === undefined ? {} : { page }),
    role: label.role,
    unit,
  };
};

const centerY = (box: Box): number => box.top + box.height / 2;

const onSameRow = (a: Box, b: Box): boolean =>
  Math.abs(centerY(a) - centerY(b)) <= Math.max(a.height, b.height);

const pairedValues = (
  label: Label,
  lines: TicketLine[],
  labels: Label[],
  modes: readonly Association[],
): { association: Association; value: TicketLine }[] => {
  const box = label.block.boundingBox;

  if (!boxesAreUsable(box)) {
    return [];
  }

  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const nextLabelRight = Math.min(
    ...labels.flatMap(({ block }) =>
      boxesAreUsable(block.boundingBox) &&
      block.boundingBox.left >= right &&
      onSameRow(box, block.boundingBox)
        ? [block.boundingBox.left]
        : [],
    ),
  );
  const numericLines = boxedLines(lines).filter(({ text }) =>
    /^[+\-\d.,]/u.test(text),
  );

  return numericLines.flatMap<{ association: Association; value: TicketLine }>(
    (line) => {
      const { box: value } = line;

      if (
        modes.includes('right') &&
        value.left >= right &&
        value.left < nextLabelRight &&
        value.left - right <= Math.max(box.width * 4, box.height * 6) &&
        onSameRow(box, value)
      ) {
        return [{ association: 'right', value: line }];
      }

      const x = value.left + value.width / 2;
      const labelCenter = box.left + box.width / 2;
      const sameColumn =
        Math.abs(x - labelCenter) <= Math.max(box.width, value.width) / 2;

      if (
        modes.includes('below') &&
        value.top >= bottom &&
        value.top - bottom <= box.height * 3 &&
        sameColumn
      ) {
        return [{ association: 'below', value: line }];
      }

      return [];
    },
  );
};

const associatedValues = (
  label: Label,
  lines: TicketLine[],
  allLabels: Label[],
  modes: readonly Association[],
  page: TicketPage,
): { association: Association; value: TicketLine }[] => {
  if (label.remainder) {
    return modes.includes('inline')
      ? [{ association: 'inline', value: { ...label, text: label.remainder } }]
      : [];
  }

  return page.number === undefined
    ? []
    : pairedValues(label, lines, allLabels, modes);
};

const isBlankNet = (
  label: Label,
  lines: TicketLine[],
  page: TicketPage,
): boolean => {
  if (
    label.role !== 'net' ||
    label.remainder !== '' ||
    page.number === undefined
  ) {
    return false;
  }

  const literalLabel = label.text.replaceAll(
    /[.*+?^$(){}|[\]\\]/gu,
    String.raw`\$&`,
  );

  return isLabelValueBlank(
    lines.map(({ block, text }) => ({ ...block, text })),
    new RegExp(['^', literalLabel, '$'].join(''), 'u'),
  );
};

const readPage = (
  page: TicketPage,
  definition: ScaleTicketLayoutDefinition,
): {
  blankNet: boolean;
  candidates: WeightCandidate[];
  netAmbiguous: boolean;
  reasons: WeightReadReason[];
} => {
  const anchors = definition.fields.flatMap((field) => {
    const lines = linesInSection(page.lines, field.section);

    return lines.flatMap((line) => {
      const label = parseLabel(line, field);

      return label ? [{ label, lines }] : [];
    });
  });
  const labels = anchors.map(({ label }) => label);
  const reasons = new Set<WeightReadReason>();
  const positiveReads: { candidate: WeightCandidate; id: string }[] = [];
  let blankNet = false;

  for (const { label, lines } of anchors) {
    const values = associatedValues(
      label,
      lines,
      labels,
      definition.associations,
      page,
    );

    blankNet ||= values.length === 0 && isBlankNet(label, lines, page);

    for (const { association, value } of values) {
      const candidate = parseWeight(
        value.text,
        label,
        value,
        association,
        page.number,
        definition.numberFormat,
      );

      if (typeof candidate === 'string') {
        reasons.add(candidate);
      } else {
        positiveReads.push({ candidate, id: value.block.id });
      }
    }
  }

  const duplicatedRoles = ROLES.filter(
    (role) => labels.filter((label) => label.role === role).length > 1,
  );

  if (
    duplicatedRoles.length > 0 ||
    new Set(positiveReads.map(({ id }) => id)).size < positiveReads.length
  ) {
    reasons.add('AMBIGUOUS_WEIGHT');
  }

  return {
    blankNet,
    candidates: positiveReads.map(({ candidate }) => candidate),
    netAmbiguous: duplicatedRoles.includes('net'),
    reasons: [...reasons],
  };
};

const stateOfNet = (
  net: undefined | WeightCandidate,
  netAmbiguous: boolean,
  blank: boolean,
): State => {
  if (netAmbiguous) {
    return 'ambiguous';
  }

  if (net) {
    return 'read';
  }

  return blank ? 'blank' : 'unobserved';
};

const checkWeights = (
  groups: WeightCandidate[][],
  reasons: Set<WeightReadReason>,
  state: State,
): void => {
  const [gross, net, tare] = groups.map((group) => group.at(0));
  const candidates = groups.flat();
  const ambiguous =
    groups.some((group) => group.length > 1) || reasons.has('AMBIGUOUS_WEIGHT');

  if (ambiguous) {
    reasons.add('AMBIGUOUS_WEIGHT');
  }

  if (groups.some((group) => group.length > CANDIDATES_PER_ROLE)) {
    reasons.add('CANDIDATE_LIMIT');
  }

  if (!net) {
    reasons.add(
      state === 'blank' ? 'NET_WEIGHT_BLANK' : 'NET_WEIGHT_NOT_OBSERVED',
    );
  }

  if (!gross || !tare) {
    reasons.add('WEIGHINGS_MISSING');
  }

  if (
    candidates.some(
      ({ confidence }) =>
        (confidence ?? 0) < MATCH_THRESHOLDS.textractConfidence,
    )
  ) {
    reasons.add('LOW_OCR_CONFIDENCE');
  }

  if (candidates.some(({ page }) => page === undefined)) {
    reasons.add('PAGE_UNVERIFIED');
  }

  if (new Set(candidates.map(({ page }) => page)).size > 1) {
    reasons.add('WEIGHTS_ON_DIFFERENT_PAGES');
  }

  if (
    gross &&
    net &&
    tare &&
    !ambiguous &&
    Math.round(gross.kg * GRAMS_PER_KG) - Math.round(tare.kg * GRAMS_PER_KG) !==
      Math.round(net.kg * GRAMS_PER_KG)
  ) {
    reasons.add('WEIGHTS_NOT_RECONCILED');
  }
};

export const readScaleTicketWeights = (
  extraction: TextExtractionResult,
  definition: ScaleTicketLayoutDefinition = GENERIC_LAYOUT,
): ScaleTicketWeightRead => {
  const rawPages = ticketPages(extraction);
  const pages =
    definition.markers.length > 0
      ? matchingPages(rawPages, definition)
      : rawPages;

  if (definition.markers.length > 0 && pages.length !== 1) {
    return {
      candidates: [],
      reasonCodes: [
        pages.length === 0 ? 'LAYOUT_MARKERS_MISSING' : 'AMBIGUOUS_WEIGHT',
      ],
      state: pages.length === 0 ? 'unobserved' : 'ambiguous',
      wouldAccept: false,
    };
  }

  const results = pages.map((page) => readPage(page, definition));
  const candidates = results.flatMap((result) => result.candidates);
  const reasons = new Set(results.flatMap((result) => result.reasons));
  const groups = ROLES.map((role) =>
    candidates.filter((candidate) => candidate.role === role),
  );
  const net = candidates.filter(({ role }) => role === 'net');
  const state = stateOfNet(
    net[0],
    net.length > 1 || results.some((result) => result.netAmbiguous),
    results.some((result) => result.blankNet),
  );

  checkWeights(groups, reasons, state);

  return {
    candidates: groups.flatMap((group) => group.slice(0, CANDIDATES_PER_ROLE)),
    reasonCodes: [...reasons],
    state,
    wouldAccept: reasons.size === 0,
  };
};
