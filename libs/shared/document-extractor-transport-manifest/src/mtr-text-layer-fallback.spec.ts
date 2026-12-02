import type { NonEmptyString } from '@carrot-fndn/shared/types';

import {
  clearRegistry,
  createDocumentExtractor,
  registerParser,
} from '@carrot-fndn/shared/document-extractor';
import {
  pdfTextLayerExtractor,
  stubImageOnlyPdf,
  type StubPdfLine,
  stubPdfWithLines,
  stubTextExtractionResult,
  stubTextExtractionResultWithBlocks,
} from '@carrot-fndn/shared/text-extractor';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { MtrExtractedData } from './transport-manifest.types';

import { MtrSigorParser } from './mtr-sigor.parser';
import { MtrSinfatParser } from './mtr-sinfat.parser';

const GENERATOR_TAX_ID = '12.345.678/0001-90';
const HAULER_TAX_ID = '98.765.432/0001-10';
const OTHER_HAULER_TAX_ID = '55.666.777/0001-88';
const RECEIVER_TAX_ID = '11.222.333/0001-44';

const mtrLines = ({
  generatorCity = { text: 'Município: São Gabriel' },
  generatorTaxId,
  haulerTaxId = { text: `CNPJ: ${HAULER_TAX_ID}` },
  receiverTaxId = { text: `CNPJ: ${RECEIVER_TAX_ID}` },
}: {
  generatorCity?: StubPdfLine;
  generatorTaxId: StubPdfLine;
  haulerTaxId?: StubPdfLine;
  receiverTaxId?: StubPdfLine;
}): StubPdfLine[] => [
  { text: 'Manifesto de Transporte de Residuos' },
  { text: 'Fundacao Estadual de Protecao Ambiental' },
  { text: 'MTR nº 0124048986' },
  { text: 'Data de Emissao: 15/03/2024' },
  { text: 'Gerador' },
  { text: 'EMPRESA GERADORA LTDA' },
  generatorTaxId,
  { text: 'Endereco: Rua Industrial, 100' },
  generatorCity,
  { text: 'UF: RS' },
  { text: 'Transportador' },
  { text: 'TRANSPORTES AMBIENTAIS S.A.' },
  haulerTaxId,
  { text: 'Endereco: Av. Brasil, 500' },
  { text: 'Municipio: Porto Alegre' },
  { text: 'UF: RS' },
  { text: 'Destinatario' },
  { text: 'RECICLAGEM SUSTENTAVEL LTDA' },
  receiverTaxId,
  { text: 'Endereco: Rod. BR-116, Km 20' },
  { text: 'Municipio: Curitiba' },
  { text: 'UF: PR' },
];

const toText = (lines: readonly StubPdfLine[]): NonEmptyString =>
  lines.map((line) => line.text).join('\n');

const ocrLines = mtrLines({
  generatorCity: { text: '' },
  generatorTaxId: { text: 'CNPJ:' },
  receiverTaxId: { text: 'CNPJ:' },
});

const extractOcrOnly = () =>
  createDocumentExtractor({
    extractText: () => Promise.reject(new Error('not used')),
  }).extract<MtrExtractedData>(
    { filePath: 'unused' },
    {
      documentType: 'transportManifest',
      layouts: ['mtr-sinfat' as NonEmptyString],
      textExtractionResult: stubTextExtractionResult(toText(ocrLines)),
    },
  );

describe('MTR PDF text-layer fallback', () => {
  let directory: string;

  const extract = async (pdf: Uint8Array, ocrText = toText(ocrLines)) => {
    const filePath = path.join(directory, 'mtr.pdf');

    await writeFile(filePath, pdf);

    return createDocumentExtractor(
      { extractText: () => Promise.reject(new Error('not used')) },
      pdfTextLayerExtractor,
    ).extract<MtrExtractedData>(
      { filePath },
      {
        documentType: 'transportManifest',
        layouts: ['mtr-sinfat' as NonEmptyString],
        textExtractionResult: stubTextExtractionResult(ocrText),
      },
    );
  };

  beforeEach(async () => {
    clearRegistry();
    registerParser('transportManifest', 'mtr-sinfat', MtrSinfatParser);
    directory = await mkdtemp(path.join(os.tmpdir(), 'mtr-text-layer-'));
  });

  afterEach(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it('should fill a tax id and an accented-label city OCR missed from the visible text layer', async () => {
    const result = await extract(
      await stubPdfWithLines(
        mtrLines({ generatorTaxId: { text: `CNPJ: ${GENERATOR_TAX_ID}` } }),
      ),
    );

    expect(result.data.generator?.taxId).toMatchObject({
      confidence: 'high',
      parsed: GENERATOR_TAX_ID,
    });
    expect(result.data.generator?.city).toMatchObject({
      confidence: 'high',
      parsed: 'Sao Gabriel',
    });
    expect(result.data.lowConfidenceFields).not.toContain('generator.taxId');
    expect(result.reviewReasons.map(({ code }) => code)).not.toContain(
      'LOW_CONFIDENCE_GENERATOR.TAX_ID',
    );
  });

  it('should drop only a tax id drawn in invisible mode', async () => {
    const result = await extract(
      await stubPdfWithLines(
        mtrLines({
          generatorTaxId: {
            concealment: 'invisible-mode',
            text: `CNPJ: ${GENERATOR_TAX_ID}`,
          },
        }),
      ),
    );

    expect(result.data.generator?.taxId.parsed).toBe('');
    expect(result.data.lowConfidenceFields).toContain('generator.taxId');
    expect(result.data.receiver?.taxId.parsed).toBe(RECEIVER_TAX_ID);
  });

  it.each(['clipped', 'white', 'off-page', 'covered', 'under-image'] as const)(
    'should drop the whole text layer when a tax id is painted %s',
    async (concealment) => {
      const textLayerSpy = vi.spyOn(pdfTextLayerExtractor, 'extractText');
      const result = await extract(
        await stubPdfWithLines(
          mtrLines({
            generatorTaxId: { concealment, text: `CNPJ: ${GENERATOR_TAX_ID}` },
          }),
        ),
      );

      expect(result).toEqual(await extractOcrOnly());
      await expect(textLayerSpy.mock.results[0]?.value).rejects.toThrow();
    },
  );

  it('should fill nothing and flag review when a high-confidence OCR field disagrees', async () => {
    const result = await extract(
      await stubPdfWithLines(
        mtrLines({
          generatorTaxId: { text: `CNPJ: ${GENERATOR_TAX_ID}` },
          haulerTaxId: { text: `CNPJ: ${OTHER_HAULER_TAX_ID}` },
        }),
      ),
    );

    expect(result.data.generator?.taxId.parsed).toBe('');
    expect(result.reviewRequired).toBe(true);
    expect(result.reviewReasons).toContainEqual({
      code: 'TEXT_LAYER_MISMATCH',
      description: expect.stringContaining('hauler.taxId') as string,
    });
  });

  it('should ignore a disagreeing value that is not visible', async () => {
    const result = await extract(
      await stubPdfWithLines(
        mtrLines({
          generatorTaxId: { text: `CNPJ: ${GENERATOR_TAX_ID}` },
          haulerTaxId: {
            concealment: 'invisible-mode',
            text: `CNPJ: ${OTHER_HAULER_TAX_ID}`,
          },
        }),
      ),
    );

    expect(result.data.generator?.taxId.parsed).toBe(GENERATOR_TAX_ID);
    expect(result.reviewReasons.map(({ code }) => code)).not.toContain(
      'TEXT_LAYER_MISMATCH',
    );
  });

  it('should return the OCR-only output for an image-only PDF', async () => {
    const textLayerSpy = vi.spyOn(pdfTextLayerExtractor, 'extractText');

    expect(await extract(await stubImageOnlyPdf())).toEqual(
      await extractOcrOnly(),
    );
    await expect(textLayerSpy.mock.results[0]?.value).rejects.toThrow();
  });
});

describe('SIGOR transport date in the PDF text layer', () => {
  const dateLabel = {
    boundingBox: { height: 0.01, left: 0.71, top: 0.38, width: 0.12 },
    text: 'Data do transporte:',
  };
  const signatureLabel = {
    boundingBox: { height: 0.01, left: 0.73, top: 0.43, width: 0.14 },
    text: 'assinatura do responsável',
  };
  type SigorLine = Parameters<
    typeof stubTextExtractionResultWithBlocks
  >[1][number] & {
    confidence?: number;
  };
  const toExtraction = (lines: SigorLine[], number = '12345') => {
    const extraction = stubTextExtractionResultWithBlocks(
      [`MTR n° ${number}`, 'CETESB', ...lines.map(({ text }) => text)].join(
        '\n',
      ),
      lines,
    );

    return {
      ...extraction,
      blocks: extraction.blocks.map((block, index) => ({
        ...block,
        confidence: lines.at(index)?.confidence ?? 99,
      })),
    };
  };

  beforeEach(() => {
    clearRegistry();
    registerParser('transportManifest', 'mtr-sigor', MtrSigorParser);
  });

  const extract = (
    ocr: ReturnType<typeof toExtraction>,
    textLayer = toExtraction([dateLabel, signatureLabel]),
  ) =>
    createDocumentExtractor(
      { extractText: () => Promise.resolve(ocr) },
      { extractText: () => Promise.resolve(textLayer) },
    ).extract<MtrExtractedData>(
      { filePath: 'unused' },
      {
        documentType: 'transportManifest',
        layouts: ['mtr-sigor' as NonEmptyString],
      },
    );

  it('should confirm a blank transport date when OCR cannot bound the date label', async () => {
    const ocr = toExtraction([dateLabel]);

    const ocrData = new MtrSigorParser().parse(ocr).data;

    expect(ocrData.transportDate).toEqual({ confidence: 'low', parsed: '' });
    expect(ocrData.blankFields).toBeUndefined();
    expect(ocrData.lowConfidenceFields).toContain('transportDate');

    const result = await extract(ocr);

    expect(result.data.transportDate).toEqual({
      blank: true,
      confidence: 'low',
      parsed: '',
    });
    expect(result.data.blankFields).toContain('transportDate');
    expect(result.data.lowConfidenceFields).not.toContain('transportDate');
    expect(result.reviewReasons.map(({ code }) => code)).toContain(
      'BLANK_FIELD_TRANSPORT_DATE',
    );
    expect(result.reviewReasons.map(({ code }) => code)).not.toContain(
      'LOW_CONFIDENCE_TRANSPORT_DATE',
    );
  });

  it.each([
    {
      bbox: dateLabel.boundingBox,
      scenario: 'inside the label block',
      text: 'Data do transporte: 2?/01/2024',
    },
    {
      bbox: { height: 0.01, left: 0.84, top: 0.38, width: 0.08 },
      scenario: 'beside the label',
      text: '2?/01/2024',
    },
    {
      bbox: { height: 0.01, left: 0.72, top: 0.4, width: 0.08 },
      scenario: 'below the label',
      text: '2?/01/2024',
    },
    {
      bbox: undefined,
      scenario: 'with missing geometry',
      text: '2?/01/2024',
    },
    {
      bbox: { height: 0.01, left: 0.82, top: 0.38, width: 0.08 },
      scenario: 'overlapping the end of the label',
      text: '2?/01/2024',
    },
    {
      bbox: { height: 0.01, left: 0.77, top: 0.38, width: 0.05 },
      includeSignature: false,
      scenario: 'inside the bounding box of a separate label block',
      text: '2?/01/2024',
    },
    {
      bbox: { height: 0.01, left: 0.7, top: 0.38, width: 0.08 },
      includeSignature: false,
      scenario: 'crossing the left edge of the label block',
      text: '2?/01/2024',
    },
    {
      bbox: { height: 0.01, left: 0.77, top: 0.386, width: 0.05 },
      includeSignature: false,
      scenario: 'crossing the bottom edge of the label block',
      text: '2?/01/2024',
    },
    {
      bbox: signatureLabel.boundingBox,
      includeSignature: false,
      scenario: 'in the same line as the signature caption',
      text: `${signatureLabel.text} 2?/01/2024`,
    },
    {
      bbox: { height: 0.01, left: 0.72, top: 0.4, width: 0.08 },
      confidence: 80,
      scenario: 'below the label with no recognized digits',
      text: 'II/OI/ZOZZ',
    },
  ])(
    'should retain review when OCR sees malformed text $scenario',
    async ({ bbox, confidence, includeSignature = true, text }) => {
      const value = {
        ...(bbox && { boundingBox: bbox }),
        ...(confidence && { confidence }),
        text,
      };
      const lines = text.startsWith(dateLabel.text)
        ? [value, signatureLabel]
        : [dateLabel, value, ...(includeSignature ? [signatureLabel] : [])];
      const result = await extract(toExtraction(lines));

      expect(result.data.transportDate?.blank).toBeUndefined();
      expect(result.reviewReasons.map(({ code }) => code)).toContain(
        'LOW_CONFIDENCE_TRANSPORT_DATE',
      );
    },
  );

  it.each([
    { blockType: 'LINE', scenario: 'malformed text', text: 'II/OI/ZOZZ' },
    { blockType: 'IMAGE', scenario: 'a raster image', text: '' },
    { blockType: 'DRAWING', scenario: 'a drawing', text: '' },
    {
      blockType: 'DRAWING',
      height: 0,
      scenario: 'a horizontal stroke',
      text: '',
    },
    { blockType: 'DRAWING', scenario: 'a vertical stroke', text: '', width: 0 },
  ])(
    'should retain review when the PDF date box contains $scenario',
    async ({ blockType, height = 0.01, text, width = 0.06 }) => {
      const result = await extract(
        toExtraction([dateLabel]),
        toExtraction([
          dateLabel,
          {
            blockType,
            boundingBox: { height, left: 0.74, top: 0.4, width },
            text,
          },
          signatureLabel,
        ]),
      );

      expect(result.data.transportDate?.blank).toBeUndefined();
      expect(result.reviewReasons.map(({ code }) => code)).toContain(
        'LOW_CONFIDENCE_TRANSPORT_DATE',
      );
    },
  );

  it.each(['Telefone: 1000', 'Endereço: Rua Modelo, 101'])(
    'should retain an unboxed OCR value after %s in another column',
    async (text) => {
      const ocr = toExtraction([
        dateLabel,
        {
          boundingBox: { height: 0.01, left: 0.2, top: 0.4, width: 0.08 },
          text,
        },
        { text: '2?/01/2024' },
      ]);

      const result = await extract(ocr);

      expect(result.data.transportDate?.blank).toBeUndefined();
      expect(result.reviewReasons.map(({ code }) => code)).toContain(
        'LOW_CONFIDENCE_TRANSPORT_DATE',
      );
    },
  );

  it('should retain an unboxed OCR value that also appears boxed on another page', async () => {
    const ocr = toExtraction([
      { blockType: 'PAGE', text: '' },
      dateLabel,
      { text: '2?/01/2024' },
      { blockType: 'PAGE', text: '' },
      {
        boundingBox: { height: 0.01, left: 0.2, top: 0.1, width: 0.08 },
        text: '2?/01/2024',
      },
    ]);

    const result = await extract(ocr);

    expect(result.data.transportDate?.blank).toBeUndefined();
    expect(result.reviewReasons.map(({ code }) => code)).toContain(
      'LOW_CONFIDENCE_TRANSPORT_DATE',
    );
  });

  it('should retain a boxed malformed OCR value when the date label has no geometry', async () => {
    const ocr = toExtraction([
      { text: dateLabel.text },
      {
        boundingBox: { height: 0.01, left: 0.74, top: 0.4, width: 0.06 },
        text: '2?/01/2024',
      },
      signatureLabel,
    ]);

    const result = await extract(ocr);

    expect(result.data.transportDate?.blank).toBeUndefined();
    expect(result.reviewReasons.map(({ code }) => code)).toContain(
      'LOW_CONFIDENCE_TRANSPORT_DATE',
    );
  });

  it('should keep the date under review when the PDF document number disagrees with OCR', async () => {
    const result = await extract(
      toExtraction([dateLabel]),
      toExtraction([dateLabel, signatureLabel], '67890'),
    );

    expect(result.data.transportDate?.blank).toBeUndefined();
    expect(result.reviewReasons.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        'LOW_CONFIDENCE_TRANSPORT_DATE',
        'TEXT_LAYER_MISMATCH',
      ]),
    );
  });
});
