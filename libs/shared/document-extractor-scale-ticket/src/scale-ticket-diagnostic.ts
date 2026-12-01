import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';
import type { NonEmptyString } from '@carrot-fndn/shared/types';

import {
  blocksByPage,
  MATCH_THRESHOLDS,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';
import BigNumber from 'bignumber.js';

export interface ScaleTicketLayoutDefinition {
  associations: readonly Association[];
  fields: readonly FieldDefinition[];
  id: NonEmptyString;
  markers: readonly string[];
  numberFormat?: 'pt-BR';
  reconciliation?: 'absolute';
  rowHeading?: string;
  unitWhenMissing?: Unit;
}
export interface ScaleTicketWeightRead {
  candidates: WeightCandidate[];
  reasonCodes: WeightReadReason[];
  state: State;
  wouldAccept: boolean;
}
export type WeightReadReason =
  (typeof SCALE_TICKET_WEIGHT_READ_REASONS)[number];

export const SCALE_TICKET_WEIGHT_READ_REASONS = [
  'AMBIGUOUS_NUMBER',
  'AMBIGUOUS_WEIGHT',
  'CANDIDATE_LIMIT',
  'INVALID_WEIGHT',
  'LAYOUT_MARKERS_MISSING',
  'LAYOUT_SECTION_UNVERIFIED',
  'LOW_OCR_CONFIDENCE',
  'NET_WEIGHT_BLANK',
  'NET_WEIGHT_NOT_OBSERVED',
  'PAGE_UNVERIFIED',
  'UNIT_CONFLICT',
  'UNIT_MISSING',
  'WEIGHINGS_MISSING',
  'WEIGHING_GROUP_UNCLEAR',
  'WEIGHTS_NOT_RECONCILED',
  'WEIGHTS_ON_DIFFERENT_PAGES',
] as const;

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
  unit?: 'unsupported' | Unit;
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
  unitSource?: 'profile';
}

type WeightFormat = Pick<
  ScaleTicketLayoutDefinition,
  'numberFormat' | 'reconciliation' | 'unitWhenMissing'
>;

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
const BLANK_MARKER = /^[-_–—]{2,}$/u;
const STARTS_WITH_NUMBER = /^[+\-\d.,]/u;
const ROLES = ['gross', 'net', 'tare'] as const;
const WEIGHT_TEXT = /^(?<weight>[\d.,]+)\s*(?<unit>kg|t)?$/u;
const NUMERIC_GRAMMAR = /^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,3})?$/u;
const SINGLE_SEPARATOR_WITH_THREE_DIGITS = /^\d{1,3}[.,]\d{3}$/u;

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
        lines.some((line) => matchesMarker(line, marker, definition)),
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

  const beforeNet = (line: TicketLine) =>
    parseLabel(line, { aliases: [section.before], role: 'net' }) !== undefined;
  const markers = new Set([section.startsAt, ...section.endsAt]);

  if (
    lines.some(
      (line) =>
        (markers.has(normalizeHeading(line.text)) || beforeNet(line)) &&
        !boxesAreUsable(line.block.boundingBox),
    )
  ) {
    return [];
  }
  const boxed = boxedLines(lines);
  const [boundary, otherBoundary] = boxed.filter((line) => beforeNet(line));

  if (!boundary || otherBoundary) {
    return [];
  }

  const [heading, otherHeading] = boxed.filter(
    ({ box, text }) =>
      normalizeHeading(text) === section.startsAt && box.top < boundary.box.top,
  );

  if (!heading || otherHeading) {
    return [];
  }

  const start = heading.box.top;
  let end = boundary.box.top;

  for (const { box, text } of boxed) {
    if (box.top > start && section.endsAt.includes(normalizeHeading(text))) {
      end = Math.min(end, box.top);
    }
  }

  return withScopeConfidence(
    boxed.filter(({ box }) => box.top > start && box.top < end),
    heading,
    boundary,
  );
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
    const printedUnit = /^\(([a-z]{1,6})\)/u.exec(tail);
    const unit = printedUnit?.[1];
    const rest = tail.slice(printedUnit?.[0].length ?? 0).trimStart();
    const remainder = rest.replace(/^:/u, '').trimStart();

    if (
      remainder &&
      !rest.startsWith(':') &&
      !STARTS_WITH_NUMBER.test(remainder) &&
      !BLANK_MARKER.test(remainder)
    ) {
      continue;
    }

    return {
      ...line,
      remainder,
      role: field.role,
      ...(printedUnit && {
        unit: unit === 'kg' || unit === 't' ? unit : 'unsupported',
      }),
    };
  }

  return undefined;
};

const validConfidence = (
  confidence: number | undefined,
): confidence is number =>
  confidence !== undefined && confidence >= 0 && confidence <= 100;

const matchesMarker = (
  line: TicketLine,
  marker: string,
  definition: ScaleTicketLayoutDefinition,
): boolean =>
  normalizeHeading(line.text) === marker ||
  definition.fields.some(
    (field) =>
      field.aliases.includes(marker) &&
      parseLabel(line, { ...field, aliases: [marker] }) !== undefined,
  );

const confidenceOf = (
  label: TicketLine,
  value: TicketLine,
): number | undefined => {
  const { confidence: labelConfidence } = label.block;
  const { confidence: valueConfidence } = value.block;

  return validConfidence(labelConfidence) && validConfidence(valueConfidence)
    ? Math.min(labelConfidence, valueConfidence)
    : undefined;
};

const isReliableOcr = (confidence: number | undefined): boolean =>
  validConfidence(confidence) &&
  confidence >= MATCH_THRESHOLDS.textractConfidence;

const hasReliableMarkers = (
  page: TicketPage,
  definition: ScaleTicketLayoutDefinition,
): boolean =>
  definition.markers.every((marker) =>
    page.lines.some(
      (line) =>
        matchesMarker(line, marker, definition) &&
        isReliableOcr(line.block.confidence),
    ),
  );

const withScopeConfidence = (
  lines: TicketLine[],
  first: TicketLine,
  last: TicketLine,
): TicketLine[] => {
  const scope = confidenceOf(first, last) ?? Number.NaN;

  return lines.map((line) => ({
    ...line,
    block: {
      ...line.block,
      confidence: validConfidence(line.block.confidence)
        ? Math.min(line.block.confidence, scope)
        : Number.NaN,
    },
  }));
};

const parseWeight = (
  text: string,
  label: Label,
  value: TicketLine,
  association: Association,
  page: number | undefined,
  format: WeightFormat,
): CandidateReason | WeightCandidate => {
  const match = WEIGHT_TEXT.exec(text);
  const numberText = match?.groups?.['weight'];

  if (!numberText || !NUMERIC_GRAMMAR.test(numberText)) {
    return 'INVALID_WEIGHT';
  }

  const explicitUnit = match.groups?.['unit'];
  const observedUnit = explicitUnit ?? label.unit;

  if (
    label.unit === 'unsupported' ||
    (explicitUnit && label.unit && explicitUnit !== label.unit) ||
    (observedUnit &&
      format.unitWhenMissing &&
      observedUnit !== format.unitWhenMissing)
  ) {
    return 'UNIT_CONFLICT';
  }

  const unit = observedUnit ?? format.unitWhenMissing;

  if (unit !== 'kg' && unit !== 't') {
    return 'UNIT_MISSING';
  }

  if (
    format.numberFormat === undefined &&
    SINGLE_SEPARATOR_WITH_THREE_DIGITS.test(numberText)
  ) {
    return 'AMBIGUOUS_NUMBER';
  }

  const printed = new BigNumber(
    numberText.replaceAll('.', '').replace(',', '.'),
  );
  const weight = printed.times(unit === 't' ? 1000 : 1);
  const kg = weight.toNumber();
  const allowsZero =
    label.role === 'tare' ||
    (label.role === 'gross' && format.reconciliation === 'absolute');

  if (
    weight.times(GRAMS_PER_KG).gt(Number.MAX_SAFE_INTEGER) ||
    !weight.eq(kg) ||
    (!allowsZero && weight.isZero())
  ) {
    return 'INVALID_WEIGHT';
  }

  const confidence = confidenceOf(label, value);

  return {
    association,
    ...(confidence === undefined ? {} : { confidence }),
    kg,
    ...(page === undefined ? {} : { page }),
    role: label.role,
    unit,
    ...(observedUnit === undefined && { unitSource: 'profile' as const }),
  };
};

const onSameRow = (a: Box, b: Box): boolean =>
  Math.max(a.top, b.top) < Math.min(a.top + a.height, b.top + b.height);

const shareRow = (lines: BoxedTicketLine[]): boolean =>
  Math.max(...lines.map(({ box }) => box.top)) <
  Math.min(...lines.map(({ box }) => box.top + box.height));

const onSameColumn = (a: Box, b: Box): boolean =>
  Math.abs(a.left + a.width / 2 - (b.left + b.width / 2)) <=
  Math.max(a.width, b.width) / 2;

const looksLikeValue = (text: string): boolean =>
  STARTS_WITH_NUMBER.test(text) || BLANK_MARKER.test(text);

const pairedValues = (
  label: Label,
  lines: TicketLine[],
  modes: readonly Association[],
): { association: Association; value: TicketLine }[] => {
  const box = label.block.boundingBox;

  if (!boxesAreUsable(box)) {
    return [];
  }

  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const boxed = boxedLines(lines);
  const printedFields = boxed.filter(({ text }) => !looksLikeValue(text));
  const nextLabelRight = Math.min(
    ...printedFields.flatMap(({ box: printed }) =>
      printed.left >= right && onSameRow(box, printed) ? [printed.left] : [],
    ),
  );
  const nextLabelBelow = Math.min(
    ...printedFields.flatMap(({ box: printed }) =>
      printed.top >= bottom && onSameColumn(box, printed) ? [printed.top] : [],
    ),
  );
  const valueLines = boxed.filter(({ text }) => looksLikeValue(text));

  return valueLines.flatMap<{ association: Association; value: TicketLine }>(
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

      if (
        modes.includes('below') &&
        value.top >= bottom &&
        value.top < nextLabelBelow &&
        value.top - bottom <= box.height * 3 &&
        onSameColumn(box, value)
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
  modes: readonly Association[],
  page: TicketPage,
): { association: Association; value: TicketLine }[] => {
  if (label.remainder) {
    return modes.includes('inline')
      ? [{ association: 'inline', value: { ...label, text: label.remainder } }]
      : [];
  }

  return page.number === undefined ? [] : pairedValues(label, lines, modes);
};

const scopedTable = (
  page: TicketPage,
  definition: ScaleTicketLayoutDefinition,
): TicketPage | undefined => {
  const [title, repeatedTitle] = page.lines.filter(
    ({ text }) => normalizeHeading(text) === definition.rowHeading,
  );

  const titleBox = title?.block.boundingBox;

  if (!title || repeatedTitle || !boxesAreUsable(titleBox)) {
    return undefined;
  }

  const fields = page.lines.filter((line) =>
    definition.fields.some((field) => parseLabel(line, field) !== undefined),
  );
  const locatedFields = boxedLines(fields);
  const fieldLabels = locatedFields.filter(({ box }) => box.top > titleBox.top);
  const first = fieldLabels.at(0);

  if (
    !first ||
    locatedFields.length !== fields.length ||
    fieldLabels.length !== definition.fields.length ||
    !shareRow(fieldLabels)
  ) {
    return undefined;
  }

  const top = Math.min(...fieldLabels.map(({ box }) => box.top));
  const boxed = boxedLines(page.lines);
  const betweenTitleAndFields = boxed.some(
    (line) => line.box.top > titleBox.top && line.box.top < top,
  );

  if (betweenTitleAndFields) {
    return undefined;
  }

  const bottom = Math.max(
    ...fieldLabels.map(({ box }) => box.top + box.height * 4),
  );
  const lines = boxed.filter(({ box }) => box.top >= top && box.top <= bottom);

  return { ...page, lines: withScopeConfidence(lines, title, first) };
};

const hasUninterruptedWeights = (
  lines: TicketLine[],
  ids: Set<string>,
): boolean => {
  const first = lines.findIndex(({ block }) => ids.has(block.id));
  const last = lines.findLastIndex(({ block }) => ids.has(block.id));

  return lines.slice(first, last + 1).every(({ block }) => ids.has(block.id));
};

const tableValuesBelongToRow = (
  table: TicketPage,
  labels: Label[],
  values: TicketLine[],
): boolean => {
  const valueBoxes = boxedLines(values);
  const valueIds = new Set(values.map(({ block }) => block.id));
  const headerBottom = Math.max(
    ...boxedLines(labels).map(({ box }) => box.top + box.height),
  );
  const lastValueTop = Math.max(...valueBoxes.map(({ box }) => box.top));

  return (
    shareRow(valueBoxes) &&
    !boxedLines(table.lines).some(
      ({ block, box }) =>
        box.top >= headerBottom &&
        box.top < lastValueTop &&
        !valueIds.has(block.id),
    )
  );
};

type FieldRead =
  | { candidate: WeightCandidate; status: 'candidate'; value: TicketLine }
  | {
      reason: 'AMBIGUOUS_WEIGHT' | 'LOW_OCR_CONFIDENCE' | CandidateReason;
      status: 'rejected';
    }
  | { status: 'blank'; value: TicketLine };

const diagnoseBlankNet = (
  label: Label,
  values: { value: TicketLine }[],
): FieldRead | undefined => {
  const markers = values.filter(({ value }) => BLANK_MARKER.test(value.text));

  if (label.role !== 'net' || markers.length === 0) {
    return undefined;
  }

  if (markers.length !== values.length) {
    return { reason: 'AMBIGUOUS_WEIGHT', status: 'rejected' };
  }

  const marker = markers.find(({ value }) =>
    isReliableOcr(confidenceOf(label, value)),
  );

  return marker
    ? { status: 'blank', value: marker.value }
    : { reason: 'LOW_OCR_CONFIDENCE', status: 'rejected' };
};

const readField = (
  label: Label,
  lines: TicketLine[],
  page: TicketPage,
  associations: readonly Association[],
  format: WeightFormat,
): FieldRead[] => {
  const values: { association: Association; value: TicketLine }[] =
    label.role === 'net' && BLANK_MARKER.test(label.remainder)
      ? [
          { association: 'inline', value: { ...label, text: label.remainder } },
          ...(page.number === undefined
            ? []
            : pairedValues(label, lines, associations)),
        ]
      : associatedValues(label, lines, associations, page);
  const blank = diagnoseBlankNet(label, values);

  if (blank) {
    return [blank];
  }

  return values.map(({ association, value }) => {
    const candidate = parseWeight(
      value.text,
      label,
      value,
      association,
      page.number,
      format,
    );

    return typeof candidate === 'string'
      ? { reason: candidate, status: 'rejected' }
      : { candidate, status: 'candidate', value };
  });
};

const unverifiedTableRead = () => ({
  ambiguousNet: false,
  blankNet: false,
  candidates: [],
  labelRoles: [],
  reasons: ['LAYOUT_SECTION_UNVERIFIED' as const],
});

const readPage = (
  page: TicketPage,
  definition: ScaleTicketLayoutDefinition,
): {
  ambiguousNet: boolean;
  blankNet: boolean;
  candidates: WeightCandidate[];
  labelRoles: Role[];
  reasons: WeightReadReason[];
} => {
  const scoped = definition.rowHeading ? scopedTable(page, definition) : page;

  if (!scoped) {
    return unverifiedTableRead();
  }

  const anchors = definition.fields.flatMap((field) => {
    const lines = linesInSection(scoped.lines, field.section);

    return lines.flatMap((line) => {
      const label = parseLabel(line, field);

      return label ? [{ label, lines }] : [];
    });
  });
  const reliableMarkers = hasReliableMarkers(page, definition);
  const format = reliableMarkers ? definition : {};
  const readings = anchors.flatMap(({ label, lines }) =>
    readField(label, lines, page, definition.associations, format).map(
      (reading) => ({
        ...reading,
        label,
      }),
    ),
  );
  const rejected = readings.filter((reading) => reading.status === 'rejected');
  const positiveReads = readings.filter(
    (reading) => reading.status === 'candidate',
  );
  const values = readings.flatMap((reading) =>
    reading.status === 'rejected' ? [] : [reading.value],
  );
  const labels = anchors.map(({ label }) => label);

  if (
    definition.rowHeading &&
    !tableValuesBelongToRow(scoped, labels, values)
  ) {
    return unverifiedTableRead();
  }

  const sharedValues = [
    ...Map.groupBy(positiveReads, ({ value }) => value.block.id).values(),
  ].filter((group) => group.length > 1);
  const reasons = new Set<WeightReadReason>(
    rejected.map(({ reason }) => reason),
  );

  if (!reliableMarkers) {
    reasons.add('LOW_OCR_CONFIDENCE');
  }

  if (sharedValues.length > 0) {
    reasons.add('AMBIGUOUS_WEIGHT');
  }

  if (
    definition.markers.length === 0 &&
    positiveReads.length === ROLES.length &&
    !hasUninterruptedWeights(
      scoped.lines,
      new Set(
        positiveReads.flatMap(({ label, value }) => [
          value.block.id,
          label.block.id,
        ]),
      ),
    )
  ) {
    reasons.add('WEIGHING_GROUP_UNCLEAR');
  }

  return {
    ambiguousNet:
      sharedValues.some((group) =>
        group.some(({ label }) => label.role === 'net'),
      ) ||
      rejected.some(
        ({ label, reason }) =>
          label.role === 'net' &&
          (reason === 'AMBIGUOUS_NUMBER' || reason === 'AMBIGUOUS_WEIGHT'),
      ),
    blankNet: readings.some(({ status }) => status === 'blank'),
    candidates: positiveReads.map(({ candidate }) => candidate),
    labelRoles: labels.map(({ role }) => role),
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
  reconciliation: ScaleTicketLayoutDefinition['reconciliation'],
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

  if (state === 'blank') {
    reasons.add('NET_WEIGHT_BLANK');
  }

  if (state === 'unobserved') {
    reasons.add('NET_WEIGHT_NOT_OBSERVED');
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

  if (gross && net && tare && !ambiguous) {
    const difference = new BigNumber(gross.kg).minus(tare.kg);
    const reconciled =
      reconciliation === 'absolute' ? difference.abs() : difference;

    if (!reconciled.eq(net.kg)) {
      reasons.add('WEIGHTS_NOT_RECONCILED');
    }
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
  const roles = results.flatMap(({ labelRoles }) => labelRoles);
  const duplicatedRoles = ROLES.filter(
    (role) => roles.filter((observed) => observed === role).length > 1,
  );

  if (duplicatedRoles.length > 0) {
    reasons.add('AMBIGUOUS_WEIGHT');
  }
  const netAmbiguous =
    net.length > 1 ||
    duplicatedRoles.includes('net') ||
    results.some(({ ambiguousNet }) => ambiguousNet);
  const state = stateOfNet(
    net[0],
    netAmbiguous,
    results.some((result) => result.blankNet),
  );

  checkWeights(groups, reasons, state, definition.reconciliation);

  return {
    // Entry and exit establish a difference. They do not establish which weighing is gross or tare.
    candidates: (definition.reconciliation === 'absolute'
      ? [net]
      : groups
    ).flatMap((group) => group.slice(0, CANDIDATES_PER_ROLE)),
    reasonCodes: [...reasons],
    state,
    wouldAccept: reasons.size === 0,
  };
};
