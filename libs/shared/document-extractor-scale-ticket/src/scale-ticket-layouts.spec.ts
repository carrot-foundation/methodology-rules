import type { NonEmptyString } from '@carrot-fndn/shared/types';

import { createDocumentExtractor } from '@carrot-fndn/shared/document-extractor';
import {
  stubTextExtractionResult,
  stubTextExtractionResultWithBlocks,
  type TextExtractionResult,
  type TextExtractor,
} from '@carrot-fndn/shared/text-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import './index';
import {
  stubLayout1TicketText,
  stubPesagemManualText,
  stubToledoGuardianText,
} from './scale-ticket.stubs';

const ALL_LAYOUTS = [
  'layout-1',
  'pesagem-manual',
  'toledo-guardian',
  'net-invoice-comparison',
  'peso-manual-columns',
] as NonEmptyString[];

const INVOICE_LAYOUT = 'net-invoice-comparison';
const MANUAL_COLUMNS_LAYOUT = 'peso-manual-columns';

const stubInvoiceComparison = () =>
  [
    'Ticket de pesagem',
    'ENTRADA',
    'Data: 01/02/2025',
    '28440',
    'Peso (kg):',
    'SAÍDA',
    'Peso (kg):',
    '13760',
    'PESO LÍQUIDO (COMPARAR COM A NF)',
    'Peso Líquido',
    '14680',
    '(Kg):',
    'Peso da NF(kg): 14500',
    'Diferença de origem(kg): 180',
  ].join('\n');

const MANUAL_LABELS = [
  'PESO MANUAL',
  'Entrada Balança:',
  'Saída Balança:',
  'Peso',
];
const MANUAL_COLUMNS = [
  { column: 0.1, text: 'Entrada:' },
  { column: 0.4, text: 'Saída:' },
  { column: 0.7, text: 'Líquido:' },
  { column: 0.85, text: '6.400' },
  { column: 0.25, text: '19.825' },
  { column: 0.55, text: '13.425' },
];

const stubManualColumns = (
  entries: Array<{
    column: number;
    row?: number;
    text: string;
  }> = MANUAL_COLUMNS,
  rotated = false,
) =>
  stubTextExtractionResultWithBlocks(
    [...MANUAL_LABELS, ...entries.map(({ text }) => text)].join('\n'),
    [
      { blockType: 'PAGE', text: '' },
      { text: 'Observação' },
      ...entries.map(({ column, row = 0.5, text }) => ({
        boundingBox: rotated
          ? { height: 0.05, left: row, top: column, width: 0.01 }
          : { height: 0.01, left: column, top: row, width: 0.05 },
        text,
      })),
    ],
  );

describe('scale ticket layout selection', () => {
  const textExtractor: TextExtractor = {
    extractText: vi.fn(),
  };
  const extractor = createDocumentExtractor(textExtractor);

  const extract = (
    text: string | TextExtractionResult,
    layouts: NonEmptyString[],
  ) =>
    extractor.extract<ScaleTicketExtractedData>(
      { filePath: 'ticket.jpg' },
      {
        documentType: 'scaleTicket',
        layouts,
        textExtractionResult:
          typeof text === 'string' ? stubTextExtractionResult(text) : text,
      },
    );

  it.each([
    { expectedLayout: 'layout-1', text: stubLayout1TicketText() },
    {
      expectedLayout: 'pesagem-manual',
      text: stubPesagemManualText({
        gross: '12.000',
        net: '2.000',
        tare: '10.000',
      }),
    },
    {
      expectedLayout: 'toledo-guardian',
      text: stubToledoGuardianText({
        firstWeighing: '9500 kg',
        net: '500 kg',
        secondWeighing: '10.000 kg',
      }),
    },
  ])(
    'should select $expectedLayout whatever the configured layout order',
    async ({ expectedLayout, text }) => {
      const forward = await extract(text, ALL_LAYOUTS);
      const reversed = await extract(text, ALL_LAYOUTS.toReversed());

      expect(forward.layoutId).toBe(expectedLayout);
      expect(reversed.layoutId).toBe(expectedLayout);
    },
  );

  it('should parse a layout-1 ticket identically with or without the other layouts', async () => {
    const text = stubLayout1TicketText();

    const layout1Only = await extract(text, ['layout-1'] as NonEmptyString[]);
    const allLayouts = await extract(text, ALL_LAYOUTS);

    expect(allLayouts).toEqual(layout1Only);
    expect(allLayouts.data.netWeight?.parsed.value).toBe(5000);
  });

  it('should read the net weight in the invoice comparison section', async () => {
    const result = await extract(stubInvoiceComparison(), ALL_LAYOUTS);

    expect(result.layoutId).toBe(INVOICE_LAYOUT);
    expect(result.data.netWeight).toMatchObject({
      confidence: 'high',
      parsed: { unit: 'kg', value: 14_680 },
    });
  });

  it('should read a corroborated weight when a weighing label is missing', async () => {
    const text = stubInvoiceComparison()
      .replace('Peso (kg):', 'Observação')
      .replace('Peso (kg):\n13760', 'Peso (kg): 13.760 kg\n0')
      .replace('Peso Líquido\n14680\n(Kg):', 'Peso Líquido (kg): 14.680');

    const result = await extract(text, ALL_LAYOUTS.toReversed());

    expect(result.layoutId).toBe(INVOICE_LAYOUT);
    expect(result.data.netWeight?.parsed.value).toBe(14_680);
  });

  it.each([
    ['a missing entry heading', 'ENTRADA', ''],
    ['a missing exit heading', 'SAÍDA', ''],
    ['a missing comparison heading', 'PESO LÍQUIDO (COMPARAR COM A NF)', ''],
    [
      'missing invoice boundaries',
      'Peso da NF(kg): 14500\nDiferença de origem(kg): 180',
      '',
    ],
    ['a missing net label', 'Peso Líquido\n', ''],
    [
      'a nearby number would override the printed net',
      'Peso Líquido\n14680\n(Kg):',
      'Peso Líquido (kg): 14681\n14680',
    ],
    [
      'a labeled weighing has two conflicting observations',
      '28440\nPeso (kg):',
      'Peso (kg): ilegível\nPeso (kg): 28440',
    ],
    [
      'one of two weighing labels has a detached reading',
      '28440\nPeso (kg):',
      'Peso (kg):\nilegível\nPeso (kg): 28440',
    ],
    ['a mismatched net', '14680', '14681'],
    [
      'competing inline and detached net readings',
      'Peso Líquido\n14680\n(Kg):',
      'Peso Líquido: 14680 kg\n14681',
    ],
    [
      'two detached net readings',
      'Peso Líquido\n14680\n(Kg):',
      'Peso Líquido\n14680\n14681\n(Kg):',
    ],
    ['a malformed weight', '14680', '14.68'],
    [
      'a detached number separated from the net label',
      'Peso Líquido\n14680\n(Kg):',
      'Peso Líquido\nObservação\n14680\n(Kg):',
    ],
    ['an unsafe integer', '14680', '9007199254740993'],
    ['missing entry weight', '28440', 'Observação'],
    ['missing exit weight', '13760', 'Observação'],
    ['zero entry weight', '28440', '0'],
    ['zero exit weight', '13760', '0'],
    ['zero net', '14680', '0'],
    [
      'two net labels',
      'Peso Líquido\n14680',
      'Peso Líquido\nPeso Líquido\n14680',
    ],
  ])(
    'should abstain for %s on an invoice comparison form',
    async (_name, from, to) => {
      const text = stubInvoiceComparison().replace(from, to);
      const result = await extract(text, [INVOICE_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it('should abstain when corroboration requires replacing a labeled weighing', async () => {
    const text = stubInvoiceComparison()
      .replace('28440\nPeso (kg):', 'Peso (kg): 28440\n28441')
      .replace('14680', '14681');

    const result = await extract(text, [INVOICE_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should abstain when the invoice form has two unmatched weighing candidates', async () => {
    const text = stubInvoiceComparison().replace('28440', '28440\n28441');
    const result = await extract(text, [INVOICE_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should abstain when two complete invoice comparison sections are present', async () => {
    const first = stubInvoiceComparison();
    const second = first.replace('28440', '28441').replace('14680', '14681');
    const result = await extract([first, second].join('\n'), [INVOICE_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it.each(['ENTRADA', 'SAÍDA'])(
    'should abstain when a partial invoice form repeats its %s section',
    async (heading) => {
      const text = stubInvoiceComparison().replace(
        heading,
        `${heading}\nObservação\n${heading}`,
      );
      const result = await extract(text, [INVOICE_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it.each(['ENTRADA', 'SAÍDA'])(
    'should abstain when a second %s heading interrupts the net section',
    async (heading) => {
      const text = stubInvoiceComparison().replace(
        'Peso Líquido\n14680',
        `${heading}\nObservação\nPeso Líquido\n14680`,
      );
      const result = await extract(text, [INVOICE_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it('should abstain when the weighing sections span pages', async () => {
    const extraction = stubTextExtractionResultWithBlocks(
      stubInvoiceComparison(),
      [
        { blockType: 'PAGE', text: '' },
        { text: 'ENTRADA' },
        { blockType: 'PAGE', text: '' },
        { text: 'SAÍDA' },
      ],
    );
    const result = await extract(extraction, [INVOICE_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should reconcile the invoice form regardless of configured layout order', async () => {
    const text = stubInvoiceComparison().replace(
      'Peso Líquido\n14680\n(Kg):',
      'Peso Líquido: 14681 kg',
    );

    const forward = await extract(text, ALL_LAYOUTS);
    const reversed = await extract(text, ALL_LAYOUTS.toReversed());

    expect(forward.layoutId).toBe(INVOICE_LAYOUT);
    expect(forward.data.netWeight).toBeUndefined();
    expect(reversed).toEqual(forward);
  });

  it('should abstain in both layout orders when the footer of an invoice form is cropped', async () => {
    const text = stubInvoiceComparison()
      .replace('Peso Líquido\n14680\n(Kg):', 'Peso Líquido: 14681 kg')
      .split('\nPeso da NF')[0]!;

    const forward = await extract(text, ALL_LAYOUTS);
    const reversed = await extract(text, ALL_LAYOUTS.toReversed());

    expect(forward.layoutId).toBe(INVOICE_LAYOUT);
    expect(forward.data.netWeight).toBeUndefined();
    expect(reversed).toEqual(forward);
  });

  it('should abstain when a cropped invoice form repeats its comparison heading before weighing', async () => {
    const text = stubInvoiceComparison()
      .replace('ENTRADA', 'PESO LÍQUIDO (COMPARAR COM A NF)\nENTRADA')
      .replace('Peso Líquido\n14680\n(Kg):', 'Peso Líquido: 14681 kg')
      .split('\nPeso da NF')[0]!;

    const forward = await extract(text, ALL_LAYOUTS);
    const reversed = await extract(text, ALL_LAYOUTS.toReversed());

    expect(forward.data.netWeight).toBeUndefined();
    expect(forward.layoutId).toBe(INVOICE_LAYOUT);
    expect(reversed).toEqual(forward);
  });

  it.each(['ENTRADA', 'SAÍDA'])(
    'should abstain on an invoice form missing the %s section heading',
    async (heading) => {
      const text = stubInvoiceComparison()
        .replace(heading, 'Observação')
        .replace('Peso Líquido\n14680\n(Kg):', 'Peso Líquido: 14681 kg');

      const forward = await extract(text, ALL_LAYOUTS);
      const reversed = await extract(text, ALL_LAYOUTS.toReversed());
      const legacyOnly = await extract(text, ['layout-1']);

      expect(forward.layoutId).toBe(INVOICE_LAYOUT);
      expect(forward.data.netWeight).toBeUndefined();
      expect(reversed).toEqual(forward);
      expect(legacyOnly.data.netWeight).toBeUndefined();
    },
  );

  it('should abstain on an invoice form when only the legacy layout is configured', async () => {
    const text = stubInvoiceComparison().replace(
      'Peso Líquido\n14680\n(Kg):',
      'Peso Líquido: 14681 kg',
    );
    const result = await extract(text, ['layout-1']);

    expect(result.data.netWeight).toBeUndefined();
  });

  it.each([
    { headings: '', name: 'only the header' },
    { headings: 'ENTRADA\nSAÍDA', name: 'the header and section headings' },
  ])('should preserve the legacy reading for $name', async ({ headings }) => {
    const text = [
      stubLayout1TicketText(),
      headings,
      'PESO LÍQUIDO (COMPARAR COM A NF)',
    ].join('\n');
    const result = await extract(text, ALL_LAYOUTS.toReversed());

    expect(result.layoutId).toBe('layout-1');
    expect(result.data.netWeight?.parsed.value).toBe(5000);
  });

  it.each([false, true])(
    'should read the net column in OCR line order with rotation=%s',
    async (rotated) => {
      const extraction = stubManualColumns(
        [...MANUAL_COLUMNS, { column: 0.82, row: 0.56, text: '7.200' }],
        rotated,
      );

      const result = await extract(extraction, ALL_LAYOUTS.toReversed());

      expect(result.layoutId).toBe(MANUAL_COLUMNS_LAYOUT);
      expect(result.data.netWeight).toMatchObject({
        confidence: 'high',
        parsed: { unit: 'kg', value: 6400 },
      });
    },
  );

  it.each([
    ['missing net label', 'Líquido:', 'Observação:', 0.7, 0.5],
    ['misordered exit column', 'Saída:', 'Saída:', 0.8, 0.5],
    ['misaligned exit column', 'Saída:', 'Saída:', 0.4, 0.56],
    ['unbalanced reading', '6.400', '6.600', 0.85, 0.5],
    ['zero net', '6.400', '0', 0.85, 0.5],
    ['missing entry value', '19.825', 'Observação', 0.25, 0.5],
    ['missing exit value', '13.425', 'Observação', 0.55, 0.5],
    ['missing net value', '6.400', 'Observação', 0.85, 0.5],
  ])(
    'should abstain for %s on a manual-column ticket',
    async (_name, from, text, column, row) => {
      const entries = MANUAL_COLUMNS.map((entry) =>
        entry.text === from ? { column, row, text } : entry,
      );

      const result = await extract(stubManualColumns(entries), [
        MANUAL_COLUMNS_LAYOUT,
      ]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it('should abstain when more than one number overlaps the net column', async () => {
    const extraction = stubManualColumns([
      ...MANUAL_COLUMNS,
      { column: 0.91, text: '7.200' },
    ]);
    const result = await extract(extraction, [MANUAL_COLUMNS_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should abstain when zero and a positive reading overlap one weight column', async () => {
    const extraction = stubManualColumns([
      ...MANUAL_COLUMNS,
      { column: 0.28, text: '0' },
    ]);
    const result = await extract(extraction, [MANUAL_COLUMNS_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should abstain when the manual ticket has two complete rows', async () => {
    const secondRow = MANUAL_COLUMNS.map((entry) => ({
      ...entry,
      row: 0.6,
    }));
    const extraction = stubManualColumns([...MANUAL_COLUMNS, ...secondRow]);
    const result = await extract(extraction, [MANUAL_COLUMNS_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should abstain when the manual heading and weight row are on different pages', async () => {
    const extraction = stubManualColumns();

    extraction.blocks.unshift(
      { blockType: 'PAGE', id: 'first-page' },
      { blockType: 'LINE', id: 'manual-title', text: 'PESO MANUAL' },
    );
    const result = await extract(extraction, [MANUAL_COLUMNS_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should abstain from a manually configured layout lacking its form signature', async () => {
    const extraction = stubManualColumns();

    extraction.rawText = extraction.rawText.replace(
      'PESO MANUAL',
      'OUTRO FORMULÁRIO',
    );
    const result = await extract(extraction, [MANUAL_COLUMNS_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });
});
