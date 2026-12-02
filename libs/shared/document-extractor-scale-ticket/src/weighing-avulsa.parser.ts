import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  blocksByPage,
  createHighConfidenceField,
  type DocumentParser,
  type ExtractionOutput,
  finalizeExtraction,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import { readWeighingTicketWeight } from './weighing-ticket-weight.helpers';

const TITLE = /^pesagem avulsa$/im;
const TABLE_HEADER = /^pesagem$/im;
const NET_LABEL = /^peso liquido$/im;
const INVOICE_LABEL = /^peso da n\.f\.$/im;
const DATE_TIME = /^\d\d\/\d\d\/\d{4} \d\d:\d\d/;
const WEIGHT_OBSERVATION = /^\d[\d.,]* ?(?:kg)?$/i;

const isAvulsaTicket = (text: string): boolean =>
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

  const matchesRow = ({ label, value }: WeightRow, side: number): boolean =>
    label.boundingBox !== undefined &&
    value.boundingBox !== undefined &&
    Math.abs(row(value.boundingBox) - row(label.boundingBox)) <
      Math.abs(gap) / 2 &&
    side * direction * (column(value.boundingBox) - column(label.boundingBox)) >
      0;

  // The weight column precedes the dates. The printed net follows its label.
  return matchesRow(first, -1) && matchesRow(second, -1) && matchesRow(net, 1);
};

const readRowWeight = ({ value }: WeightRow) =>
  readWeighingTicketWeight(value.text, value.confidence);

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

  if (
    boxedLines.length > 0 &&
    !matchesPrintedRows(firstRow!, secondRow!, netRow)
  ) {
    return;
  }

  const first = readRowWeight(firstRow!);
  const second = readRowWeight(secondRow!);
  const printedNet = readRowWeight(netRow);

  return first &&
    second &&
    printedNet &&
    first.valueInKg > 0 &&
    second.valueInKg > 0 &&
    printedNet.valueInKg > 0 &&
    Math.abs(first.valueInKg - second.valueInKg) === printedNet.valueInKg
    ? createHighConfidenceField(
        { unit: 'kg', value: printedNet.valueInKg },
        printedNet.rawMatch,
      )
    : undefined;
};

export class ScaleTicketPesagemAvulsaParser implements DocumentParser<ScaleTicketExtractedData> {
  readonly documentType = 'scaleTicket';
  readonly layoutId = 'pesagem-avulsa';
  readonly textractMode = 'detect';

  getMatchScore({ blocks, rawText }: TextExtractionResult): number {
    return Number(
      blocksByPage(blocks).length === 1 &&
        isAvulsaTicket(stripAccents(rawText)),
    );
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { blocks, rawText } = extractionResult;
    const matchScore = this.getMatchScore(extractionResult);
    const netWeight =
      matchScore > 0 ? readNetWeight(stripAccents(rawText), blocks) : undefined;

    return finalizeExtraction<ScaleTicketExtractedData>({
      allFields: ['netWeight'],
      confidenceFields: [netWeight],
      documentType: this.documentType,
      matchScore,
      partialData: netWeight ? { netWeight } : {},
      rawText,
    });
  }
}

registerParser('scaleTicket', 'pesagem-avulsa', ScaleTicketPesagemAvulsaParser);
