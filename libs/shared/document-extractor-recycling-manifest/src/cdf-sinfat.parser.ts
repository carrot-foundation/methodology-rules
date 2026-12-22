import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';
import type { NonEmptyString } from '@carrot-fndn/shared/types';

import {
  calculateMatchScore,
  type DocumentParser,
  type ExtractionOutput,
  isBrazilianStateCode,
  isLabelValueBlank,
  parseBrazilianNumber,
  registerParser,
  stripAccents,
} from '@carrot-fndn/shared/document-extractor';

import { type CdfParseConfig, parseCdfDocument } from './cdf-shared.helpers';
import { type CdfExtractedData } from './recycling-manifest.types';

const SIGNATURE_PATTERNS = [
  /CDF/i,
  /Certificado\s*de\s*Destinacao/i,
  /Destinacao\s*Final/i,
  /Gerador/i,
  /Identificacao\s+dos?\s+Residuos/i,
  /MTRs?\s+incluidos/i,
  /Declaracao/i,
];

// OCR can omit a field label's colon, so reject label text as well as punctuation.
const LINE_CONTINUATION =
  /^(?!(?:Bairro|CEP|CNPJ|Complemento|CPF|Endereco|Identificacao|Municipio|UF)\b)[a-z][^:]*$/i;
const NUMBERED_STREET_SUFFIX =
  /\s(?:Complemento:|Complemento: )?(?:Complemento|Extensao|Ramal|(?:Via|Rua|Estrada) Interna):?$/i;
const GENERATOR_TAX_ID_LABEL = /(?:^|\s)CPF\/CNPJ\s*:\s*\d/i;

const GENERATOR_HEADING = /^Identificacao do Gerador$/i;
const WASTE_HEADING = /^Identificacao dos Residuos$/i;

const readCity = (line: string): string | undefined =>
  /^Municipio:\s*([a-z][a-z .'-]*)$/i.exec(line)?.[1];

const readState = (line: string): string | undefined => {
  const state = /^UF:\s*([a-z]{2})$/i.exec(line)?.[1];

  return state && isBrazilianStateCode(state) ? state : undefined;
};

const recoverWrappedGeneratorAddress: NonNullable<
  CdfParseConfig['recoverGeneratorAddress']
> = (blocks) => {
  const lines = blocks
    .filter((block) => block.blockType === 'LINE')
    .map(({ boundingBox, text }) => ({
      boundingBox,
      text: stripAccents(text?.trim() ?? ''),
    }));
  const heading = lines.findIndex(({ text }) => GENERATOR_HEADING.test(text));

  const streetIndex = lines.findIndex(
    ({ text }, index) => index > heading && /^Endereco:/i.test(text),
  );
  const nextHeading = lines.findIndex(
    ({ text }, index) => index > streetIndex && WASTE_HEADING.test(text),
  );

  if (heading === -1 || streetIndex === -1 || nextHeading === -1) {
    return;
  }

  // The generator name may wrap too, before or after a tax ID on its own line.
  const [nameLine, ...identity] = lines.slice(heading + 1, streetIndex);
  const nameText = nameLine?.text ?? '';
  const taxIdOnNameLine = GENERATOR_TAX_ID_LABEL.exec(nameText);
  const name = nameText.slice(0, taxIdOnNameLine?.index ?? nameText.length);
  const nameContinuations = identity.filter(
    ({ text }) => GENERATOR_TAX_ID_LABEL.exec(text)?.index !== 0,
  );
  const taxIdLines = identity.length - nameContinuations.length;

  const [streetLine, ...addressLines] = lines.slice(streetIndex, nextHeading);
  const street = streetLine!.text.slice('Endereco:'.length).trim();
  const continuations = addressLines.filter((line, index) => {
    if (index === 0 && /^\d{1,4}$/.test(line.text)) {
      const suffix = NUMBERED_STREET_SUFFIX.exec(street);

      return (
        suffix !== null && LINE_CONTINUATION.test(street.slice(0, suffix.index))
      );
    }

    return (
      !street.includes(':') &&
      !/^MTRs?(?:\b|\d)/i.test(line.text) &&
      LINE_CONTINUATION.test(line.text)
    );
  });
  const [continuation] = continuations;
  const [cityLine, stateLine] = addressLines.filter(
    (line) => line !== continuation,
  );
  const city = readCity(cityLine?.text ?? '');
  const state = readState(stateLine?.text ?? '');

  if (
    !/^Razao Social:\s*\S/i.test(name) ||
    taxIdLines !== (taxIdOnNameLine ? 0 : 1) ||
    nameContinuations.length > 1 ||
    !nameContinuations.every(({ text }) => LINE_CONTINUATION.test(text)) ||
    addressLines.length !== 3 ||
    continuations.length !== 1 ||
    !continuation ||
    !street ||
    !city ||
    !state
  ) {
    return;
  }

  const streetBox = streetLine!.boundingBox;
  const continuationBox = continuation.boundingBox;

  // A continuation starts directly below the street in the same column.
  if (
    !streetBox ||
    !continuationBox ||
    streetBox.height <= 0 ||
    continuationBox.height <= 0 ||
    Math.abs(continuationBox.left - streetBox.left) > streetBox.height ||
    continuationBox.top < streetBox.top + streetBox.height ||
    continuationBox.top - streetBox.top > 2 * streetBox.height
  ) {
    return;
  }

  return { address: `${street} ${continuation.text}`, city, state };
};

// The city and state labels share the street's printed row, so they are not the street's value.
const recoverBlankGeneratorStreet: NonNullable<
  CdfParseConfig['recoverGeneratorAddress']
> = (blocks) => {
  const stripped = blocks.map((block) => ({
    ...block,
    text: stripAccents(block.text?.trim() ?? ''),
  }));
  const heading = stripped.findIndex(({ text }) =>
    GENERATOR_HEADING.test(text),
  );
  const wasteHeading = stripped.findIndex(
    ({ text }, index) => index > heading && WASTE_HEADING.test(text),
  );

  if (heading === -1 || wasteHeading === -1) {
    return;
  }

  const sectionLines = stripped
    .slice(heading + 1, wasteHeading)
    .filter(({ blockType }) => blockType === 'LINE');
  // Graphics and page markers stay: the blank check reads them.
  const blankEvidence = stripped.filter(
    ({ blockType, text }, index) =>
      blockType !== 'LINE' ||
      (index > heading &&
        index <= wasteHeading &&
        !/^(?:Municipio|UF)\s*:/i.test(text)),
  );

  if (!isLabelValueBlank(blankEvidence, /^Endereco\s*:/i, WASTE_HEADING)) {
    return;
  }

  const city = sectionLines.map(({ text }) => readCity(text)).find(Boolean);
  const state = sectionLines.map(({ text }) => readState(text)).find(Boolean);

  return {
    isAddressBlank: true,
    ...(city && { city }),
    ...(state && { state }),
  };
};

const WASTE_SECTION_END = /^\s*(?:Observacoes|Declaracao|MTRs?\s+incluidos)\b/i;
const CODE_REFERENCE =
  /\b(?:abrangid|especificad)[oa]s? em \d{2} \d{2} \d{2}(?: \(\*\))?$/i;

const recoverSplitWasteEntry: NonNullable<
  CdfParseConfig['recoverWasteEntry']
> = (text, entry) => {
  const lines = text
    .split('\n')
    .map((line) => line.trim().replaceAll(/\s+/g, ' '))
    .filter(Boolean);
  const headings = lines.filter((line) => WASTE_HEADING.test(line));

  if (headings.length !== 1) {
    return;
  }

  const start = lines.indexOf(headings[0]!) + 1;
  const end = lines.findIndex(
    (line, index) => index >= start && WASTE_SECTION_END.test(line),
  );
  const rows = lines.slice(start, end === -1 ? lines.length : end);
  const [anchor, details] = rows.slice(-2);

  if (
    !anchor ||
    !details ||
    !/^(?:Residuo Classe Quantidade Unidade Tecnologia)?$/i.test(
      rows.slice(0, -2).join(' '),
    )
  ) {
    return;
  }

  // A second code or quantity can be folded into the description by OCR.
  const waste = /^(\d{6}) - (.+)$/.exec(anchor.replace(/^\d+\. /, ''));
  const fields =
    /^(Classe I{1,2}(?: [AB])?) ([\d.]+,\d+) (Tonelada) ([a-z][a-z -]*)$/i.exec(
      details,
    );

  if (
    !waste ||
    /\d/.test(waste[2]!.replace(CODE_REFERENCE, '')) ||
    !fields ||
    (entry && entry.code !== waste[1]) ||
    (entry?.unit && entry.unit.toLowerCase() !== fields[3]!.toLowerCase())
  ) {
    return;
  }

  const quantity = parseBrazilianNumber(fields[2]!);

  if (quantity === undefined) {
    return;
  }

  return {
    classification: fields[1]!,
    code: waste[1]!,
    description: waste[2]!,
    quantity,
    technology: fields[4]!,
    unit: fields[3]!,
  };
};

const CDF_SINFAT_CONFIG: CdfParseConfig = {
  issueDatePatterns: [/Declaracao[\s\S]*?(\d{2}\/\d{2}\/\d{4})/i],
  mtrDigitRange: { max: 10, min: 9 },
  mtrSectionPattern:
    // eslint-disable-next-line sonarjs/slow-regex
    /MTRs?\s+incluidos\s*\n([\s\S]*?)(?=\nNome\s+do\s+Responsavel|$)/i,
  patterns: {
    // eslint-disable-next-line sonarjs/slow-regex
    documentNumber: /CDF\s*(?:n[°º])?\s*:?\s*(\d+(?:\/\d{2,4})?)/i,
    // eslint-disable-next-line sonarjs/slow-regex
    environmentalLicense: /Licenca\s*Ambiental\s*:?\s*([a-z0-9\-/]+)/i,

    generatorAddress:
      /Endereco\s*:\s*((?:[\dºª]+[^\S\r\n]+)?(?!MTR)[a-z].*?\S)\s+Municipio\s*:\s*(\S.*?\S)\s+UF\s*:\s*(\w{2})/i,
    // eslint-disable-next-line sonarjs/slow-regex
    generatorName: /Razao\s*Social\s*:\s*(.+?)\s+CPF\/CNPJ/is,
    generatorTaxId:
      // eslint-disable-next-line sonarjs/regex-complexity
      /Razao\s*Social\s*:[\s\S]*?CPF\/CNPJ\s*:\s*(\d{2}[\d.]+\/\d{4}-\d{2}|\d{3}\.?\d{3}\.?\d{3}-?\d{2})/i,
    processingPeriod:
      /Periodo\s*:\s*(\d{2}\/\d{2}\/\d{4}\s+ate\s+\d{2}\/\d{2}\/\d{4})/is,
    recyclerPreamble:
      /^(.+?),\s*CPF\/CNPJ\s+(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\s+certifica/m,
  },
  recoverGeneratorAddress: (blocks) =>
    recoverWrappedGeneratorAddress(blocks) ??
    recoverBlankGeneratorStreet(blocks),
  recoverWasteEntry: recoverSplitWasteEntry,
  wasteTable: {
    anchorColumn: 'waste',
    // eslint-disable-next-line sonarjs/slow-regex
    codePattern: /^(?:\d+\.\s*)?(\d{6})\s*-?\s*(.+)/,
    headerDefs: [
      { headerPattern: /^Res[ií]duo$/i, name: 'waste' },
      { headerPattern: /^Classe$/i, name: 'classification' },
      { headerPattern: /^Quantidade$/i, name: 'quantity' },
      { headerPattern: /^Unidade$/i, name: 'unit' },
      { headerPattern: /^Tecnologia$/i, name: 'technology' },
    ],
    tableEndPattern: WASTE_SECTION_END,
    technologyColumn: 'technology',
  },
};

export class CdfSinfatParser implements DocumentParser<CdfExtractedData> {
  readonly documentType = 'recyclingManifest' as const;
  readonly layoutId = 'cdf-sinfat' as NonEmptyString;
  readonly textractMode = 'detect' as const;

  getMatchScore(extractionResult: TextExtractionResult): number {
    return calculateMatchScore(
      stripAccents(extractionResult.rawText),
      SIGNATURE_PATTERNS,
    );
  }

  parse(
    extractionResult: TextExtractionResult,
  ): ExtractionOutput<CdfExtractedData> {
    return parseCdfDocument(
      extractionResult,
      this.getMatchScore(extractionResult),
      CDF_SINFAT_CONFIG,
    );
  }
}

registerParser('recyclingManifest', 'cdf-sinfat', CdfSinfatParser);
