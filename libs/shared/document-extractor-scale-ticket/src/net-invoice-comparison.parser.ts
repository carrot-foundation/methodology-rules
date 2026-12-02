import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  calculateMatchScore,
  createHighConfidenceField,
  type DocumentParser,
  type ExtractionOutput,
  finalizeExtraction,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import {
  readWholeKilograms,
  type WeightReading,
} from './scale-ticket-weight.helpers';

const ENTRY_HEADER = /^entrada$/im;
const EXIT_HEADER = /^saida$/im;
const COMPARISON_HEADER = /^peso liquido\s*\(comparar com a nf\)$/im;
const INVOICE_LABEL = /^peso da nf\b|^diferenca de origem\b/i;
const WEIGHING_LABEL = /^peso(?: \(kg\)|\(kg\))? ?:/i;
const NET_LABEL = /^peso liquido\b(?: \(kg\)|\(kg\))? ?:?/i;

const readPrintedNetCandidates = (lines: string[]): WeightReading[] => {
  const index = lines.findIndex((line) => NET_LABEL.test(line));

  if (index === -1) {
    return [];
  }

  return lines
    .slice(Math.max(0, index - 1), index + 2)
    .map((line) => readWholeKilograms(line.replace(NET_LABEL, '')))
    .filter((reading) => reading !== undefined);
};

const readWeighingSection = (lines: string[]): WeightReading[] =>
  lines
    .map((line) => readWholeKilograms(line.replace(WEIGHING_LABEL, '')))
    .filter((reading) => reading !== undefined)
    .filter((reading) => reading.valueInKg > 0);

const readNetWeight = (text: string): undefined | WeightReading => {
  const lines = text
    .split('\n')
    .map((line) => line.trim().replaceAll(/\s+/g, ' '));
  const entry = lines.findIndex((line) => ENTRY_HEADER.test(line));
  const exit = lines.findIndex(
    (line, index) => index > entry && EXIT_HEADER.test(line),
  );
  const comparison = lines.findIndex(
    (line, index) => index > exit && COMPARISON_HEADER.test(line),
  );

  if (entry === -1 || exit === -1 || comparison === -1) {
    return undefined;
  }

  const invoice = lines.findIndex(
    (line, index) => index > comparison && INVOICE_LABEL.test(line),
  );

  if (invoice === -1) {
    return undefined;
  }

  // Textract can skip the weight label or insert another line beside it.
  // The section boundaries and printed net still constrain the reading.
  const entryWeights = readWeighingSection(lines.slice(entry + 1, exit));
  const exitWeights = readWeighingSection(lines.slice(exit + 1, comparison));
  const netWeights = readPrintedNetCandidates(
    lines.slice(comparison + 1, invoice),
  );
  const corroboratedWeights = new Map<number, WeightReading>();

  for (const net of netWeights) {
    if (
      net.valueInKg > 0 &&
      entryWeights.some((entryWeight) =>
        exitWeights.some(
          (exitWeight) =>
            Math.abs(entryWeight.valueInKg - exitWeight.valueInKg) ===
            net.valueInKg,
        ),
      )
    ) {
      corroboratedWeights.set(net.valueInKg, net);
    }
  }

  return corroboratedWeights.size === 1
    ? corroboratedWeights.values().next().value
    : undefined;
};

export class ScaleTicketNetInvoiceComparisonParser implements DocumentParser<ScaleTicketExtractedData> {
  readonly documentType = 'scaleTicket';
  readonly layoutId = 'net-invoice-comparison';
  readonly textractMode = 'detect';

  getMatchScore({ rawText }: TextExtractionResult): number {
    const text = stripAccents(rawText);

    return COMPARISON_HEADER.test(text)
      ? calculateMatchScore(text, [
          COMPARISON_HEADER,
          ENTRY_HEADER,
          EXIT_HEADER,
        ])
      : 0;
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { rawText } = extractionResult;
    const weight = readNetWeight(stripAccents(rawText));
    const netWeight = weight
      ? createHighConfidenceField(
          { unit: 'kg', value: weight.valueInKg },
          weight.rawMatch,
        )
      : undefined;

    return finalizeExtraction<ScaleTicketExtractedData>({
      allFields: ['netWeight'],
      confidenceFields: [netWeight],
      documentType: this.documentType,
      matchScore: this.getMatchScore(extractionResult),
      partialData: netWeight ? { netWeight } : {},
      rawText,
    });
  }
}

registerParser(
  'scaleTicket',
  'net-invoice-comparison',
  ScaleTicketNetInvoiceComparisonParser,
);
