import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';
import type { NonEmptyString } from '@carrot-fndn/shared/types';

import {
  calculateMatchScore,
  createHighConfidenceField,
  type DocumentParser,
  extractFieldWithLabelFallback,
  type ExtractionOutput,
  finalizeExtraction,
  parseBrazilianNumber,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import type {
  ScaleTicketExtractedData,
  TransporterData,
  WeightData,
} from './scale-ticket.types';

import {
  hasDuplicateLayout1Headings,
  readPositionedLayout1Net,
} from './layout-1-geometry';
import { findPositionedInvoiceComparison } from './net-invoice-comparison.geometry';
import { findInvoiceComparisonLayout } from './net-invoice-comparison.layout';
import { hasDispatchAndWeighingTickets } from './ticket-layout-signatures';
import { ticketLines } from './ticket-line-geometry';

const LAYOUT_1_PATTERNS = {
  finalDateTime: /Data \/ Hora:\s*(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})/,
  finalWeight: /Pesagem Final:\s*([\d.,]+)\s*(kg)/i,
  initialDateTime: /Data \/ Hora:\s*(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})/,
  initialWeight: /Pesagem Inicial:\s*([\d.,]+)\s*(kg)/i,
  netWeight: /Peso Liquido:\s*([\d.,]+)\s*(kg)/i,
  ticketNumber: /Ticket de pesagem\s+(\d+)/i,
  // eslint-disable-next-line sonarjs/slow-regex
  transporter: /Transportadora:\s*(\d+)\s*-?\s*([\s\S]+?)(?=Peso|$)/i,
  vehiclePlate: /Placa Veiculo\s+([A-Z0-9]+)/i,
} as const;

const SIGNATURE_PATTERNS = [
  /Ticket de pesagem/i,
  /Peso Liquido:/i,
  /Pesagem/i,
  /kg/i,
];

const LABEL_PATTERNS = {
  ticketNumber: /Ticket de pesagem/i,
  vehiclePlate: /Placa Veiculo/i,
} as const;

const ALL_FIELDS = [
  'netWeight',
  'ticketNumber',
  'vehiclePlate',
  'transporter',
  'initialWeight',
  'finalWeight',
] as const;

const parseDate = (
  dateString: string,
  timeString: string,
): Date | undefined => {
  const [day, month, year] = dateString.split('/');
  const [hours, minutes] = timeString.split(':');

  // v8 ignore next -- defensive check; regex ensures valid format
  if (!day || !month || !year || !hours || !minutes) {
    return undefined;
  }

  const dayNumber = Number(day);
  const monthIndex = Number(month) - 1;
  const fullYear = Number(year);
  const hourNumber = Number(hours);
  const minuteNumber = Number(minutes);
  if (hourNumber > 23 || minuteNumber > 59) {
    return undefined;
  }

  const date = new Date(
    fullYear,
    monthIndex,
    dayNumber,
    hourNumber,
    minuteNumber,
  );

  return date.getFullYear() === fullYear &&
    date.getMonth() === monthIndex &&
    date.getDate() === dayNumber
    ? date
    : undefined;
};

const extractTimestamp = (
  text: string,
  anchorPattern: RegExp,
  dateTimePattern: RegExp,
): Date | undefined => {
  const anchorMatch = anchorPattern.exec(text);

  // v8 ignore next -- defensive check; called after weight pattern matched
  if (!anchorMatch?.[0]) {
    return undefined;
  }

  const textAfterAnchor = text.slice(anchorMatch.index);
  const dateTimeMatch = dateTimePattern.exec(textAfterAnchor);

  if (!dateTimeMatch?.[1] || !dateTimeMatch[2]) {
    return undefined;
  }

  return parseDate(dateTimeMatch[1], dateTimeMatch[2]);
};

const BRAZILIAN_WEIGHT_TOKEN = /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/;

const parseWeightToken = (token: string): number | undefined =>
  BRAZILIAN_WEIGHT_TOKEN.test(token) ? parseBrazilianNumber(token) : undefined;

const extractWeightWithTimestamp = (
  text: string,
  weightPattern: RegExp,
  dateTimePattern: RegExp,
): undefined | { rawMatch: string; value: WeightData } => {
  const weightMatch = weightPattern.exec(text);

  if (!weightMatch?.[1] || !weightMatch[2]) {
    return undefined;
  }

  const numericValue = parseWeightToken(weightMatch[1]);

  if (numericValue === undefined) {
    return undefined;
  }

  const timestamp = extractTimestamp(text, weightPattern, dateTimePattern);
  const value: WeightData = {
    unit: weightMatch[2],
    value: numericValue,
  };

  if (timestamp) {
    value.timestamp = timestamp;
  }

  return { rawMatch: weightMatch[0], value };
};

const extractNetWeight = (
  text: string,
): undefined | { rawMatch: string; value: WeightData } => {
  const match = LAYOUT_1_PATTERNS.netWeight.exec(text);

  if (!match?.[1] || !match[2]) {
    return undefined;
  }

  const numericValue = parseWeightToken(match[1]);

  if (numericValue === undefined) {
    return undefined;
  }

  return {
    rawMatch: match[0],
    value: {
      unit: match[2],
      value: numericValue,
    },
  };
};

const extractTransporter = (
  text: string,
): undefined | { rawMatch: string; value: TransporterData } => {
  const match = LAYOUT_1_PATTERNS.transporter.exec(text);

  if (!match?.[1] || !match[2]) {
    return undefined;
  }

  const rawName = match[2].trim();
  const name = rawName.split('\n')[0]?.trim();

  if (!name) {
    return undefined;
  }

  return {
    rawMatch: match[0],
    value: {
      code: match[1],
      name,
    },
  };
};

export class ScaleTicketLayout1Parser implements DocumentParser<ScaleTicketExtractedData> {
  readonly documentType = 'scaleTicket' as const;
  readonly layoutId = 'layout-1' as NonEmptyString;
  readonly textractMode = 'detect' as const;

  getMatchScore(extractionResult: TextExtractionResult): number {
    const text = stripAccents(extractionResult.rawText);

    // Both forms can have a ticket heading and a kilogram net label.
    // Give the more specific form its own reconciliation path.
    if (
      findInvoiceComparisonLayout(text) ||
      findPositionedInvoiceComparison(extractionResult) ||
      hasDispatchAndWeighingTickets(ticketLines(extractionResult))
    ) {
      return 0;
    }

    return readPositionedLayout1Net(extractionResult)
      ? 1
      : calculateMatchScore(text, SIGNATURE_PATTERNS);
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<ScaleTicketExtractedData> {
    const { rawText } = extractionResult;
    const text = stripAccents(rawText);
    const matchScore = this.getMatchScore(extractionResult);

    const netWeightExtracted =
      matchScore > 0 && !hasDuplicateLayout1Headings(extractionResult)
        ? extractNetWeight(text)
        : undefined;
    const transporterExtracted = extractTransporter(text);
    const initialWeightExtracted = extractWeightWithTimestamp(
      text,
      LAYOUT_1_PATTERNS.initialWeight,
      LAYOUT_1_PATTERNS.initialDateTime,
    );
    const finalWeightExtracted = extractWeightWithTimestamp(
      text,
      LAYOUT_1_PATTERNS.finalWeight,
      LAYOUT_1_PATTERNS.finalDateTime,
    );

    const partialData: Partial<ScaleTicketExtractedData> = {
      documentType: 'scaleTicket',
      rawText,
    };

    if (netWeightExtracted) {
      partialData.netWeight = createHighConfidenceField(
        netWeightExtracted.value,
        netWeightExtracted.rawMatch,
      );
    } else if (matchScore > 0) {
      const netWeight = readPositionedLayout1Net(extractionResult);

      if (netWeight) {
        partialData.netWeight = netWeight;
      }
    }

    const ticketNumber = extractFieldWithLabelFallback(
      text,
      LAYOUT_1_PATTERNS.ticketNumber,
      LABEL_PATTERNS.ticketNumber,
    );

    if (ticketNumber) {
      partialData.ticketNumber = ticketNumber;
    }

    const vehiclePlate = extractFieldWithLabelFallback(
      text,
      LAYOUT_1_PATTERNS.vehiclePlate,
      LABEL_PATTERNS.vehiclePlate,
    );

    if (vehiclePlate) {
      partialData.vehiclePlate = vehiclePlate;
    }

    if (transporterExtracted) {
      partialData.transporter = createHighConfidenceField(
        transporterExtracted.value,
        transporterExtracted.rawMatch,
      );
    }

    if (initialWeightExtracted) {
      partialData.initialWeight = createHighConfidenceField(
        initialWeightExtracted.value,
        initialWeightExtracted.rawMatch,
      );
    }

    if (finalWeightExtracted) {
      partialData.finalWeight = createHighConfidenceField(
        finalWeightExtracted.value,
        finalWeightExtracted.rawMatch,
      );
    }

    return finalizeExtraction<ScaleTicketExtractedData>({
      allFields: [...ALL_FIELDS],
      confidenceFields: [
        partialData.netWeight,
        partialData.ticketNumber,
        partialData.vehiclePlate,
        partialData.transporter,
        partialData.initialWeight,
        partialData.finalWeight,
      ],
      documentType: 'scaleTicket',
      matchScore,
      partialData,
      rawText,
    });
  }
}

registerParser('scaleTicket', 'layout-1', ScaleTicketLayout1Parser);
