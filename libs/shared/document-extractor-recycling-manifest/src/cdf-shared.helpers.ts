import type {
  HeaderColumnDefinition,
  TableColumnConfig,
  TextExtractionResult,
} from '@carrot-fndn/shared/text-extractor';

import {
  createExtractedEntity,
  createExtractedEntityWithAddress,
  createHighConfidenceField,
  type EntityWithAddressInfo,
  type ExtractedEntityInfo,
  type ExtractionOutput,
  extractStringField,
  finalizeExtraction,
  parseBrazilianNumber,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';
import {
  detectTableColumns,
  extractTableFromBlocks,
  normalizeMultiPageBlocks,
} from '@carrot-fndn/shared/text-extractor';

import {
  CDF_ALL_FIELDS,
  type CdfExtractedData,
  type CdfTokenField,
  type WasteEntry,
} from './recycling-manifest.types';

const maskExceptWhitespace = (text: string): string =>
  text.replaceAll(/\S/g, ' ');

export const maskCdfAlterationDates = (text: string): string =>
  // Keep the original line breaks for issue-date patterns that use the signature layout.
  text
    .replaceAll(
      /\bCDF\s+Alterado\s+em[\s:]*\d+\/\d+\/\d+/gi,
      maskExceptWhitespace,
    )
    .replaceAll(
      /\bCDF\s+Alterado\s+em[\s:]*\d+\s+de\s+[a-z]+\s+de\s+\d+/gi,
      maskExceptWhitespace,
    );

export const createCdfTokenField = (
  match: RegExpExecArray,
  token: string,
  {
    isIssueDate = false,
    parsed = token,
  }: { isIssueDate?: boolean; parsed?: string } = {},
): CdfTokenField => {
  const start = match.index + match[0].lastIndexOf(token);
  const end = start + token.length;
  const field = createHighConfidenceField(parsed, match[0]);

  const hasDatePrefix =
    isIssueDate &&
    /(?:[\p{L}\p{N}_]\.*|\p{N}[,:;]+|[\p{Pd}\p{Sm}]|\/\s*)$/u.test(
      match.input.slice(0, start),
    );
  const hasContinuation =
    /^[.,;:"'\p{Pe}\p{Pf}]*(?:[^\s.,;:"'\p{Pe}\p{Pf}]|\s+\/)/u.test(
      match.input.slice(end),
    );

  // Keep the existing extracted value for exact comparisons and record when it came from part of a token.
  return hasDatePrefix || hasContinuation
    ? { ...field, hasIncompleteToken: true }
    : field;
};

export const extractRecyclerFromPreamble = (
  rawText: string,
  preamblePattern: RegExp,
): undefined | { rawMatch: string; value: { name: string; taxId: string } } => {
  const match = preamblePattern.exec(rawText);

  if (!match?.[1] || !match[2]) {
    return undefined;
  }

  return {
    rawMatch: match[0],
    value: {
      name: match[1].trim(),
      taxId: match[2],
    },
  };
};

export const createRecyclerEntity = (
  recyclerExtracted:
    | undefined
    | { rawMatch: string; value: { name: string; taxId: string } },
): ExtractedEntityInfo =>
  createExtractedEntity(
    recyclerExtracted
      ? {
          rawMatch: recyclerExtracted.rawMatch,
          value: {
            name: recyclerExtracted.value.name,
            taxId: recyclerExtracted.value.taxId,
          },
        }
      : undefined,
  );

export interface MtrDigitRange {
  max: number;
  min: number;
}

export const extractMtrNumbers = (
  rawText: string,
  sectionPattern: RegExp,
  digitRange: MtrDigitRange,
): string[] => {
  const sectionMatch = sectionPattern.exec(rawText);

  if (!sectionMatch?.[1]) {
    return [];
  }

  const digitPattern = new RegExp(
    String.raw`(?<!\d)(\d{${String(digitRange.min)},${String(digitRange.max)}})(?!\d)`,
    'g',
  );

  return [...sectionMatch[1].matchAll(digitPattern)].map(
    (match) => match[1] as string,
  );
};

export const extractGenerator = (
  rawText: string,
  patterns: {
    generatorAddress: RegExp;
    generatorName: RegExp;
    generatorTaxId: RegExp;
  },
): undefined | { rawMatch: string; value: EntityWithAddressInfo } => {
  const nameMatch = patterns.generatorName.exec(rawText);
  const taxIdMatch = patterns.generatorTaxId.exec(rawText);

  if (!nameMatch?.[1] || !taxIdMatch?.[1]) {
    return undefined;
  }

  const name = nameMatch[1].replaceAll(/\s+/g, ' ').trim();

  const entity: EntityWithAddressInfo = {
    name,
    taxId: taxIdMatch[1],
  };

  const addressMatch = patterns.generatorAddress.exec(rawText);

  if (addressMatch?.[1] && addressMatch[2] && addressMatch[3]) {
    entity.address = addressMatch[1].trim();
    entity.city = addressMatch[2].trim();
    entity.state = addressMatch[3].trim();
  }

  const rawMatch = rawText.slice(
    nameMatch.index,
    taxIdMatch.index + taxIdMatch[0].length,
  );

  return { rawMatch, value: entity };
};

export const finalizeCdfExtraction = (
  partialData: Partial<CdfExtractedData>,
  matchScore: number,
  rawText: string,
): ExtractionOutput<CdfExtractedData> =>
  finalizeExtraction<CdfExtractedData>({
    allFields: [...CDF_ALL_FIELDS],
    confidenceFields: [
      partialData.documentNumber,
      partialData.issueDate,
      partialData.generator?.name,
      partialData.generator?.taxId,
      partialData.recycler?.name,
      partialData.recycler?.taxId,
    ],
    documentType: 'recyclingManifest',
    matchScore,
    partialData,
    rawText,
  });

export interface CdfParseConfig {
  issueDatePatterns: RegExp[];
  mtrDigitRange: MtrDigitRange;
  mtrSectionPattern: RegExp;
  patterns: {
    documentNumber: RegExp;
    environmentalLicense: RegExp;
    generatorAddress: RegExp;
    generatorName: RegExp;
    generatorTaxId: RegExp;
    processingPeriod: RegExp;
    recyclerPreamble: RegExp;
  };
  wasteTable: CdfWasteTableConfig;
}

export interface CdfWasteTableConfig {
  anchorColumn: string;
  codePattern: RegExp;
  headerDefs: [HeaderColumnDefinition, ...Array<HeaderColumnDefinition>];
  /**
   * Regex tested against each accent-stripped LINE block below the table header.
   * Must match the stripped form (e.g. `/^Observacoes$/i`, not `/^Observações$/i`).
   * When matched, the block's Y position becomes the table bottom boundary.
   */
  tableEndPattern?: RegExp;
  technologyColumn: string;
}

const parseCdfWasteRow = (
  row: Record<string, string | undefined>,
  config: CdfWasteTableConfig,
): undefined | WasteEntry => {
  const wasteText = row[config.anchorColumn]?.trim();

  // v8 ignore next -- anchor-based row extraction guarantees non-empty waste text
  if (!wasteText) {
    return undefined;
  }

  const codeMatch = config.codePattern.exec(wasteText);

  // v8 ignore next -- isNewRow predicate in table extraction guarantees code-matching anchor text
  if (!codeMatch?.[1]) {
    return undefined;
  }

  const entry: WasteEntry = {
    code: codeMatch[1],
    description: codeMatch[2]!.trim(),
  };

  const classification = row['classification']?.trim();

  if (classification) {
    entry.classification = classification;
  }

  const quantity = parseBrazilianNumber(row['quantity']?.trim() ?? '');

  if (quantity !== undefined) {
    entry.quantity = quantity;
  }

  const unit = row['unit']?.trim();

  if (unit) {
    entry.unit = unit;
  }

  const technology = row[config.technologyColumn]?.trim();

  if (technology) {
    entry.technology = technology;
  }

  return entry;
};

type TextBlock = TextExtractionResult['blocks'][number];

const findTableEndY = (
  blocks: readonly TextBlock[],
  pattern: RegExp,
  headerTop: number,
): number | undefined => {
  for (const block of blocks) {
    if (
      block.blockType === 'LINE' &&
      block.text &&
      block.boundingBox &&
      block.boundingBox.top > headerTop &&
      pattern.test(stripAccents(block.text))
    ) {
      return block.boundingBox.top;
    }
  }

  return undefined;
};

export const extractCdfWasteEntries = (
  extractionResult: TextExtractionResult,
  config: CdfWasteTableConfig,
): undefined | WasteEntry[] => {
  const blocks = normalizeMultiPageBlocks(extractionResult.blocks);
  const detected = detectTableColumns(blocks, config.headerDefs);

  if (!detected) {
    return undefined;
  }

  // v8 ignore next -- fallback when tableEndPattern is not configured
  const tableEndY = config.tableEndPattern
    ? findTableEndY(blocks, config.tableEndPattern, detected.headerTop)
    : undefined;

  const { rows } = extractTableFromBlocks(blocks, {
    anchorColumn: config.anchorColumn,
    columns: detected.columns as [
      TableColumnConfig,
      ...Array<TableColumnConfig>,
    ],
    isNewRow: (anchorValue) => config.codePattern.test(anchorValue.trim()),
    maxRowGap: 0.03,
    xTolerance: 0.2,
    yRange: {
      max: tableEndY === undefined ? 100 : tableEndY - 0.005,
      min: detected.headerTop + 0.01,
    },
  });

  const entries = rows
    .map((row) => parseCdfWasteRow(row, config))
    .filter((r): r is WasteEntry => r !== undefined);

  return entries.length > 0 ? entries : undefined;
};

export const parseCdfDocument = (
  extractionResult: TextExtractionResult,
  matchScore: number,
  config: CdfParseConfig,
): ExtractionOutput<CdfExtractedData> => {
  const { rawText } = extractionResult;
  const text = stripAccents(rawText);

  const partialData: Partial<CdfExtractedData> = {
    documentType: 'recyclingManifest',
    rawText,
  };

  const documentNumberMatch = config.patterns.documentNumber.exec(text);

  if (documentNumberMatch?.[1]) {
    partialData.documentNumber = createCdfTokenField(
      documentNumberMatch,
      documentNumberMatch[1],
    );
  }

  const recyclerExtracted = extractRecyclerFromPreamble(
    text,
    config.patterns.recyclerPreamble,
  );

  partialData.recycler = createRecyclerEntity(recyclerExtracted);

  const generatorExtracted = extractGenerator(text, {
    generatorAddress: config.patterns.generatorAddress,
    generatorName: config.patterns.generatorName,
    generatorTaxId: config.patterns.generatorTaxId,
  });

  partialData.generator = createExtractedEntityWithAddress(generatorExtracted);

  const issueDateText = maskCdfAlterationDates(text);

  for (const pattern of config.issueDatePatterns) {
    const issueDateMatch = pattern.exec(issueDateText);

    if (issueDateMatch?.[1]) {
      partialData.issueDate = createCdfTokenField(
        issueDateMatch,
        issueDateMatch[1],
        { isIssueDate: true },
      );

      break;
    }
  }

  const processingPeriodExtracted = extractStringField(
    text,
    config.patterns.processingPeriod,
  );

  if (processingPeriodExtracted) {
    const normalizedPeriod = processingPeriodExtracted.value
      .replaceAll('\n', ' ')
      .replaceAll(/\s+/g, ' ');

    partialData.processingPeriod = createHighConfidenceField(
      normalizedPeriod,
      processingPeriodExtracted.rawMatch,
    );
  }

  const environmentalLicenseExtracted = extractStringField(
    text,
    config.patterns.environmentalLicense,
  );

  if (environmentalLicenseExtracted) {
    partialData.environmentalLicense = createHighConfidenceField(
      environmentalLicenseExtracted.value,
      environmentalLicenseExtracted.rawMatch,
    );
  }

  const wasteEntries = extractCdfWasteEntries(
    extractionResult,
    config.wasteTable,
  );

  if (wasteEntries && wasteEntries.length > 0) {
    partialData.wasteEntries = createHighConfidenceField(wasteEntries);
  }

  const transportManifests = extractMtrNumbers(
    text,
    config.mtrSectionPattern,
    config.mtrDigitRange,
  );

  if (transportManifests.length > 0) {
    partialData.transportManifests =
      createHighConfidenceField(transportManifests);
  }

  return finalizeCdfExtraction(partialData, matchScore, rawText);
};
