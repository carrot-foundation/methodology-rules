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

import {
  findInvoiceComparisonSections,
  INVOICE_COMPARISON_WEIGHING_LABEL,
} from './net-invoice-comparison.layout';
import {
  readWholeKilograms,
  type WeightReading,
} from './scale-ticket-weight.helpers';

const NET_LABEL = /^peso liquido\b(?: \(kg\)|\(kg\))? ?:?/i;

const readUniqueWeight = (lines: string[]): undefined | WeightReading => {
  const readings = lines
    .map((line) => readWholeKilograms(line))
    .filter((reading) => reading !== undefined);

  return readings.length === 1 ? readings[0] : undefined;
};

const readPrintedNet = (lines: string[]): undefined | WeightReading => {
  const index = lines.findIndex((line) => NET_LABEL.test(line));

  if (
    index === -1 ||
    lines.findLastIndex((line) => NET_LABEL.test(line)) !== index
  ) {
    return undefined;
  }

  const inline = lines.at(index)!.replace(NET_LABEL, '').trim();

  return inline
    ? readWholeKilograms(inline)
    : readUniqueWeight(lines.slice(Math.max(0, index - 1), index + 2));
};

const readWeighingSection = (lines: string[]): undefined | WeightReading => {
  const inline = lines
    .filter((line) => INVOICE_COMPARISON_WEIGHING_LABEL.test(line))
    .map((line) => line.replace(INVOICE_COMPARISON_WEIGHING_LABEL, '').trim())
    .filter((text) => text.length > 0);

  // An unlabeled number can be a detached invoice identifier. Only
  // fall back to unlabeled text when the section contains one reading.
  if (inline.length === 0) {
    return readUniqueWeight(lines);
  }

  return inline.length === 1 ? readWholeKilograms(inline[0]!) : undefined;
};

const readNetWeight = (
  entryLines: string[],
  exitLines: string[],
  netLines: string[],
) => {
  const entry = readWeighingSection(entryLines);
  const exit = readWeighingSection(exitLines);
  const net = readPrintedNet(netLines);

  return entry &&
    exit &&
    net &&
    entry.valueInKg > 0 &&
    exit.valueInKg > 0 &&
    net.valueInKg > 0 &&
    Math.abs(entry.valueInKg - exit.valueInKg) === net.valueInKg
    ? createHighConfidenceField(
        { unit: 'kg', value: net.valueInKg },
        net.rawMatch,
      )
    : undefined;
};

export class ScaleTicketNetInvoiceComparisonParser implements DocumentParser<ScaleTicketExtractedData> {
  readonly documentType = 'scaleTicket';
  readonly layoutId = 'net-invoice-comparison';
  readonly textractMode = 'detect';

  getMatchScore({ rawText }: TextExtractionResult): number {
    return Number(
      findInvoiceComparisonSections(stripAccents(rawText)) !== undefined,
    );
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { blocks, rawText } = extractionResult;
    const sections = findInvoiceComparisonSections(stripAccents(rawText));
    const netWeight =
      sections &&
      !sections.hasRepeatedSection &&
      blocksByPage(blocks).length === 1
        ? readNetWeight(
            sections.entryLines,
            sections.exitLines,
            sections.netLines,
          )
        : undefined;

    return finalizeExtraction<ScaleTicketExtractedData>({
      allFields: ['netWeight'],
      confidenceFields: [netWeight],
      documentType: this.documentType,
      matchScore: Number(sections !== undefined),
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
