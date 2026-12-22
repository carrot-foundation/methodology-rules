import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';
import type { NonEmptyString } from '@carrot-fndn/shared/types';

import {
  calculateMatchScore,
  createHighConfidenceField,
  type DocumentParser,
  extractAllStringFields,
  type ExtractionOutput,
  extractStringField,
  parseBrazilianNumber,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import {
  createExtractedWasteTypeEntry,
  extractHaulerFields,
  extractMtrDates,
  extractMtrEntityWithAddress,
  finalizeMtrExtraction,
  getMtrExtractionConfidence,
  MTR_DEFAULT_PATTERNS,
  MTR_DEFAULT_SECTION_PATTERNS,
} from './mtr-shared.helpers';
import {
  type MtrExtractedData,
  type WasteTypeEntryData,
} from './transport-manifest.types';

const MTR_PATTERNS = { ...MTR_DEFAULT_PATTERNS } as const;
const SECTION_PATTERNS = { ...MTR_DEFAULT_SECTION_PATTERNS } as const;

const BEFORE_TAX_LABEL = /^(?:(?!\b(?:CPF|CNPJ)\b)[\s\S])*?\b/;
const TAX_LABEL = /(?:CPF\s*\/\s*CNPJ|CNPJ\s*\/\s*CPF|CNPJ)[\s:/]*/;
const CNPJ = /\d{2}[.,]?\s*\d{3}[.,]?\s*\d{3}\/?\s*\d{4}-?\s*\d{2}/;
const CPF = /\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2}/;
const GENERATOR_TAX_ID = new RegExp(
  String.raw`${BEFORE_TAX_LABEL.source}${TAX_LABEL.source}(${CNPJ.source}|${CPF.source})(?=\s|$)`,
  'i',
);

const SIGNATURE_PATTERNS = [
  /MTR/i,
  /Manifesto\s*de\s*Transporte/i,
  /Gerador/i,
  /Transportador/i,
  /Destinatario|Destinador/i,
  /IBAMA/i,
  /Residuo/i,
  /Tipo\s*(?:de\s*)?Residuo/i,
];

const ALL_SECTION_PATTERNS = Object.values(SECTION_PATTERNS);
const GENERATOR_BOUNDARIES = [
  ...ALL_SECTION_PATTERNS,
  /^\s*(?:Nome do )?Responsavel(?: Tecnico)?\s*(?::|$)/i,
  /^\s*(?:Identificacao do )?(?:Transportador|Destinador|Destinatario|Receptor)\s*:/i,
];

export class MtrSinirParser implements DocumentParser<MtrExtractedData> {
  readonly documentType = 'transportManifest' as const;
  readonly getExtractionConfidence = getMtrExtractionConfidence;
  readonly layoutId = 'mtr-sinir' as NonEmptyString;
  readonly textractMode = 'detect' as const;

  getMatchScore(extractionResult: TextExtractionResult): number {
    return calculateMatchScore(
      stripAccents(extractionResult.rawText),
      SIGNATURE_PATTERNS,
    );
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<MtrExtractedData> {
    const { rawText } = extractionResult;
    const text = stripAccents(rawText);
    const matchScore = this.getMatchScore(extractionResult);

    const partialData: Partial<MtrExtractedData> = {
      documentType: 'transportManifest',
      rawText,
    };

    const documentNumberExtracted = extractStringField(
      text,
      MTR_PATTERNS.documentNumber,
    );

    if (documentNumberExtracted) {
      partialData.documentNumber = createHighConfidenceField(
        documentNumberExtracted.value,
        documentNumberExtracted.rawMatch,
      );
    }

    extractMtrDates(text, extractionResult.blocks, partialData);

    partialData.generator = extractMtrEntityWithAddress(
      text,
      SECTION_PATTERNS.generator,
      GENERATOR_BOUNDARIES,
      GENERATOR_TAX_ID,
    );

    partialData.hauler = extractMtrEntityWithAddress(
      text,
      SECTION_PATTERNS.hauler,
      ALL_SECTION_PATTERNS,
      MTR_PATTERNS.brazilianTaxId,
    );

    partialData.receiver = extractMtrEntityWithAddress(
      text,
      SECTION_PATTERNS.receiver,
      ALL_SECTION_PATTERNS,
      MTR_PATTERNS.brazilianTaxId,
    );

    extractHaulerFields(text, partialData);

    const wasteTypeMatches = extractAllStringFields(
      text,
      MTR_PATTERNS.wasteType,
    );
    const wasteClassificationExtracted = extractStringField(
      text,
      MTR_PATTERNS.wasteClassification,
    );
    const wasteQuantityExtracted = extractStringField(
      text,
      MTR_PATTERNS.wasteQuantity,
    );
    const wasteQuantity = wasteQuantityExtracted
      ? parseBrazilianNumber(wasteQuantityExtracted.value)
      : undefined;

    if (wasteTypeMatches.length > 0) {
      const entries: WasteTypeEntryData[] = wasteTypeMatches.map((m) => {
        const entry: WasteTypeEntryData = { description: m.value };

        if (wasteClassificationExtracted) {
          entry.classification = wasteClassificationExtracted.value;
        }

        if (wasteQuantity !== undefined) {
          entry.quantity = wasteQuantity;
        }

        return entry;
      });

      partialData.wasteTypes = entries.map((entry) =>
        createExtractedWasteTypeEntry(entry),
      );
    }

    return finalizeMtrExtraction(partialData, matchScore, rawText);
  }
}

registerParser('transportManifest', 'mtr-sinir', MtrSinirParser);
