import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  calculateOverallConfidence,
  createBlankField,
  createExtractedEntityWithAddress,
  createHighConfidenceField,
  createLowConfidenceField,
  type ExtractedEntityWithAddressInfo,
  type ExtractedField,
  extractEntityFromSection,
  extractFieldWithLabelFallback,
  type ExtractionOutput,
  extractSection,
  finalizeExtraction,
  isBrazilianStateCode,
} from '@carrot-fndn/shared/document-extractor';
import { normalizeVehiclePlate } from '@carrot-fndn/shared/helpers';

import {
  type ExtractedWasteTypeEntry,
  MTR_ALL_FIELDS,
  type MtrExtractedData,
  type WasteTypeEntryData,
} from './transport-manifest.types';

export const MTR_DEFAULT_PATTERNS = {
  brazilianTaxId:
    /(?:CPF\/)?CNPJ[\s:/]*(\d{2}[.,]?\s*\d{3}[.,]?\s*\d{3}\/?\s*\d{4}-?\s*\d{2})/gi,
  // eslint-disable-next-line sonarjs/slow-regex
  documentNumber: /MTR\s*(?:N[°º]?)?\s*:?\s*(\d+)/i,
  issueDate:
    // eslint-disable-next-line sonarjs/slow-regex
    /Data\s*(?:(?:de|da|do)\s*)?Emissao\s*:?\s*[^\d\n]{0,12}(\d{2}\/\d{2}\/\d{4})/i,
  receivingDate:
    // eslint-disable-next-line sonarjs/slow-regex
    /Data\s*(?:(?:de|da|do)\s*)?Recebimento\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i,
  transportDate:
    // eslint-disable-next-line sonarjs/slow-regex
    /Data\s*(?:(?:de|da|do)\s*)?Transporte\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i,
  // eslint-disable-next-line sonarjs/slow-regex
  wasteClassification: /Classe\s*:?\s*(.+?)(?=\n|$)/i,
  // eslint-disable-next-line sonarjs/slow-regex
  wasteQuantity: /Quantidade\s*:?\s*([\d.,]+)\s*(kg|ton|t|m³)?/i,
  wasteType:
    // eslint-disable-next-line sonarjs/slow-regex
    /Tipo\s*(?:de\s*)?Residuo\s*:?\s*([a-z\s]+?)(?=\n|Classe|$)/i,
} as const;

export const MTR_DEFAULT_LABEL_PATTERNS = {
  driverName: /nome\s*do\s*motorista|motorista/i,
  issueDate: /Data\s*(?:(?:de|da|do)\s*)?Emissao/i,
  receivingDate: /Data\s*(?:(?:de|da|do)\s*)?Recebimento/i,
  transportDate: /Data\s*(?:(?:de|da|do)\s*)?Transporte/i,
  vehiclePlate: /placa\s*(?:do\s*)?veiculo/i,
} as const;

export const MTR_DEFAULT_SECTION_PATTERNS = {
  generator: /^\s*(?:Identificacao\s+do\s+)?(?:Gerador|Origem)\s*$/i,
  hauler: /^\s*(?:Identificacao\s+do\s+)?(?:Transportador)\s*$/i,
  receiver:
    /^\s*(?:Identificacao\s+do\s+)?(?:Destinatario|Destinador|Receptor)\s*$/i,
} as const;

export const MTR_ADDRESS_PATTERNS = {
  // eslint-disable-next-line sonarjs/slow-regex
  address: /Endereco\s*:?\s*(.+)/i,
  // eslint-disable-next-line sonarjs/slow-regex
  city: /Municipio[^\S\n]*:?[^\S\n]*([^\s:].*)/i,
  // eslint-disable-next-line sonarjs/slow-regex
  state: /\b(?:UF|Estado)[^\S\n]*:?[^\S\n]*([A-Z]{2})\b/gi,
} as const;

const extractState = (sectionText: string): string | undefined => {
  for (const match of sectionText.matchAll(MTR_ADDRESS_PATTERNS.state)) {
    const state = match[1]?.toUpperCase();

    if (state && isBrazilianStateCode(state)) {
      return state;
    }
  }

  return undefined;
};

export const stripTrailingRegistrationNumber = (name: string): string =>
  // eslint-disable-next-line sonarjs/slow-regex
  name.replace(/\s+[-–]?\s*\d{1,7}$/, '').trim();

export const extractAddressFields = (
  sectionText: string,
): undefined | { address: string; city: string; state?: string } => {
  const addressMatch = MTR_ADDRESS_PATTERNS.address.exec(sectionText);
  const cityMatch = MTR_ADDRESS_PATTERNS.city.exec(sectionText);

  if (!addressMatch?.[1] || !cityMatch?.[1]) {
    return undefined;
  }

  const state = extractState(sectionText);

  return {
    address: addressMatch[1].trim(),
    city: cityMatch[1].trim(),
    ...(state && { state }),
  };
};

export const extractMtrEntityWithAddress = (
  rawText: string,
  sectionPattern: RegExp,
  allSectionPatterns: RegExp[],
  brazilianTaxIdPattern: RegExp,
  sourceSection?: string,
): ExtractedEntityWithAddressInfo => {
  const entityExtracted = extractEntityFromSection(
    rawText,
    sectionPattern,
    allSectionPatterns,
    brazilianTaxIdPattern,
  );

  const section =
    sourceSection ??
    extractSection(rawText, sectionPattern, allSectionPatterns);
  const addressFields = section ? extractAddressFields(section) : undefined;

  return createExtractedEntityWithAddress(
    entityExtracted
      ? {
          rawMatch: sourceSection ?? entityExtracted.rawMatch,
          value: {
            ...entityExtracted.value,
            name: stripTrailingRegistrationNumber(entityExtracted.value.name),
            ...addressFields,
          },
        }
      : undefined,
  );
};

const DRIVER_LABELS = ['nome do motorista', 'motorista'] as const;
const PLATE_LABEL = 'placa do veiculo';
const VEHICLE_PLATE_FORMAT = /^[A-Z]{3}[-\s]?\d[A-Z0-9]\d{2}$/i;
const TRUNCATED_PLATE_FORMAT = /^[A-Z]{2}\d[A-Z0-9]\d{2}$/i;
const BOILERPLATE_PATTERN =
  /nome\s+e\s+assinatura|cargo|responsavel|assinatura/i;

export interface DriverAndVehicle {
  driverName?: string;
  isDriverNameBlank?: boolean;
  isVehiclePlateAmbiguous?: boolean;
  isVehiclePlateBlank?: boolean;
  vehiclePlate?: string;
}

// eslint-disable-next-line sonarjs/slow-regex
const INLINE_DRIVER_PATTERN = /(?:nome\s+do\s+)?motorista\s*:?\s*([a-z ]+)/i;
const INLINE_PLATE_PATTERN =
  // eslint-disable-next-line sonarjs/slow-regex
  /placa\s*(?:do\s*)?veiculo\s*:?\s*([A-Z]{3}[-\s]?\d[A-Z0-9]\d{2})/i;

const isDriverLabel = (line: string): boolean => {
  const lower = line.toLowerCase().trim();

  return DRIVER_LABELS.some(
    (label) =>
      lower === label ||
      lower.startsWith(`${label}:`) ||
      lower.startsWith(`${label} `),
  );
};

const extractInlineValue = (
  line: string,
  pattern: RegExp,
): string | undefined => {
  const match = pattern.exec(line);
  const value = match?.[1]?.trim();

  return value && value.length > 0 ? value : undefined;
};

const MIN_DRIVER_NAME_LENGTH = 2;

const findNameLine = (lines: string[]): string | undefined =>
  lines.find(
    (line) =>
      /^[a-z\s.'\-,]+$/i.test(line) && line.length >= MIN_DRIVER_NAME_LENGTH,
  );

const isValueLine = (line: string): boolean =>
  line.length > 0 &&
  !isDriverLabel(line) &&
  !line.toLowerCase().startsWith(PLATE_LABEL) &&
  !BOILERPLATE_PATTERN.test(line);

const countDistinctPlates = (lines: string[]): number =>
  new Set(
    lines
      .filter((line) => VEHICLE_PLATE_FORMAT.test(line))
      .map((line) => normalizeVehiclePlate(line)),
  ).size;

const extractFromBothLabels = (
  valueLines: string[],
  result: DriverAndVehicle,
): void => {
  const nameLine = findNameLine(valueLines);

  if (nameLine) {
    const remaining =
      valueLines.find((line) => VEHICLE_PLATE_FORMAT.test(line)) ??
      valueLines.find((line) => line !== nameLine && /\d/.test(line));

    if (remaining) {
      result.driverName = nameLine;

      if (!TRUNCATED_PLATE_FORMAT.test(remaining)) {
        result.vehiclePlate = remaining;
      }
    } else if (nameLine.includes(' ') || nameLine.length > 7) {
      result.driverName = nameLine;
    }
  } else {
    const plateLine = valueLines.find((line) =>
      VEHICLE_PLATE_FORMAT.test(line),
    );

    if (plateLine) {
      result.vehiclePlate = plateLine;
      const remaining = valueLines.find((line) => line !== plateLine);

      if (remaining && remaining.length >= MIN_DRIVER_NAME_LENGTH) {
        result.driverName = remaining;
      }
    }
  }
};

const tryInlineExtraction = (
  lines: string[],
  driverLabelIndex: number,
  plateLabelIndex: number,
): DriverAndVehicle | undefined => {
  const driverLine =
    driverLabelIndex === -1 ? undefined : lines[driverLabelIndex];
  const plateLine = plateLabelIndex === -1 ? undefined : lines[plateLabelIndex];

  const inlineDriver = driverLine
    ? extractInlineValue(driverLine, INLINE_DRIVER_PATTERN)
    : undefined;
  const inlinePlate = plateLine
    ? extractInlineValue(plateLine, INLINE_PLATE_PATTERN)
    : undefined;

  if (!inlineDriver && !inlinePlate) {
    return undefined;
  }

  const result: DriverAndVehicle = {};

  if (inlineDriver) {
    result.driverName = inlineDriver;
  }

  if (inlinePlate) {
    result.vehiclePlate = inlinePlate;
  }

  return result;
};

const extractFromSingleLabel = (
  valueLines: string[],
  hasDriverLabel: boolean,
): DriverAndVehicle => {
  const result: DriverAndVehicle = {};

  if (hasDriverLabel) {
    const nameLine =
      findNameLine(valueLines) ??
      valueLines.find((line) => line.length >= MIN_DRIVER_NAME_LENGTH);

    if (nameLine) {
      result.driverName = nameLine;
    }
  } else {
    const foundPlate = valueLines.find((line) =>
      VEHICLE_PLATE_FORMAT.test(line),
    );

    if (foundPlate) {
      result.vehiclePlate = foundPlate;
    }
  }

  return result;
};

const toBareLabel = (line: string): string => {
  const text = line.toLowerCase().trim();

  return text.endsWith(':') ? text.slice(0, -1).trim() : text;
};

const isBareDriverLabel = (line: string): boolean =>
  (DRIVER_LABELS as readonly string[]).includes(toBareLabel(line));

const isPlateLine = (line: string): boolean =>
  VEHICLE_PLATE_FORMAT.test(line) || TRUNCATED_PLATE_FORMAT.test(line);

// Only a driver label followed by nothing but a plate is blank; any other unparsed line may be a misread name
const markBlankDriverName = (
  result: DriverAndVehicle,
  lines: string[],
  driverLabelIndex: number,
): DriverAndVehicle =>
  driverLabelIndex !== -1 &&
  result.driverName === undefined &&
  isBareDriverLabel(lines[driverLabelIndex]!) &&
  lines
    .slice(driverLabelIndex + 1)
    .filter((line) => isValueLine(line))
    .every((line) => isPlateLine(line))
    ? { ...result, isDriverNameBlank: true }
    : result;

// Only a plate label followed by nothing but the driver name is blank; any other unparsed line may be a misread plate
const markBlankVehiclePlate = (
  result: DriverAndVehicle,
  lines: string[],
  plateLabelIndex: number,
): DriverAndVehicle =>
  plateLabelIndex !== -1 &&
  result.vehiclePlate === undefined &&
  toBareLabel(lines[plateLabelIndex]!) === PLATE_LABEL &&
  lines
    .slice(plateLabelIndex + 1)
    .filter((line) => isValueLine(line))
    .every((line) => line === result.driverName)
    ? { ...result, isVehiclePlateBlank: true }
    : result;

const markBlankFields = (
  result: DriverAndVehicle,
  lines: string[],
  driverLabelIndex: number,
  plateLabelIndex: number,
): DriverAndVehicle =>
  markBlankVehiclePlate(
    markBlankDriverName(result, lines, driverLabelIndex),
    lines,
    plateLabelIndex,
  );

export const extractDriverAndVehicle = (section: string): DriverAndVehicle => {
  const lines = section.split('\n').map((line) => line.trim());

  const driverLabelIndex = lines.findIndex((line) => isDriverLabel(line));
  const plateLabelIndex = lines.findIndex((line) =>
    line.toLowerCase().startsWith(PLATE_LABEL),
  );

  if (driverLabelIndex === -1 && plateLabelIndex === -1) {
    return {};
  }

  const inlineResult = tryInlineExtraction(
    lines,
    driverLabelIndex,
    plateLabelIndex,
  );

  if (inlineResult) {
    return markBlankFields(
      inlineResult,
      lines,
      driverLabelIndex,
      plateLabelIndex,
    );
  }

  const lastLabelIndex = Math.max(driverLabelIndex, plateLabelIndex);
  const valueLines = lines
    .slice(lastLabelIndex + 1)
    .filter((line) => isValueLine(line));

  if (driverLabelIndex !== -1 && plateLabelIndex !== -1) {
    const result: DriverAndVehicle = {};

    extractFromBothLabels(valueLines, result);

    if (result.vehiclePlate && countDistinctPlates(valueLines) > 1) {
      result.isVehiclePlateAmbiguous = true;
    }

    return markBlankFields(result, lines, driverLabelIndex, plateLabelIndex);
  }

  return markBlankFields(
    extractFromSingleLabel(valueLines, driverLabelIndex !== -1),
    lines,
    driverLabelIndex,
    plateLabelIndex,
  );
};

export const createExtractedWasteTypeEntry = (
  raw: WasteTypeEntryData,
): ExtractedWasteTypeEntry => {
  const entry: ExtractedWasteTypeEntry = {
    code: raw.code
      ? createHighConfidenceField(raw.code)
      : createLowConfidenceField(''),
    description: createHighConfidenceField(raw.description),
    quantity:
      raw.quantity === undefined
        ? // eslint-disable-next-line unicorn/no-useless-undefined
          createLowConfidenceField<number | undefined>(undefined)
        : createHighConfidenceField<number | undefined>(raw.quantity),
    unit: raw.unit
      ? createHighConfidenceField(raw.unit)
      : createLowConfidenceField(''),
  };

  if (raw.classification !== undefined) {
    entry.classification = createHighConfidenceField(raw.classification);
  }

  return entry;
};

export const toWasteTypeEntryData = (
  entry: ExtractedWasteTypeEntry,
): WasteTypeEntryData => {
  const data: WasteTypeEntryData = {
    description: entry.description.parsed,
  };

  if (entry.code.parsed) {
    data.code = entry.code.parsed;
  }

  if (entry.quantity.parsed !== undefined) {
    data.quantity = entry.quantity.parsed;
  }

  if (entry.unit.parsed) {
    data.unit = entry.unit.parsed;
  }

  if (entry.classification?.parsed) {
    data.classification = entry.classification.parsed;
  }

  return data;
};

const collectWasteTypeConfidenceFields = (
  wasteTypes: ExtractedWasteTypeEntry[] | undefined,
): Array<ExtractedField<unknown>> => {
  if (!wasteTypes) {
    return [];
  }

  return wasteTypes.flatMap((entry) => {
    const fields: Array<ExtractedField<unknown>> = [
      entry.code,
      entry.description,
      entry.quantity,
      entry.unit,
    ];

    if (entry.classification) {
      fields.push(entry.classification);
    }

    return fields;
  });
};

export interface ExtractHaulerFieldsOptions {
  allSectionPatterns?: RegExp[];
  labelPatterns?: Pick<
    typeof MTR_DEFAULT_LABEL_PATTERNS,
    'driverName' | 'vehiclePlate'
  >;
  sectionPattern?: RegExp;
}

export const extractHaulerFields = (
  rawText: string,
  partialData: Partial<MtrExtractedData>,
  options: ExtractHaulerFieldsOptions = {},
): void => {
  const sectionPattern =
    options.sectionPattern ?? MTR_DEFAULT_SECTION_PATTERNS.hauler;
  const allSectionPatterns =
    options.allSectionPatterns ?? Object.values(MTR_DEFAULT_SECTION_PATTERNS);
  const labelPatterns = options.labelPatterns ?? MTR_DEFAULT_LABEL_PATTERNS;

  const haulerSection = extractSection(
    rawText,
    sectionPattern,
    allSectionPatterns,
  );

  if (haulerSection) {
    const {
      driverName,
      isDriverNameBlank,
      isVehiclePlateAmbiguous,
      isVehiclePlateBlank,
      vehiclePlate,
    } = extractDriverAndVehicle(haulerSection);

    if (driverName) {
      partialData.driverName = createHighConfidenceField(
        driverName,
        `Nome do Motorista\n${driverName}`,
      );
    } else if (isDriverNameBlank === true) {
      partialData.driverName = createBlankField('');
    } else if (labelPatterns.driverName.test(haulerSection)) {
      partialData.driverName = createLowConfidenceField('');
    }

    if (vehiclePlate) {
      const createPlateField =
        isVehiclePlateAmbiguous === true
          ? createLowConfidenceField
          : createHighConfidenceField;

      partialData.vehiclePlate = createPlateField(
        vehiclePlate,
        `Placa do Veiculo\n${vehiclePlate}`,
      );
    } else if (isVehiclePlateBlank === true) {
      partialData.vehiclePlate = createBlankField('');
    } else if (labelPatterns.vehiclePlate.test(haulerSection)) {
      partialData.vehiclePlate = createLowConfidenceField('');
    }

    return;
  }

  if (labelPatterns.driverName.test(rawText)) {
    partialData.driverName = createLowConfidenceField('');
  }

  if (labelPatterns.vehiclePlate.test(rawText)) {
    partialData.vehiclePlate = createLowConfidenceField('');
  }
};

const MTR_DATE_FIELDS = [
  'issueDate',
  'transportDate',
  'receivingDate',
] as const;
const RECEIVING_SIGNATURE_CAPTION =
  /^nome\s+e\s+assinatura\s+do\s+responsavel$/i;

export const extractMtrDates = (
  text: string,
  blocks: TextExtractionResult['blocks'],
  partialData: Partial<MtrExtractedData>,
  transportDateFollowingField?: RegExp,
): void => {
  for (const field of MTR_DATE_FIELDS) {
    const extracted = extractFieldWithLabelFallback(
      text,
      MTR_DEFAULT_PATTERNS[field],
      MTR_DEFAULT_LABEL_PATTERNS[field],
      blocks,
      field === 'transportDate' ? transportDateFollowingField : undefined,
      field === 'receivingDate' ? RECEIVING_SIGNATURE_CAPTION : undefined,
    );

    if (extracted) {
      partialData[field] = extracted;
    }
  }
};

const mtrConfidenceFields = (data: Partial<MtrExtractedData>) => [
  data.documentNumber,
  data.issueDate,
  data.generator?.name,
  data.generator?.taxId,
  data.hauler?.name,
  data.hauler?.taxId,
  data.receiver?.name,
  data.receiver?.taxId,
  ...collectWasteTypeConfidenceFields(data.wasteTypes),
];

export const getMtrExtractionConfidence = (data: MtrExtractedData) =>
  calculateOverallConfidence(mtrConfidenceFields(data));

export const finalizeMtrExtraction = (
  partialData: Partial<MtrExtractedData>,
  matchScore: number,
  rawText: string,
): ExtractionOutput<MtrExtractedData> =>
  finalizeExtraction<MtrExtractedData>({
    allFields: [...MTR_ALL_FIELDS],
    confidenceFields: mtrConfidenceFields(partialData),
    documentType: 'transportManifest',
    matchScore,
    partialData,
    rawText,
  });
