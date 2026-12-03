import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  blocksByPage,
  type DocumentParser,
  type ExtractionOutput,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import { readSkewedStandaloneNet } from './standalone-weighing-geometry';
import {
  corroborateWeighingTicketNet,
  finalizeWeighingTicket,
  readWeighingTicketWeight,
} from './weighing-ticket-weight.helpers';

const TITLE = /^pesagem avulsa$/im;
const TABLE_HEADER = /^pesagem$/im;
const NET_LABEL = /^peso liquido$/im;
const INVOICE_LABEL = /^peso da n\.f\.$/im;
const DATE_TIME = /^\d\d\/\d\d\/\d{4} \d\d:\d\d/;
const WEIGHT_OBSERVATION = /^\d[\d.,]* ?(?:kg)?$/i;
const SHORT_BARE_NUMBER = /^\d{1,2}$/;

const isStandaloneWeighingTicket = (text: string): boolean =>
  TITLE.test(text) && TABLE_HEADER.test(text) && INVOICE_LABEL.test(text);

type BoundingBox = NonNullable<TextBlock['boundingBox']>;
interface ReadingLine {
  boundingBox?: BoundingBox;
  confidence?: number;
  text: string;
}

type TextBlock = TextExtractionResult['blocks'][number];

interface WeightRow {
  label: ReadingLine;
  value: ReadingLine;
}

const matchesPrintedRows = (
  first: WeightRow,
  second: WeightRow,
  net: WeightRow,
  tableLines: ReadingLine[],
): boolean => {
  const firstDate = first.label.boundingBox;
  const secondDate = second.label.boundingBox;

  if (!firstDate || !secondDate) {
    return false;
  }

  const upright = firstDate.width >= firstDate.height;
  const row = (box: BoundingBox): number =>
    upright ? box.top + box.height / 2 : box.left + box.width / 2;
  const column = (box: BoundingBox): number =>
    upright ? box.left + box.width / 2 : -(box.top + box.height / 2);
  const gap = row(secondDate) - row(firstDate);
  const direction = Math.sign(gap);

  const matchesRow = (
    label: BoundingBox,
    value: BoundingBox,
    side: number,
  ): boolean =>
    Math.abs(row(value) - row(label)) < Math.abs(gap) / 2 &&
    side * direction * (column(value) - column(label)) > 0;
  const firstWeight = first.value.boundingBox;
  const secondWeight = second.value.boundingBox;

  if (!firstWeight || !secondWeight) {
    return false;
  }

  const weightColumnDistance = Math.max(
    Math.abs(column(firstDate) - column(firstWeight)),
    Math.abs(column(secondDate) - column(secondWeight)),
  );
  const hasUniqueWeight = (
    label: BoundingBox,
    value: ReadingLine,
    weightBox: BoundingBox,
  ): boolean => {
    if (!matchesRow(label, weightBox, -1)) {
      return false;
    }

    const weightColumn = column(weightBox);

    // Use both rows to locate short bare numbers that could be ordinals.
    // Other weight observations compete anywhere before the date in this row.
    return !tableLines.some((candidate) => {
      const box = candidate.boundingBox;

      return (
        candidate !== value &&
        box !== undefined &&
        WEIGHT_OBSERVATION.test(candidate.text) &&
        matchesRow(label, box, -1) &&
        (!SHORT_BARE_NUMBER.test(candidate.text) ||
          Math.abs(column(box) - weightColumn) < weightColumnDistance)
      );
    });
  };

  const netLabel = net.label.boundingBox;
  const netWeight = net.value.boundingBox;

  return (
    hasUniqueWeight(firstDate, first.value, firstWeight) &&
    hasUniqueWeight(secondDate, second.value, secondWeight) &&
    netLabel !== undefined &&
    netWeight !== undefined &&
    matchesRow(netLabel, netWeight, 1)
  );
};

const readRowWeight = ({ value }: WeightRow, boxed: boolean) =>
  readWeighingTicketWeight(
    value.text,
    boxed ? (value.confidence ?? 0) : undefined,
  );

const readNetWeight = (text: string, blocks: TextBlock[]) => {
  const boxedLines: ReadingLine[] = blocks.flatMap((block) =>
    block.blockType === 'LINE' && block.text
      ? [{ ...block, text: stripAccents(block.text).trim() }]
      : [],
  );
  const lines: ReadingLine[] =
    boxedLines.length > 0
      ? boxedLines
      : text.split('\n').map((line) => ({ text: line.trim() }));
  const title = lines.findIndex((line) => TITLE.test(line.text));
  const table = lines.findIndex((line) => TABLE_HEADER.test(line.text));
  const net = lines.findIndex((line) => NET_LABEL.test(line.text));
  const invoice = lines.findIndex((line) => INVOICE_LABEL.test(line.text));

  if (
    table <= title ||
    net <= table ||
    invoice <= net ||
    lines.findLastIndex((line) => TITLE.test(line.text)) !== title ||
    lines.findLastIndex((line) => TABLE_HEADER.test(line.text)) !== table ||
    lines.findLastIndex((line) => NET_LABEL.test(line.text)) !== net
  ) {
    return;
  }

  const tableLines = lines.slice(table + 1, net);
  const datedReadings = tableLines.flatMap((line, index) =>
    DATE_TIME.test(line.text)
      ? [{ label: line, value: tableLines.at(Math.max(0, index - 1))! }]
      : [],
  );
  const netLines = lines.slice(net + 1, invoice);
  const netValues = netLines.filter((line) =>
    WEIGHT_OBSERVATION.test(line.text),
  );

  if (
    datedReadings.length !== 2 ||
    netValues.length !== 1 ||
    netLines[0] !== netValues[0]
  ) {
    return;
  }

  const [firstRow, secondRow] = datedReadings;
  const netRow = { label: lines.at(net)!, value: netValues[0]! };

  const boxed = boxedLines.length > 0;

  if (boxed && !matchesPrintedRows(firstRow!, secondRow!, netRow, tableLines)) {
    return;
  }

  return corroborateWeighingTicketNet(
    readRowWeight(firstRow!, boxed),
    readRowWeight(secondRow!, boxed),
    readRowWeight(netRow, boxed),
    true,
  );
};

export class ScaleTicketStandaloneWeighingParser implements DocumentParser<ScaleTicketExtractedData> {
  readonly documentType = 'scaleTicket';
  readonly layoutId = 'standalone-weighing';
  readonly textractMode = 'detect';

  getMatchScore({ blocks, rawText }: TextExtractionResult): number {
    return Number(
      blocksByPage(blocks).length === 1 &&
        isStandaloneWeighingTicket(stripAccents(rawText)),
    );
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { blocks, rawText } = extractionResult;
    const matchScore = this.getMatchScore(extractionResult);
    const reading =
      matchScore > 0
        ? (readNetWeight(stripAccents(rawText), blocks) ??
          readSkewedStandaloneNet(extractionResult))
        : undefined;

    return finalizeWeighingTicket(rawText, matchScore, reading);
  }
}

registerParser(
  'scaleTicket',
  'standalone-weighing',
  ScaleTicketStandaloneWeighingParser,
);
