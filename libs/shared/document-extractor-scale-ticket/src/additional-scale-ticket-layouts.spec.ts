import { createDocumentExtractor } from '@carrot-fndn/shared/document-extractor';
import {
  stubTextExtractionResult,
  stubTextExtractionResultWithBlocks,
  type TextExtractionResult,
} from '@carrot-fndn/shared/text-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import './index';
import { stubLayout1TicketText } from './scale-ticket.stubs';

const STANDALONE_WEIGHING_LAYOUT = 'standalone-weighing';
const TARE_GROSS_LAYOUT = 'weighing-tare-gross';
const LEGACY_MANUAL_WEIGHING_LAYOUT = 'pesagem-manual';
const LAYOUTS = [
  'layout-1',
  LEGACY_MANUAL_WEIGHING_LAYOUT,
  'toledo-guardian',
  STANDALONE_WEIGHING_LAYOUT,
  TARE_GROSS_LAYOUT,
];

const STANDALONE_TICKET_TITLE = 'Pesagem Avulsa';
const LEGACY_TICKET_TITLE = 'Ticket de pesagem';
const STANDALONE_INVOICE_LABEL = 'Peso da N.F.';
const INVOICE_WEIGHT_LABEL = 'Peso Nota Fiscal';
const TARE_WEIGHT_LABEL = 'Peso Tara:';
const GROSS_WEIGHT_LABEL = 'Peso Bruto:';
const NET_WEIGHT_LABEL = 'Peso Líquido';
const INITIAL_WEIGHING_LABEL = 'Pesagem Inicial:';
const FINAL_WEIGHING_LABEL = 'Pesagem Final:';
const WEIGHING_TABLE_HEADING = 'Pesagem';
const LOSS_LABEL = 'Quebra';
const CROPPED_GROSS_WEIGHT_LABEL = 'o Bruto:';
const CROPPED_NET_WEIGHT_LABEL = 'Líquido:';

const stubStandaloneWeighingTicket = () =>
  [
    STANDALONE_TICKET_TITLE,
    WEIGHING_TABLE_HEADING,
    'Weight',
    'Date/Time',
    'Method',
    'User',
    '1°',
    '12.390',
    '22/04/2025 06:12:34',
    'Driver:',
    '2°',
    '28.945',
    '22/04/2025 07:04:20',
    'Driver:',
    NET_WEIGHT_LABEL,
    '16.555',
    STANDALONE_INVOICE_LABEL,
    'Difference',
    '-16.555',
  ].join('\n');

const withOcrConfidence = (
  extraction: TextExtractionResult,
): TextExtractionResult => ({
  ...extraction,
  blocks: extraction.blocks.map((block) => ({ ...block, confidence: 99 })),
});

const stubBoxedStandaloneWeighingTicket = (rotated = false) => {
  const box = (left: number, top: number, width: number) =>
    rotated
      ? { height: width, left: 1 - top, top: left, width: 0.012 }
      : { height: 0.012, left, top, width };
  const boxes = new Map([
    ['12.390', box(0.3, 0.41, 0.05)],
    ['16.555', box(0.34, 0.55, 0.05)],
    ['22/04/2025 06:12:34', box(0.46, 0.41, 0.16)],
    ['22/04/2025 07:04:20', box(0.46, 0.47, 0.16)],
    ['28.945', box(0.3, 0.47, 0.05)],
    [NET_WEIGHT_LABEL, box(0.11, 0.55, 0.11)],
  ]);
  const rawText = stubStandaloneWeighingTicket();

  return withOcrConfidence(
    stubTextExtractionResultWithBlocks(rawText, [
      { blockType: 'WORD', text: WEIGHING_TABLE_HEADING },
      ...rawText.split('\n').map((text) => {
        const boundingBox = boxes.get(text);

        return { ...(boundingBox && { boundingBox }), text };
      }),
    ]),
  );
};

const WEIGHT_ROWS = [
  { label: TARE_WEIGHT_LABEL, position: 0.42, value: '10.560 kg' },
  { label: GROSS_WEIGHT_LABEL, position: 0.47, value: '29.230 kg' },
  { label: `${NET_WEIGHT_LABEL}:`, position: 0.52, value: '18.670 kg' },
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

  return withOcrConfidence(
    stubTextExtractionResultWithBlocks(
      [
        'Ticket: 001234/25',
        `${INVOICE_WEIGHT_LABEL}:`,
        ...blocks.map(({ text }) => text),
        `${LOSS_LABEL}: 18.670 kg`,
      ].join('\n'),
      blocks,
    ),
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
    const result = await extract(
      stubTextExtractionResult(stubStandaloneWeighingTicket()),
    );

    expect(result.layoutId).toBe(STANDALONE_WEIGHING_LAYOUT);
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
    const text = stubStandaloneWeighingTicket()
      .replace('1°\n', '')
      .replace(
        `16.555\n${STANDALONE_INVOICE_LABEL}`,
        `16.555\nNotes\n${STANDALONE_INVOICE_LABEL}`,
      );
    const result = await extract(stubTextExtractionResult(text), [
      STANDALONE_WEIGHING_LAYOUT,
    ]);

    expect(result.data.netWeight?.parsed.value).toBe(16_555);
  });

  it.each([
    ['a missing title', STANDALONE_TICKET_TITLE, ''],
    ['a missing table', `\n${WEIGHING_TABLE_HEADING}\n`, '\n'],
    ['a missing invoice boundary', STANDALONE_INVOICE_LABEL, ''],
    [
      'a table before its title',
      `${STANDALONE_TICKET_TITLE}\n${WEIGHING_TABLE_HEADING}`,
      `${WEIGHING_TABLE_HEADING}\n${STANDALONE_TICKET_TITLE}`,
    ],
    [
      'a net label above the table',
      STANDALONE_TICKET_TITLE,
      `${NET_WEIGHT_LABEL}\n${STANDALONE_TICKET_TITLE}`,
    ],
    [
      'an invoice boundary before the net',
      NET_WEIGHT_LABEL,
      `${STANDALONE_INVOICE_LABEL}\n${NET_WEIGHT_LABEL}`,
    ],
    [
      'two ticket titles',
      STANDALONE_TICKET_TITLE,
      `${STANDALONE_TICKET_TITLE}\n${STANDALONE_TICKET_TITLE}`,
    ],
    [
      'two weighing tables',
      `\n${WEIGHING_TABLE_HEADING}\n`,
      `\n${WEIGHING_TABLE_HEADING}\n${WEIGHING_TABLE_HEADING}\n`,
    ],
    [
      'two net labels',
      NET_WEIGHT_LABEL,
      `${NET_WEIGHT_LABEL}\n${NET_WEIGHT_LABEL}`,
    ],
    ['a missing dated reading', '22/04/2025 06:12:34', ''],
    ['a net with no numeric observation', '16.555', 'Notes'],
    ['two net observations', '16.555', '16.555\n16.556'],
    ['a malformed net observation', '16.555', '16.55'],
    ['an unsafe integer', '16.555', '9007199254740993'],
    ['a missing first weight', '12.390', 'Weight'],
    ['a missing second weight', '28.945', 'Weight'],
    ['a zero first weight', '12.390', '0'],
    ['a zero second weight', '28.945', '0'],
    ['a zero net weight', '16.555', '0'],
    ['a mismatched net weight', '16.555', '16.556'],
  ])(
    'should abstain for %s on a numbered weighing ticket',
    async (_name, from, to) => {
      const text = stubStandaloneWeighingTicket().replace(from, to);
      const result = await extract(stubTextExtractionResult(text), [
        STANDALONE_WEIGHING_LAYOUT,
      ]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it('should identify the rotated slip with joined, grouped and dated weight lines', async () => {
    const rectifiedRows = [
      {
        inline: true,
        label: TARE_WEIGHT_LABEL,
        position: 0.42,
        value: '10.560 kg 22/04/2025 06:12',
      },
      { label: CROPPED_GROSS_WEIGHT_LABEL, position: 0.47, value: '29.230' },
      { label: CROPPED_NET_WEIGHT_LABEL, position: 0.52, value: '18.670 kg' },
    ];
    const extraction = stubTareGrossTicket(rectifiedRows, true);

    extraction.blocks.reverse();
    const result = await extract(extraction, LAYOUTS);

    expect(result.layoutId).toBe(TARE_GROSS_LAYOUT);
    expect(result.data.netWeight?.parsed.value).toBe(18_670);
  });

  it.each([
    ['a missing tare number', '10.560 kg', 'Notes', 0.42],
    ['a missing gross number', '29.230 kg', 'Notes', 0.47],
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

  it.each([
    { label: TARE_WEIGHT_LABEL, name: 'tare' },
    { label: GROSS_WEIGHT_LABEL, name: 'gross' },
    { label: `${NET_WEIGHT_LABEL}:`, name: 'net' },
  ])(
    'should abstain when the $name label lacks a unique bounding box',
    async ({ label }) => {
      const extraction = stubTareGrossTicket();

      extraction.blocks = extraction.blocks.map((block) =>
        block.text === label ? { id: block.id, text: label } : block,
      );
      const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it.each(['0 kg', '18,671', '18.671,0'])(
    'should abstain when a separate %s reading competes with the net weight',
    async (reading) => {
      const extraction = stubTareGrossTicket();

      extraction.blocks.push({
        blockType: 'LINE',
        boundingBox: { height: 0.012, left: 0.4, top: 0.52, width: 0.06 },
        id: 'competing-net',
        text: reading,
      });
      const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it.each([
    { heading: TARE_WEIGHT_LABEL, name: 'tare', remainsSupported: false },
    { heading: GROSS_WEIGHT_LABEL, name: 'gross', remainsSupported: false },
    { heading: `${NET_WEIGHT_LABEL}:`, name: 'net', remainsSupported: false },
    {
      heading: `${INVOICE_WEIGHT_LABEL}:`,
      name: 'invoice weight',
      remainsSupported: true,
    },
    { heading: `${LOSS_LABEL}:`, name: 'loss', remainsSupported: true },
  ])(
    'should recognize only the supported tare and gross form when the $name label is cropped',
    async ({ heading, remainsSupported }) => {
      const extraction = stubTareGrossTicket();

      extraction.rawText = extraction.rawText.replace(heading, '');
      const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

      expect(result.data.netWeight?.parsed.value).toBe(
        remainsSupported ? 18_670 : undefined,
      );
    },
  );

  it('should abstain when both form-specific markers are missing', async () => {
    const extraction = stubTareGrossTicket();

    extraction.rawText = extraction.rawText
      .replace(`${INVOICE_WEIGHT_LABEL}:`, '')
      .replace(`${LOSS_LABEL}:`, '');
    const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it.each([
    [
      STANDALONE_WEIGHING_LAYOUT,
      stubTextExtractionResult(stubStandaloneWeighingTicket()),
    ],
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

  it.each([false, true])(
    'should read a boxed weighing table with rotation=%s',
    async (rotated) => {
      const result = await extract(stubBoxedStandaloneWeighingTicket(rotated), [
        STANDALONE_WEIGHING_LAYOUT,
      ]);

      expect(result.data.netWeight?.parsed.value).toBe(16_555);
    },
  );

  it.each(['22/04/2025 06:12:34', '22/04/2025 07:04:20', '12.390', '28.945'])(
    'should abstain when the weighing line %s lacks a bounding box',
    async (line) => {
      const extraction = stubBoxedStandaloneWeighingTicket();

      extraction.blocks = extraction.blocks.map((block) =>
        block.text === line
          ? { blockType: 'LINE', id: block.id, text: line }
          : block,
      );
      const result = await extract(extraction, [STANDALONE_WEIGHING_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it.each([
    { duplicate: '12.391', offset: 0, rotated: false, weight: '12.390' },
    { duplicate: '28.946', offset: 0, rotated: true, weight: '28.945' },
    { duplicate: '12.391', offset: 0.06, rotated: false, weight: '12.390' },
    { duplicate: '28.946', offset: 0.06, rotated: true, weight: '28.945' },
    { duplicate: '0', offset: 0.03, rotated: false, weight: '12.390' },
  ])(
    'should abstain when a boxed weighing row has a second weight (rotation=$rotated, offset=$offset)',
    async ({ duplicate, offset, rotated, weight }) => {
      const extraction = stubBoxedStandaloneWeighingTicket(rotated);
      const index = extraction.blocks.findIndex(({ text }) => text === weight);
      const block = extraction.blocks[index]!;
      const box = block.boundingBox!;

      extraction.blocks.splice(index, 0, {
        ...block,
        boundingBox: rotated
          ? { ...box, top: box.top - offset }
          : { ...box, left: box.left - offset },
        id: 'competing-weighing',
        text: duplicate,
      });

      const result = await extract(extraction, [STANDALONE_WEIGHING_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it.each([
    { duplicate: '12.391', net: '16.555', rotated: false, selected: '12.390' },
    { duplicate: '12391', net: '16.555', rotated: true, selected: '12390' },
    { duplicate: '9999', net: '18.945', rotated: false, selected: '10000' },
  ])(
    'should abstain when $selected moves closer to the date (rotation=$rotated)',
    async ({ duplicate, net, rotated, selected }) => {
      const extraction = stubBoxedStandaloneWeighingTicket(rotated);
      const index = extraction.blocks.findIndex(
        ({ text }) => text === '12.390',
      );
      const weight = extraction.blocks[index]!;
      const date = extraction.blocks[index + 1]!;
      const weightBox = weight.boundingBox!;
      const dateBox = date.boundingBox!;
      const printedNet = extraction.blocks.find(
        ({ text }) => text === '16.555',
      )!;

      printedNet.text = net;
      weight.boundingBox = rotated
        ? { ...weightBox, top: 0.4 }
        : { ...weightBox, left: 0.4 };
      weight.text = selected;
      date.boundingBox = rotated
        ? { ...dateBox, height: 0.1 }
        : { ...dateBox, width: 0.1 };
      extraction.blocks.splice(index, 0, {
        ...weight,
        boundingBox: weightBox,
        id: 'alternative-row-weight',
        text: duplicate,
      });

      const result = await extract(extraction, [STANDALONE_WEIGHING_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it('should keep a boxed reading when a different numeric column is far from the weight', async () => {
    const extraction = stubBoxedStandaloneWeighingTicket();
    const index = extraction.blocks.findIndex(({ text }) => text === '12.390');

    extraction.blocks.splice(index, 0, {
      blockType: 'LINE',
      boundingBox: { height: 0.012, left: 0.04, top: 0.41, width: 0.02 },
      confidence: 99,
      id: 'previous-column',
      text: '27',
    });

    const result = await extract(extraction, [STANDALONE_WEIGHING_LAYOUT]);

    expect(result.data.netWeight?.parsed.value).toBe(16_555);
  });

  it('should abstain when OCR swaps the detached net and first weighing', async () => {
    const extraction = stubBoxedStandaloneWeighingTicket();
    const first = extraction.blocks.findIndex(({ text }) => text === '12.390');
    const net = extraction.blocks.findIndex(({ text }) => text === '16.555');

    [extraction.blocks[first], extraction.blocks[net]] = [
      extraction.blocks[net]!,
      extraction.blocks[first]!,
    ];
    extraction.rawText = extraction.blocks.map(({ text }) => text).join('\n');
    const result = await extract(extraction, [STANDALONE_WEIGHING_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should abstain when another field separates the net label from its number', async () => {
    const text = stubStandaloneWeighingTicket().replace(
      `${NET_WEIGHT_LABEL}\n16.555`,
      `${NET_WEIGHT_LABEL}\nNotes\n16.555`,
    );
    const result = await extract(stubTextExtractionResult(text), [
      STANDALONE_WEIGHING_LAYOUT,
    ]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should abstain when a comma reading competes with the printed net', async () => {
    const text = stubStandaloneWeighingTicket().replace(
      `16.555\n${STANDALONE_INVOICE_LABEL}`,
      `16.555\n16,554\n${STANDALONE_INVOICE_LABEL}`,
    );
    const result = await extract(stubTextExtractionResult(text), [
      STANDALONE_WEIGHING_LAYOUT,
    ]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it('should keep an existing layout when the new form is on a different page', async () => {
    const existing = stubLayout1TicketText().replace(
      LEGACY_TICKET_TITLE,
      WEIGHING_TABLE_HEADING,
    );
    const extraction = stubTextExtractionResultWithBlocks(
      [existing, stubStandaloneWeighingTicket()].join('\n'),
      [
        { blockType: 'PAGE', text: '' },
        { text: existing },
        { blockType: 'PAGE', text: '' },
        { text: stubStandaloneWeighingTicket() },
      ],
    );
    const result = await extract(extraction, [
      STANDALONE_WEIGHING_LAYOUT,
      'layout-1',
    ]);

    expect(result.layoutId).toBe('layout-1');
    expect(result.data.netWeight?.parsed.value).toBe(5000);
  });

  it('should retain the legacy layout when cropped slip labels lack geometry', async () => {
    const text = [
      stubLayout1TicketText(),
      TARE_WEIGHT_LABEL,
      GROSS_WEIGHT_LABEL,
      `${INVOICE_WEIGHT_LABEL}:`,
    ].join('\n');
    const result = await extract(stubTextExtractionResult(text), [
      TARE_GROSS_LAYOUT,
      'layout-1',
    ]);

    expect(result.layoutId).toBe('layout-1');
    expect(result.data.netWeight?.parsed.value).toBe(5000);
  });

  it('should read the net when only its label and value share one tight upright row', async () => {
    const rows = [
      { label: TARE_WEIGHT_LABEL, position: 0.42, value: '10.560 kg' },
      { label: GROSS_WEIGHT_LABEL, position: 0.44, value: '29.230 kg' },
      {
        inline: true,
        label: `${NET_WEIGHT_LABEL}:`,
        position: 0.46,
        value: '18.670 kg',
      },
    ];
    const result = await extract(stubTareGrossTicket(rows), [
      TARE_GROSS_LAYOUT,
    ]);

    expect(result.data.netWeight?.parsed.value).toBe(18_670);
  });

  it.each([
    {
      label: `${INVOICE_WEIGHT_LABEL}:`,
      name: 'the invoice label with punctuation',
    },
    {
      label: INVOICE_WEIGHT_LABEL,
      name: 'the invoice label without punctuation',
    },
    { label: `${LOSS_LABEL}:`, name: 'the loss label with punctuation' },
    { label: LOSS_LABEL, name: 'the loss label without punctuation' },
  ])(
    'should abstain if the only detached value in the net row follows $name',
    async ({ label }) => {
      const rows = WEIGHT_ROWS.map((row) =>
        row.value === '18.670 kg' ? { ...row, value: 'Notes' } : row,
      );
      const extraction = stubTareGrossTicket(rows);

      extraction.blocks.push(
        {
          blockType: 'LINE',
          boundingBox: { height: 0.012, left: 0.45, top: 0.52, width: 0.08 },
          id: 'other-label',
          text: label,
        },
        {
          blockType: 'LINE',
          boundingBox: { height: 0.012, left: 0.6, top: 0.52, width: 0.06 },
          id: 'other-value',
          text: '18.670 kg',
        },
      );
      const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it('should abstain when a detached observation competes with an inline net', async () => {
    const rows = WEIGHT_ROWS.map((row) => ({
      ...row,
      inline: row.value === '18.670 kg',
    }));
    const extraction = stubTareGrossTicket(rows);

    extraction.blocks.push({
      blockType: 'LINE',
      boundingBox: { height: 0.012, left: 0.4, top: 0.52, width: 0.06 },
      id: 'competing-net',
      text: '18.671 kg',
    });
    const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

    expect(result.data.netWeight).toBeUndefined();
  });

  it.each([false, true])(
    'should abstain for a competing value before a wide inline net center (rotation=%s)',
    async (rotated) => {
      const rows = WEIGHT_ROWS.map((row) =>
        row.value === '18.670 kg'
          ? { ...row, inline: true, value: '18.670 kg 22/04/2025 07:04' }
          : row,
      );
      const extraction = stubTareGrossTicket(rows, rotated);
      const net = extraction.blocks.find(({ text }) =>
        text?.startsWith(`${NET_WEIGHT_LABEL}:`),
      )!;

      net.boundingBox = rotated
        ? { height: 0.75, left: 0.48, top: 0.11, width: 0.012 }
        : { height: 0.012, left: 0.11, top: 0.52, width: 0.75 };
      extraction.blocks.push({
        blockType: 'LINE',
        boundingBox: rotated
          ? { height: 0.06, left: 0.48, top: 0.3, width: 0.012 }
          : { height: 0.012, left: 0.3, top: 0.52, width: 0.06 },
        id: 'competing-inline-net',
        text: '18.671 kg',
      });

      const result = await extract(extraction, [TARE_GROSS_LAYOUT]);

      expect(result.data.netWeight).toBeUndefined();
    },
  );

  it('should keep complete legacy weighings when competing boxed markers are present', async () => {
    const extraction = stubTareGrossTicket();

    extraction.rawText = [
      stubLayout1TicketText(),
      TARE_WEIGHT_LABEL,
      GROSS_WEIGHT_LABEL,
      `${INVOICE_WEIGHT_LABEL}:`,
    ].join('\n');

    const result = await extract(extraction, [TARE_GROSS_LAYOUT, 'layout-1']);

    expect(result.layoutId).toBe('layout-1');
    expect(result.data.netWeight?.parsed.value).toBe(5000);
  });

  it.each([
    { heading: INITIAL_WEIGHING_LABEL, name: 'initial' },
    { heading: FINAL_WEIGHING_LABEL, name: 'final' },
  ])(
    'should preserve a legacy layout when only the $name weighing remains',
    async ({ heading }) => {
      const rows = WEIGHT_ROWS.map((row) =>
        row.value === '18.670 kg'
          ? { ...row, inline: true, value: '5.000 kg' }
          : { ...row, value: 'Notes' },
      );
      const extraction = stubTareGrossTicket(rows);
      const legacyHeading = `${heading} 17.000 kg`;

      extraction.rawText = [
        LEGACY_TICKET_TITLE,
        legacyHeading,
        extraction.rawText,
      ].join('\n');
      extraction.blocks.unshift(
        { blockType: 'LINE', id: 'legacy-ticket', text: LEGACY_TICKET_TITLE },
        { blockType: 'LINE', id: 'legacy-weighing', text: legacyHeading },
      );

      const forward = await extract(extraction, [
        TARE_GROSS_LAYOUT,
        'layout-1',
      ]);
      const reversed = await extract(extraction, [
        'layout-1',
        TARE_GROSS_LAYOUT,
      ]);

      expect(forward.layoutId).toBe('layout-1');
      expect(forward.data.netWeight?.parsed.value).toBe(5000);
      expect(reversed).toEqual(forward);
    },
  );

  it.each([
    [STANDALONE_WEIGHING_LAYOUT, stubBoxedStandaloneWeighingTicket(), '12.390'],
    [TARE_GROSS_LAYOUT, stubTareGrossTicket(), '18.670 kg'],
    [
      TARE_GROSS_LAYOUT,
      stubTareGrossTicket(
        WEIGHT_ROWS.map((row) => ({
          ...row,
          inline: row.value === '18.670 kg',
        })),
      ),
      `${NET_WEIGHT_LABEL}: 18.670 kg`,
    ],
  ] as const)(
    'should abstain when a boxed OCR value lacks confidence in %s',
    async (layout, extraction, weight) => {
      const weightBlock = extraction.blocks.find(
        ({ text }) => text === weight,
      )!;

      delete weightBlock.confidence;

      const result = await extract(extraction, [layout]);

      expect(result.data.netWeight).toBeUndefined();
      expect(result.data.lowConfidenceFields).toContain('netWeight');
      expect(result.reviewRequired).toBe(true);
    },
  );

  it.each([
    [STANDALONE_WEIGHING_LAYOUT, stubBoxedStandaloneWeighingTicket(), '12.390'],
    [STANDALONE_WEIGHING_LAYOUT, stubBoxedStandaloneWeighingTicket(), '28.945'],
    [STANDALONE_WEIGHING_LAYOUT, stubBoxedStandaloneWeighingTicket(), '16.555'],
    [TARE_GROSS_LAYOUT, stubTareGrossTicket(), '10.560 kg'],
    [TARE_GROSS_LAYOUT, stubTareGrossTicket(), '29.230 kg'],
    [TARE_GROSS_LAYOUT, stubTareGrossTicket(), '18.670 kg'],
  ] as const)(
    'should abstain on low-confidence corroborating OCR in %s',
    async (layout, extraction, weight) => {
      extraction.blocks = extraction.blocks.map((block) =>
        block.text === weight ? { ...block, confidence: 45 } : block,
      );
      const result = await extract(extraction, [layout]);

      expect(result.data.netWeight).toBeUndefined();
      expect(result.data.lowConfidenceFields).toContain('netWeight');
      expect(result.reviewRequired).toBe(true);
    },
  );
});
