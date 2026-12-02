import { createDocumentExtractor } from '@carrot-fndn/shared/document-extractor';
import {
  stubTextExtractionResult,
  stubTextExtractionResultWithBlocks,
  type TextExtractionResult,
} from '@carrot-fndn/shared/text-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import './index';

const AVULSA_LAYOUT = 'pesagem-avulsa';
const TARE_GROSS_LAYOUT = 'weighing-tare-gross';
const LAYOUTS = [
  'layout-1',
  'pesagem-manual',
  'toledo-guardian',
  AVULSA_LAYOUT,
  TARE_GROSS_LAYOUT,
];

const stubAvulsaTicket = () =>
  [
    'Pesagem Avulsa',
    'Pesagem',
    'Peso',
    'Data/Hora',
    'Método',
    'Usuário',
    '1°',
    '12.390',
    '22/04/2025 06:12:34',
    'Motorista:',
    '2°',
    '28.945',
    '22/04/2025 07:04:20',
    'Motorista:',
    'Peso Líquido',
    '16.555',
    'Peso da N.F.',
    'Diferença',
    '-16.555',
  ].join('\n');

const WEIGHT_ROWS = [
  { label: 'Peso Tara:', position: 0.42, value: '10.560 kg' },
  { label: 'Peso Bruto:', position: 0.47, value: '29.230 kg' },
  { label: 'Peso Líquido:', position: 0.52, value: '18.670 kg' },
];

interface WeightRow {
  inline?: boolean;
  label: string;
  position: number;
  value: string;
}

const stubTareGrossTicket = (
  rows: WeightRow[] = WEIGHT_ROWS,
  rotated = false,
) => {
  const block = (
    text: string,
    position: number,
    left: number,
    width: number,
  ) => ({
    boundingBox: rotated
      ? { height: width, left: 1 - position, top: left, width: 0.012 }
      : { height: 0.012, left, top: position, width },
    text,
  });
  const blocks = rows.flatMap(({ inline, label, position, value }) =>
    inline
      ? [block(`${label} ${value}`, position, 0.11, 0.24)]
      : [block(label, position, 0.11, 0.1), block(value, position, 0.3, 0.06)],
  );

  return stubTextExtractionResultWithBlocks(
    [
      'Ticket: 001234/25',
      'Peso Nota Fiscal:',
      ...blocks.map(({ text }) => text),
      'Quebra: 18.670 kg',
    ].join('\n'),
    blocks,
  );
};

describe('additional scale ticket layouts', () => {
  const extractor = createDocumentExtractor({ extractText: vi.fn() });

  const extract = (
    textExtractionResult: TextExtractionResult,
    layouts = LAYOUTS,
  ) =>
    extractor.extract<ScaleTicketExtractedData>(
      { filePath: 'ticket.jpg' },
      { documentType: 'scaleTicket', layouts, textExtractionResult },
    );

  it('should read the net weight from the numbered weighing table', async () => {
    const result = await extract(stubTextExtractionResult(stubAvulsaTicket()));

    expect(result.layoutId).toBe(AVULSA_LAYOUT);
    expect(result.data.netWeight).toMatchObject({
      confidence: 'high',
      parsed: { unit: 'kg', value: 16_555 },
    });
  });

  it('should read the net from the tare and gross weight slip', async () => {
    const result = await extract(stubTareGrossTicket(), LAYOUTS.toReversed());

    expect(result.layoutId).toBe(TARE_GROSS_LAYOUT);
    expect(result.data.netWeight).toMatchObject({
      confidence: 'high',
      parsed: { unit: 'kg', value: 18_670 },
    });
  });

  it('should retain the dated readings when an ordinal and unrelated net line are clipped', async () => {
    const text = stubAvulsaTicket()
      .replace('1°\n', '')
      .replace('16.555\nPeso da N.F.', '16.555\nObservação\nPeso da N.F.');
    const result = await extract(stubTextExtractionResult(text), [
      AVULSA_LAYOUT,
    ]);

    expect(result.data.netWeight?.parsed.value).toBe(16_555);
  });

  it.each([
    ['a missing title', 'Pesagem Avulsa', ''],
    ['a missing table', '\nPesagem\n', '\n'],
    ['a missing invoice boundary', 'Peso da N.F.', ''],
    [
      'a table before its title',
      'Pesagem Avulsa\nPesagem',
      'Pesagem\nPesagem Avulsa',
    ],
    [
      'a net label above the table',
      'Pesagem Avulsa',
      'Peso Líquido\nPesagem Avulsa',
    ],
    [
      'an invoice boundary before the net',
      'Peso Líquido',
      'Peso da N.F.\nPeso Líquido',
    ],
    ['two ticket titles', 'Pesagem Avulsa', 'Pesagem Avulsa\nPesagem Avulsa'],
    ['two weighing tables', '\nPesagem\n', '\nPesagem\nPesagem\n'],
    ['two net labels', 'Peso Líquido', 'Peso Líquido\nPeso Líquido'],
    ['a missing dated reading', '22/04/2025 06:12:34', ''],
    ['a net with no numeric observation', '16.555', 'Observação'],
    ['two net observations', '16.555', '16.555\n16.556'],
    ['a malformed net observation', '16.555', '16.55'],
    ['an unsafe integer', '16.555', '9007199254740993'],
    ['a missing first weight', '12.390', 'Peso'],
    ['a missing second weight', '28.945', 'Peso'],
    ['a zero first weight', '12.390', '0'],
    ['a zero second weight', '28.945', '0'],
    ['a zero net weight', '16.555', '0'],
    ['a mismatched net weight', '16.555', '16.556'],
  ])(
    'should abstain for %s on a numbered weighing ticket',
    async (_name, from, to) => {
      const text = stubAvulsaTicket().replace(from, to);
      const result = await extract(stubTextExtractionResult(text), [
        AVULSA_LAYOUT,
      ]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it('should identify the rotated slip with joined, grouped and dated weight lines', async () => {
    const rectifiedRows = [
      {
        inline: true,
        label: 'Peso Tara:',
        position: 0.42,
        value: '10.560 kg 22/04/2025 06:12',
      },
      { label: 'o Bruto:', position: 0.47, value: '29.230' },
      { label: 'Líquido:', position: 0.52, value: '18.670 kg' },
    ];
    const extraction = stubTareGrossTicket(rectifiedRows, true);
    extraction.blocks.reverse();
    const result = await extract(extraction, LAYOUTS);

    expect(result.layoutId).toBe(TARE_GROSS_LAYOUT);
    expect(result.data.netWeight?.parsed.value).toBe(18_670);
  });

  it.each([
    ['a missing tare number', '10.560 kg', 'Observação', 0.42],
    ['a missing gross number', '29.230 kg', 'Observação', 0.47],
    ['a missing net number', '18.670 kg', '0', 0.52],
    ['zero tare', '10.560 kg', '0 kg', 0.42],
    ['zero net', '18.670 kg', '0 kg', 0.52],
    ['mismatched net', '18.670 kg', '18.671 kg', 0.52],
    ['gross above tare', '29.230 kg', '29.230 kg', 0.37],
    ['gross below net', '29.230 kg', '29.230 kg', 0.57],
  ])(
    'should abstain for %s on a tare and gross slip',
    async (_name, from, value, position) => {
      const rows = WEIGHT_ROWS.map((row) =>
        row.value === from ? { ...row, position, value } : row,
      );
      const result = await extract(stubTareGrossTicket(rows), [
        TARE_GROSS_LAYOUT,
      ]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it.each(['Peso Tara:', 'Peso Bruto:', 'Peso Líquido:'])(
    'should abstain when %s lacks a unique bounding box',
    async (label) => {
      const extraction = stubTareGrossTicket();
      extraction.blocks = extraction.blocks.map((block) =>
        block.text === label ? { id: block.id, text: label } : block,
      );
      const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it('should abstain when a separate reading competes with the net weight', async () => {
    const extraction = stubTareGrossTicket();
    extraction.blocks.push({
      blockType: 'LINE',
      boundingBox: { height: 0.012, left: 0.4, top: 0.52, width: 0.06 },
      id: 'competing-net',
      text: '0 kg',
    });
    const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it.each([
    'Peso Tara:',
    'Peso Bruto:',
    'Peso Líquido:',
    'Peso Nota Fiscal:',
    'Quebra:',
  ])(
    'should recognize only the supported tare and gross form when %s is cropped',
    async (line) => {
      const extraction = stubTareGrossTicket();
      extraction.rawText = extraction.rawText.replace(line, '');
      const result = await extract(extraction, [TARE_GROSS_LAYOUT]);
      const remainsSupported =
        line === 'Peso Nota Fiscal:' || line === 'Quebra:';

      expect(result.data.netWeight?.parsed.value).toBe(
        remainsSupported ? 18_670 : undefined,
      );
    },
  );

  it('should abstain when both form-specific markers are missing', async () => {
    const extraction = stubTareGrossTicket();
    extraction.rawText = extraction.rawText
      .replace('Peso Nota Fiscal:', '')
      .replace('Quebra:', '');
    const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it.each([
    [AVULSA_LAYOUT, stubTextExtractionResult(stubAvulsaTicket())],
    [TARE_GROSS_LAYOUT, stubTareGrossTicket()],
  ] as const)(
    'should abstain when %s spans multiple pages',
    async (layout, extraction) => {
      extraction.blocks.unshift(
        { blockType: 'PAGE', id: 'one' },
        { blockType: 'PAGE', id: 'two' },
      );
      const result = await extract(extraction, [layout]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );
});
