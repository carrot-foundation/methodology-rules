import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';
import type { NonEmptyString } from '@carrot-fndn/shared/types';

import type { ExtractedField } from './document-extractor.types';
import type {
  EntityInfo,
  EntityWithAddressInfo,
  ExtractedEntityInfo,
  ExtractedEntityWithAddressInfo,
} from './extraction-result.types';

import {
  createBlankField,
  createHighConfidenceField,
  createLowConfidenceField,
  MATCH_THRESHOLDS,
} from './confidence.helpers';

export const stripAccents = (text: string): string =>
  text.normalize('NFD').replaceAll(/[\u0300-\u036F]/g, '');

export const extractStringField = (
  text: string,
  pattern: RegExp,
): undefined | { rawMatch: string; value: string } => {
  if (pattern.global || pattern.sticky) {
    pattern.lastIndex = 0;
  }

  const match = pattern.exec(text);

  if (!match?.[1]) {
    return undefined;
  }

  return { rawMatch: match[0], value: match[1].trim() };
};

export const extractAllStringFields = (
  text: string,
  pattern: RegExp,
): Array<{ rawMatch: string; value: string }> => {
  const globalPattern = pattern.global
    ? pattern
    : new RegExp(pattern.source, `${pattern.flags}g`);

  const results: Array<{ rawMatch: string; value: string }> = [];

  for (const match of text.matchAll(globalPattern)) {
    if (match[1]) {
      results.push({ rawMatch: match[0], value: match[1].trim() });
    }
  }

  return results;
};

const BRAZILIAN_NUMBER_TOKEN = /^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/;

export const parseBrazilianNumber = (value: string): number | undefined => {
  const token = value.trim();

  if (!BRAZILIAN_NUMBER_TOKEN.test(token)) {
    return undefined;
  }

  const parsed = Number(token.replaceAll('.', '').replace(',', '.'));

  return Number.isFinite(parsed) ? parsed : undefined;
};

export const extractSection = (
  text: string,
  sectionPattern: RegExp,
  allSectionPatterns: RegExp[],
): string | undefined => {
  const lines = text.split('\n');
  const sectionStartIndex = lines.findIndex((line) =>
    sectionPattern.test(line),
  );

  if (sectionStartIndex === -1) {
    return undefined;
  }

  const nextSectionPatterns = allSectionPatterns.filter(
    (p) => p !== sectionPattern,
  );

  let sectionEndIndex = lines.length;

  for (let index = sectionStartIndex + 1; index < lines.length; index++) {
    if (nextSectionPatterns.some((p) => p.test(lines[index]!))) {
      sectionEndIndex = index;
      break;
    }
  }

  return lines.slice(sectionStartIndex, sectionEndIndex).join('\n');
};

type BoxedLine = Required<Pick<TextBlock, 'boundingBox' | 'text'>> & TextBlock;
type TextBlock = TextExtractionResult['blocks'][number];

const isBoxedLine = (block: TextBlock): block is BoxedLine =>
  block.blockType === 'LINE' &&
  block.text !== undefined &&
  block.boundingBox !== undefined;

// Coordinates restart per page; both text sources open each page with a PAGE block.
export const blocksByPage = (
  blocks: TextExtractionResult['blocks'],
): TextBlock[][] => {
  let page: TextBlock[] = [];
  const pages = [page];

  for (const block of blocks) {
    if (block.blockType === 'PAGE' && page.length > 0) {
      page = [];
      pages.push(page);
    }
    page.push(block);
  }

  return pages;
};

const isReliable = (block: TextBlock): boolean =>
  (block.confidence ?? 0) >= MATCH_THRESHOLDS.textractConfidence;

const hasTextOutsideLabel = (text: string, labelPattern: RegExp): boolean =>
  text.replace(labelPattern, '').replaceAll(/[\s:]/g, '') !== '';

const readValueWithoutGeometry = (
  text: string,
  blocks: TextExtractionResult['blocks'],
  labelPattern: RegExp,
  followingFieldPattern: RegExp,
): string | undefined => {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const inlineValue = lines.find(
    (line) =>
      labelPattern.test(line) && hasTextOutsideLabel(line, labelPattern),
  );

  if (inlineValue) {
    return inlineValue;
  }

  const hasLabelBlock = blocks.some(
    ({ blockType, text: line }) =>
      blockType === 'LINE' && line !== undefined && labelPattern.test(line),
  );
  const evidence: Array<Pick<TextBlock, 'blockType' | 'boundingBox' | 'text'>> =
    hasLabelBlock
      ? blocks
      : lines.map((line) => ({ blockType: 'LINE', text: line }));
  // Null records a label that OCR read without geometry.
  let valueColumnLeft: null | number | undefined;

  for (const { blockType, boundingBox, text: rawLine } of evidence) {
    if (blockType === 'PAGE') {
      valueColumnLeft = undefined;
      continue;
    }

    const line = rawLine?.trim();

    if (blockType !== 'LINE' || !line) {
      continue;
    }

    if (labelPattern.test(line)) {
      valueColumnLeft = boundingBox?.left ?? null;
      continue;
    }

    if (valueColumnLeft === undefined) {
      continue;
    }

    if (
      followingFieldPattern.test(line) &&
      (valueColumnLeft === null ||
        !boundingBox ||
        boundingBox.left + boundingBox.width > valueColumnLeft)
    ) {
      valueColumnLeft = undefined;
    } else if (valueColumnLeft === null || !boundingBox) {
      return line;
    }
  }

  return undefined;
};

type LabelValue = undefined | { blank: true } | { rawMatch: string };

const isLineInValueArea = (
  line: BoxedLine,
  label: BoxedLine,
  caption: BoxedLine,
): boolean =>
  line !== label &&
  line.boundingBox.left + line.boundingBox.width > label.boundingBox.left &&
  line.boundingBox.top + line.boundingBox.height > label.boundingBox.top &&
  line.boundingBox.top < caption.boundingBox.top;

const hasGraphicInValueArea = (
  page: TextBlock[],
  label: BoxedLine['boundingBox'],
  caption: BoxedLine['boundingBox'],
): boolean => {
  const { left, top, width } = label;
  const right = left + width;

  // Graphics in the value area can encode a date that is absent from the text layer.
  return page.some(({ blockType, boundingBox }) => {
    if (blockType !== 'IMAGE' && blockType !== 'DRAWING') {
      return false;
    }

    if (!boundingBox) {
      return true;
    }

    const boxBottom = boundingBox.top + boundingBox.height;
    const boxRight = boundingBox.left + boundingBox.width;
    const overlapsValueArea =
      boxRight >= left &&
      boundingBox.left < 1 &&
      boxBottom >= top &&
      boundingBox.top < caption.top;
    // The form frame can enclose both labels and the caption can have its own printed rule.
    const enclosesLabels =
      boundingBox.left <= left &&
      boundingBox.top <= top &&
      boxRight >= right &&
      boxBottom >= caption.top;
    const isCaptionLine =
      boundingBox.height === 0 &&
      boundingBox.top >= caption.top - caption.height &&
      boundingBox.left <= caption.left &&
      boxRight >= caption.left + caption.width;
    const isFormDecoration =
      blockType === 'DRAWING' && (enclosesLabels || isCaptionLine);

    return overlapsValueArea && !isFormDecoration;
  });
};

const readSignatureBlank = (
  page: TextBlock[],
  label: BoxedLine,
  linesBelow: BoxedLine[],
  captionPattern?: RegExp,
): LabelValue => {
  if (!captionPattern || !isReliable(label)) {
    return undefined;
  }

  const caption = linesBelow.find((line) =>
    captionPattern.test(stripAccents(line.text.trim())),
  );

  if (!caption) {
    return undefined;
  }

  const fragments = page.filter(
    (line): line is BoxedLine =>
      isBoxedLine(line) && isLineInValueArea(line, label, caption),
  );

  return fragments.some((line) => line.text.trim() !== '') &&
    fragments.every((line) => !isReliable(line) && !/\d/.test(line.text)) &&
    !page.some(
      ({ blockType, boundingBox, text }) =>
        blockType === 'LINE' && !boundingBox && Boolean(text),
    ) &&
    !hasGraphicInValueArea(page, label.boundingBox, caption.boundingBox)
    ? { blank: true }
    : undefined;
};

// A hand-filled value can sit beside the label or above the next printed field.
const readLabelValue = (
  blocks: TextExtractionResult['blocks'],
  labelPattern: RegExp,
  followingFieldPattern?: RegExp,
  signatureCaptionPattern?: RegExp,
): LabelValue => {
  const page =
    blocksByPage(blocks).find((pageBlocks) =>
      pageBlocks.some(
        (block) => isBoxedLine(block) && labelPattern.test(block.text),
      ),
    ) ?? [];
  const lines = page.filter((block) => isBoxedLine(block));
  const label = lines.find((line) => labelPattern.test(line.text));

  if (!label) {
    return undefined;
  }

  if (hasTextOutsideLabel(label.text, labelPattern)) {
    return { rawMatch: label.text };
  }

  const { height, left, top, width } = label.boundingBox;
  const bottom = top + height;
  const right = left + width;

  const valueOnRow = lines.find((line) => {
    if (line === label) {
      return false;
    }

    const box = line.boundingBox;

    if (followingFieldPattern) {
      return (
        box.left + box.width > left &&
        box.top + box.height > top &&
        box.top < bottom
      );
    }

    const centerY = box.top + box.height / 2;

    return box.left >= right && centerY >= top && centerY <= bottom;
  });

  if (valueOnRow) {
    return { rawMatch: valueOnRow.text };
  }

  const linesBelow = lines
    .filter(
      (line) =>
        line.boundingBox.top >= bottom &&
        line.boundingBox.left < right &&
        line.boundingBox.left + line.boundingBox.width > left,
    )
    .toSorted(
      (first, second) => first.boundingBox.top - second.boundingBox.top,
    );
  const [firstBelow] = linesBelow;

  if (firstBelow === undefined) {
    return undefined;
  }

  const reliableBlank =
    isReliable(label) && isReliable(firstBelow)
      ? { blank: true as const }
      : undefined;

  if (!followingFieldPattern) {
    return /\d/.test(firstBelow.text)
      ? { rawMatch: firstBelow.text }
      : (reliableBlank ??
          readSignatureBlank(page, label, linesBelow, signatureCaptionPattern));
  }

  if (!followingFieldPattern.test(firstBelow.text.trim())) {
    return { rawMatch: firstBelow.text };
  }

  const valueAboveFollowingField = lines.find((line) =>
    isLineInValueArea(line, label, firstBelow),
  );

  if (valueAboveFollowingField) {
    return { rawMatch: valueAboveFollowingField.text };
  }

  return hasGraphicInValueArea(page, label.boundingBox, firstBelow.boundingBox)
    ? undefined
    : reliableBlank;
};

export const isLabelValueBlank = (
  blocks: TextExtractionResult['blocks'],
  labelPattern: RegExp,
  followingFieldPattern?: RegExp,
): boolean => {
  const value = readLabelValue(blocks, labelPattern, followingFieldPattern);

  return value !== undefined && 'blank' in value;
};

export const extractFieldWithLabelFallback = (
  text: string,
  valuePattern: RegExp,
  labelPattern: RegExp,
  blocks?: TextExtractionResult['blocks'],
  followingFieldPattern?: RegExp,
  signatureCaptionPattern?: RegExp,
): ExtractedField<NonEmptyString> | undefined => {
  const extracted = extractStringField(text, valuePattern);

  if (extracted) {
    return createHighConfidenceField(extracted.value, extracted.rawMatch);
  }

  if (!labelPattern.test(text)) {
    return undefined;
  }

  const labelValue = blocks
    ? readLabelValue(
        blocks,
        labelPattern,
        followingFieldPattern,
        signatureCaptionPattern,
      )
    : undefined;

  const boxedValue =
    labelValue && 'rawMatch' in labelValue ? labelValue.rawMatch : undefined;
  const rawMatch = followingFieldPattern
    ? (boxedValue ??
      readValueWithoutGeometry(
        text,
        blocks ?? [],
        labelPattern,
        followingFieldPattern,
      ))
    : undefined;

  return rawMatch === undefined && labelValue && 'blank' in labelValue
    ? createBlankField('' as NonEmptyString)
    : createLowConfidenceField('' as NonEmptyString, rawMatch);
};

export const createExtractedEntity = (
  extracted: undefined | { rawMatch: string; value: EntityInfo },
): ExtractedEntityInfo =>
  extracted
    ? {
        name: createHighConfidenceField(
          extracted.value.name,
          extracted.rawMatch,
        ),
        taxId: extracted.value.taxId
          ? createHighConfidenceField(extracted.value.taxId, extracted.rawMatch)
          : createLowConfidenceField('' as NonEmptyString),
      }
    : {
        name: createLowConfidenceField('' as NonEmptyString),
        taxId: createLowConfidenceField('' as NonEmptyString),
      };

export const createExtractedEntityWithAddress = (
  extracted: undefined | { rawMatch: string; value: EntityWithAddressInfo },
): ExtractedEntityWithAddressInfo => {
  const base = createExtractedEntity(extracted);

  if (extracted?.value.isAddressBlank === true) {
    const readPart = (value: string | undefined) =>
      value
        ? createHighConfidenceField(value, extracted.rawMatch)
        : createLowConfidenceField('' as NonEmptyString);

    return {
      ...base,
      address: createBlankField('' as NonEmptyString),
      city: readPart(extracted.value.city),
      state: readPart(extracted.value.state),
    };
  }

  if (extracted?.value.address) {
    return {
      ...base,
      address: createHighConfidenceField(
        extracted.value.address,
        extracted.rawMatch,
      ),
      city: createHighConfidenceField(
        extracted.value.city ?? '',
        extracted.rawMatch,
      ),
      state: createHighConfidenceField(
        extracted.value.state ?? '',
        extracted.rawMatch,
      ),
    };
  }

  return {
    ...base,
    address: createLowConfidenceField('' as NonEmptyString),
    city: createLowConfidenceField('' as NonEmptyString),
    state: createLowConfidenceField('' as NonEmptyString),
  };
};

const TAX_ID_LABEL = /CNPJ/i;

export const extractEntityFromSection = (
  text: string,
  sectionPattern: RegExp,
  allSectionPatterns: RegExp[],
  cnpjPattern: RegExp,
): undefined | { rawMatch: string; value: EntityInfo } => {
  const section = extractSection(text, sectionPattern, allSectionPatterns);

  if (!section) {
    return undefined;
  }

  cnpjPattern.lastIndex = 0;
  const cnpjMatch = cnpjPattern.exec(section);

  cnpjPattern.lastIndex = 0;

  const rawCnpj = cnpjMatch?.[1];

  if (!rawCnpj && !TAX_ID_LABEL.test(section)) {
    return undefined;
  }

  const normalizedCnpj = rawCnpj?.replaceAll(' ', '').replaceAll(',', '.');

  const lines = section
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  let name: string | undefined;

  for (const line of lines) {
    if (sectionPattern.test(line)) {
      continue;
    }

    if (TAX_ID_LABEL.test(line)) {
      continue;
    }

    if (line.length <= 3 || /^\d+$/.test(line)) {
      continue;
    }

    const cleanedLine = line
      .replace(/Razao\s*Social\s*:?\s*/i, '')
      .replace(/Nome\s*:?\s*/i, '')
      .trim();

    if (cleanedLine.length > 3) {
      name = cleanedLine;
      break;
    }
  }

  if (!name) {
    return undefined;
  }

  return {
    rawMatch: section,
    value: {
      name,
      ...(normalizedCnpj && { taxId: normalizedCnpj }),
    },
  };
};

const BRAZILIAN_STATE_CODES = new Set([
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
]);

export const isBrazilianStateCode = (value: string): boolean =>
  BRAZILIAN_STATE_CODES.has(value.trim().toUpperCase());
