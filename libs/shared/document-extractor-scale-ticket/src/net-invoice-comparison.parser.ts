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
  findPositionedInvoiceComparison,
  readPositionedInvoiceNet,
} from './net-invoice-comparison.geometry';
import {
  findInvoiceComparisonLayout,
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

  if (inline) {
    return lines.some((line) => readWholeKilograms(line) !== undefined)
      ? undefined
      : readWholeKilograms(inline);
  }

  const detached = readUniqueWeight(lines);

  return detached &&
    [lines[index + 1], lines[index - 1]].includes(detached.rawMatch)
    ? detached
    : undefined;
};

const readWeighingSection = (lines: string[]): undefined | WeightReading => {
  const labels = lines.filter((line) =>
    INVOICE_COMPARISON_WEIGHING_LABEL.test(line),
  );

  if (labels.length > 1) {
    return undefined;
  }

  const inline = labels[0]
    ?.replace(INVOICE_COMPARISON_WEIGHING_LABEL, '')
    .trim();

  // An unlabeled number can be a detached invoice identifier. Only
  // fall back to unlabeled text when the section contains one reading.
  return inline ? readWholeKilograms(inline) : readUniqueWeight(lines);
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

  getMatchScore(extraction: TextExtractionResult): number {
    return Number(
      findInvoiceComparisonLayout(stripAccents(extraction.rawText)) !==
        undefined || findPositionedInvoiceComparison(extraction) !== undefined,
    );
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { blocks, rawText } = extractionResult;
    const layout = findInvoiceComparisonLayout(stripAccents(rawText));
    const sections = layout?.sections;
    const positioned = findPositionedInvoiceComparison(extractionResult);
    const textNet =
      sections &&
      !sections.hasRepeatedSection &&
      blocksByPage(blocks).length === 1
        ? readNetWeight(
            sections.entryLines,
            sections.exitLines,
            sections.netLines,
          )
        : undefined;

    const positionedNet =
      positioned && !textNet ? readPositionedInvoiceNet(positioned) : undefined;
    const netWeight =
      textNet ??
      (positionedNet && 'netWeight' in positionedNet
        ? positionedNet.netWeight
        : undefined);

    return finalizeExtraction<ScaleTicketExtractedData>({
      allFields: ['netWeight'],
      confidenceFields: [netWeight],
      documentType: this.documentType,
      matchScore: Number(layout !== undefined || positioned !== undefined),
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
