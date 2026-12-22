import type {
  HeaderColumnDefinition,
  TableColumnConfig,
  TextExtractionResult,
} from '@carrot-fndn/shared/text-extractor';
import type { NonEmptyString } from '@carrot-fndn/shared/types';

import {
  calculateMatchScore,
  createHighConfidenceField,
  type DocumentParser,
  type ExtractionOutput,
  extractSection,
  extractStringField,
  parseBrazilianNumber,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';
import {
  detectTableColumns,
  extractTableFromBlocks,
  normalizeMultiPageBlocks,
} from '@carrot-fndn/shared/text-extractor';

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

const MTR_PATTERNS = {
  ...MTR_DEFAULT_PATTERNS,
  // eslint-disable-next-line sonarjs/slow-regex
  documentNumber: /MTR\s*(?:n[°º])?\s*(\d{10})\b/i,
} as const;
const SECTION_PATTERNS = { ...MTR_DEFAULT_SECTION_PATTERNS } as const;

const SIGNATURE_PATTERNS = [
  /MTR/i,
  /Manifesto\s*de\s*Transporte\s*de\s*Residuos/i,
  /Fundacao\s+Estadual|Secretaria\s+de\s+Estado|Meio\s+Ambiente\s+do\s+Estado\s+de\s+Santa\s+Catarina/i,
  /Gerador/i,
  /Transportador/i,
  /Destinatario|Destinador/i,
  /Tecnologia/i,
  /Residuo/i,
];

const ALL_SECTION_PATTERNS = Object.values(SECTION_PATTERNS);

const TAX_ID_LABEL_PATTERN = /\b(?:CPF\s*\/\s*)?CNPJ\b/i;

const LABELED_CPF_PATTERN =
  /\bCPF\/CNPJ[ \t]*:\s*(\d{3}[.,]\d{3}[.,]\d{3}-\d{2})(?![\d./-])/i;

const extractSinfatEntity = (text: string, sectionPattern: RegExp) => {
  const entity = extractMtrEntityWithAddress(
    text,
    sectionPattern,
    ALL_SECTION_PATTERNS,
    MTR_PATTERNS.brazilianTaxId,
  );

  if (entity.taxId.confidence === 'high') {
    return entity;
  }

  const section = extractSection(text, sectionPattern, ALL_SECTION_PATTERNS);
  const cpf = section === undefined ? null : LABELED_CPF_PATTERN.exec(section);

  // A CPF under a later label belongs to someone else printed in the section.
  if (
    section === undefined ||
    cpf === null ||
    section.search(TAX_ID_LABEL_PATTERN) !== cpf.index
  ) {
    return entity;
  }

  // SINFAT prints the name before the tax ID. Keep later address fields out
  // of the name scan and keep a wrapped tax ID with its label.
  const taxIdField = cpf[0].replaceAll(/\s+/g, ' ');
  const identityFields = `${section.slice(0, cpf.index)}\n${taxIdField}`;

  return extractMtrEntityWithAddress(
    identityFields,
    sectionPattern,
    ALL_SECTION_PATTERNS,
    LABELED_CPF_PATTERN,
    section,
  );
};

type SinfatWasteColumn =
  | 'classification'
  | 'description'
  | 'packaging'
  | 'physicalState'
  | 'quantity'
  | 'technology'
  | 'unit';

const SINFAT_HEADER_DEFS: [
  HeaderColumnDefinition<SinfatWasteColumn>,
  ...Array<HeaderColumnDefinition<SinfatWasteColumn>>,
] = [
  { headerPattern: /^Item.*IBAMA/i, name: 'description' },
  { headerPattern: /^Estado\s+F[ií]sico$/i, name: 'physicalState' },
  { headerPattern: /^Classe$/i, name: 'classification' },
  { headerPattern: /^Acondicionamento$/i, name: 'packaging' },
  { headerPattern: /^Qtde$/i, name: 'quantity' },
  { headerPattern: /^Unidade$/i, name: 'unit' },
  { headerPattern: /^Tecnologia$/i, name: 'technology' },
];

const SINFAT_ANCHOR_COLUMN: SinfatWasteColumn = 'description';

const SINFAT_WASTE_CODE_PATTERN = /\b(\d{6})\b[\s.,\-–]*([\s\S]+)/;

// eslint-disable-next-line sonarjs/slow-regex
const SINFAT_WASTE_ITEM_PATTERN = /\d+\.\s+(\d{6})\s+(.+)/g;

const INTERNAL_ID_PATTERN =
  /^(?:ID Interno|Identificacao Interna) do (?:Gerador|Destinador)\b/i;

const isInternalId = (description: string): boolean =>
  INTERNAL_ID_PATTERN.test(
    stripAccents(description)
      .trim()
      .replaceAll(/\s+/g, ' ')
      .replace(/^\d+ /, ''),
  );

const RECEIPT_REMARKS_PATTERN = /^Observa..o\s+do\s+Recebimento/i;

type TextBlock = TextExtractionResult['blocks'][number];

const findReceiptRemarksTop = (
  blocks: readonly TextBlock[],
  headerTop: number,
): number | undefined =>
  blocks.find(
    (block) =>
      block.blockType === 'LINE' &&
      block.boundingBox !== undefined &&
      block.boundingBox.top > headerTop &&
      RECEIPT_REMARKS_PATTERN.test(block.text ?? ''),
  )?.boundingBox!.top;

// SINFAT prints five decimals, so a dot before the last five digits is a misread decimal comma.
const MISREAD_DECIMAL_COMMA_PATTERN = /\.(\d{5})$/;

const parseSinfatQuantity = (value: string): number | undefined =>
  parseBrazilianNumber(
    value.trim().replace(MISREAD_DECIMAL_COMMA_PATTERN, ',$1'),
  );

// eslint-disable-next-line sonarjs/slow-regex
const TRAILING_ITEM_MARKER_PATTERN = /\s*\b\d+\.\s*$/;

const parseSinfatWasteRow = (
  rawDescription: string,
  row: Record<string, string | undefined>,
): WasteTypeEntryData => {
  const codeMatch = SINFAT_WASTE_CODE_PATTERN.exec(rawDescription)!;

  const entry: WasteTypeEntryData = {
    code: codeMatch[1] as string,
    description: (codeMatch[2] as string)
      .replace(TRAILING_ITEM_MARKER_PATTERN, '')
      .trim(),
  };

  if (row['classification']) {
    entry.classification = row['classification'];
  }

  if (row['quantity']) {
    const quantity = parseSinfatQuantity(row['quantity']);

    if (quantity !== undefined) {
      entry.quantity = quantity;
    }
  }

  if (row['unit']) {
    entry.unit = row['unit'];
  }

  return entry;
};

export class MtrSinfatParser implements DocumentParser<MtrExtractedData> {
  readonly documentType = 'transportManifest' as const;
  readonly getExtractionConfidence = getMtrExtractionConfidence;
  readonly layoutId = 'mtr-sinfat' as NonEmptyString;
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

    partialData.generator = extractSinfatEntity(
      text,
      SECTION_PATTERNS.generator,
    );

    partialData.hauler = extractSinfatEntity(text, SECTION_PATTERNS.hauler);

    partialData.receiver = extractMtrEntityWithAddress(
      text,
      SECTION_PATTERNS.receiver,
      ALL_SECTION_PATTERNS,
      MTR_PATTERNS.brazilianTaxId,
    );

    extractHaulerFields(text, partialData);
    this.extractWasteFields(extractionResult, text, partialData);

    return finalizeMtrExtraction(partialData, matchScore, rawText);
  }

  private extractWasteFields(
    extractionResult: TextExtractionResult,
    text: string,
    partialData: Partial<MtrExtractedData>,
  ): void {
    const blocks = normalizeMultiPageBlocks(extractionResult.blocks);
    const detected = detectTableColumns(blocks, SINFAT_HEADER_DEFS);

    if (detected) {
      this.extractWasteFromTable(blocks, detected, partialData);

      return;
    }

    this.extractWasteFromText(text, partialData);
  }

  private extractWasteFromTable(
    blocks: readonly TextBlock[],
    detected: {
      columns: Array<TableColumnConfig<SinfatWasteColumn>>;
      headerTop: number;
    },
    partialData: Partial<MtrExtractedData>,
  ): void {
    const { rows } = extractTableFromBlocks(blocks, {
      anchorColumn: SINFAT_ANCHOR_COLUMN,
      columns: detected.columns as [
        TableColumnConfig<SinfatWasteColumn>,
        ...Array<TableColumnConfig<SinfatWasteColumn>>,
      ],
      maxRowGap: 0.03,
      splitSpanningLines: true,
      yRange: {
        max:
          (findReceiptRemarksTop(blocks, detected.headerTop) ??
            Number.POSITIVE_INFINITY) - 0.001,
        min: detected.headerTop + 0.01,
      },
    });

    const rowsWithDescription = rows.filter(
      (row): row is typeof row & { description: string } =>
        row.description !== undefined &&
        SINFAT_WASTE_CODE_PATTERN.test(row.description) &&
        !isInternalId(row.description),
    );

    const entries = rowsWithDescription.map((row) =>
      parseSinfatWasteRow(row.description, row),
    );

    if (entries.length > 0) {
      partialData.wasteTypes = entries.map((entry) =>
        createExtractedWasteTypeEntry(entry),
      );
    }
  }

  private extractWasteFromText(
    text: string,
    partialData: Partial<MtrExtractedData>,
  ): void {
    const entries: WasteTypeEntryData[] = [];

    for (const match of text.matchAll(SINFAT_WASTE_ITEM_PATTERN)) {
      entries.push({
        code: match[1]!,
        description: match[2]!.trim(),
      });
    }

    if (entries.length > 0) {
      partialData.wasteTypes = entries.map((entry) =>
        createExtractedWasteTypeEntry(entry),
      );
    }
  }
}

registerParser('transportManifest', 'mtr-sinfat', MtrSinfatParser);
