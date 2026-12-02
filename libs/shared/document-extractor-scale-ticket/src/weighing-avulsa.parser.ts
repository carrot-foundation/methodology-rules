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
const WEIGHT_OBSERVATION = /^\d[\d.]* ?(?:kg)?$/i;

const isAvulsaTicket = (text: string): boolean =>
  TITLE.test(text) && TABLE_HEADER.test(text) && INVOICE_LABEL.test(text);

const readNetWeight = (text: string) => {
  const lines = text.split('\n').map((line) => line.trim());
  const title = lines.findIndex((line) => TITLE.test(line));
  const table = lines.findIndex((line) => TABLE_HEADER.test(line));
  const net = lines.findIndex((line) => NET_LABEL.test(line));
  const invoice = lines.findIndex((line) => INVOICE_LABEL.test(line));

  if (
    table <= title ||
    net <= table ||
    invoice <= net ||
    lines.findLastIndex((line) => TITLE.test(line)) !== title ||
    lines.findLastIndex((line) => TABLE_HEADER.test(line)) !== table ||
    lines.findLastIndex((line) => NET_LABEL.test(line)) !== net
  ) {
    return;
  }

  const tableLines = lines.slice(table + 1, net);
  const datedReadings = tableLines.flatMap((line, index) =>
    DATE_TIME.test(line) ? [tableLines.at(Math.max(0, index - 1))!] : [],
  );
  const netLines = lines
    .slice(net + 1, invoice)
    .filter((line) => WEIGHT_OBSERVATION.test(line));
  if (datedReadings.length !== 2 || netLines.length !== 1) {
    return;
  }

  const first = readWeighingTicketWeight(datedReadings[0]!);
  const second = readWeighingTicketWeight(datedReadings[1]!);
  const printedNet = readWeighingTicketWeight(netLines[0]!);

  // Each weighing has a timestamp immediately after its weight. Invoice
  // numbers and the negative difference are outside the net section.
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

  getMatchScore({ rawText }: TextExtractionResult): number {
    return Number(isAvulsaTicket(stripAccents(rawText)));
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { blocks, rawText } = extractionResult;
    const text = stripAccents(rawText);
    const matches = isAvulsaTicket(text);
    const netWeight =
      matches && blocksByPage(blocks).length === 1
        ? readNetWeight(text)
        : undefined;

    return finalizeExtraction<ScaleTicketExtractedData>({
      allFields: ['netWeight'],
      confidenceFields: [netWeight],
      documentType: this.documentType,
      matchScore: Number(matches),
      partialData: netWeight ? { netWeight } : {},
      rawText,
    });
  }
}

registerParser('scaleTicket', 'pesagem-avulsa', ScaleTicketPesagemAvulsaParser);
