import {
  createDocumentExtractor,
  NoMatchingLayoutError,
} from '@carrot-fndn/shared/document-extractor';
import { stubTextExtractionResultWithBlocks } from '@carrot-fndn/shared/text-extractor';

import type { ScaleTicketExtractedData } from './scale-ticket.types';

import './index';

type Line = [text: string, left: number, top: number, width?: number];

const without = (lines: Line[], ...texts: string[]) =>
  lines.filter(([text]) => !texts.includes(text));

const readTicket = (
  layout: string | string[],
  lines: Line[],
  turn = 0,
  lowConfidenceText?: string,
) => {
  const blocks = lines.map(([text, left, top, width = 0.06]) => {
    const height = 0.012;
    const boxes = [
      { height, left, top, width },
      { height: width, left: top, top: 1 - left - width, width: height },
      { height, left: 1 - left - width, top: 1 - top - height, width },
    ];

    return { boundingBox: boxes[turn]!, text };
  });
  const result = stubTextExtractionResultWithBlocks(
    blocks.map(({ text }) => text).join('\n'),
    blocks,
  );

  return createDocumentExtractor({
    extractText: () =>
      Promise.resolve({
        ...result,
        blocks: result.blocks.map((block) => ({
          ...block,
          confidence: block.text === lowConfidenceText ? 65 : 99,
        })),
      }),
  }).extract<ScaleTicketExtractedData>(
    { filePath: 'synthetic.jpg' },
    {
      documentType: 'scaleTicket',
      layouts: typeof layout === 'string' ? [layout] : layout,
    },
  );
};

const readNet = async (...arguments_: Parameters<typeof readTicket>) => {
  const { data } = await readTicket(...arguments_);

  return data.netWeight?.parsed.value;
};

describe('scale-ticket photographs', () => {
  it('associates the invoice comparison weights by position through rotation, a crop and a stray number', async () => {
    const lines: Line[] = [
      ['Entrada', 0.42, 0.2],
      ['01/02/2025', 0.32, 0.23, 0.15],
      ['10840', 0.38, 0.26],
      ['887', 0.89, 0.26],
      ['Saída', 0.43, 0.31],
      ['01/02/2025', 0.33, 0.34, 0.15],
      ['Peso (kg):', 0.07, 0.37, 0.075],
      ['12350', 0.38, 0.37],
      ['Peso Líquido (Comparar com a NF)', 0.32, 0.41, 0.28],
      ['Peso Líquido', 0.07, 0.44, 0.1],
      ['(1.510)', 0.3, 0.44],
      ['NF(kg):', 0.11, 0.49],
    ];
    const layout = 'net-invoice-comparison';
    const result = await readNet(layout, lines, 1);
    const wrongNet = lines.map<Line>((line) =>
      line[0] === '(1.510)' ? ['(1.511)', line[1], line[2]] : line,
    );
    const conflictingEntry: Line[] = [...lines, ['10839', 0.31, 0.265, 0.05]];

    expect(result).toBe(1510);
    expect(await readNet(layout, wrongNet, 1)).toBeUndefined();
    const cropped: Line[] = [
      ...without(lines, 'Peso (kg):', 'Peso Líquido', '12350', '(1.510)'),
      ['12300', 0.38, 0.37],
      ['(1.460)', 0.35, 0.44],
    ];
    const neighboringPaper: Line[] = [
      ...cropped,
      ['Peso (kg): 12350', 0.8, 0.394, 0.15],
      ['Peso Líquido: (1.510)', 0.8, 0.44, 0.17],
    ];

    expect(await readNet(layout, cropped)).toBe(1460);
    expect(await readNet(layout, neighboringPaper)).toBe(1460);

    expect(await readNet(layout, conflictingEntry, 1)).toBeUndefined();
    expect(await readNet(layout, lines, 1, '10840')).toBeUndefined();
    const weakReading = await readTicket(layout, lines, 1, '10840');

    expect(weakReading.data.lowConfidenceFields).toContain('netWeight');

    expect(await readNet(layout, without(lines, 'Peso Líquido'))).toBe(1510);
    expect(await readNet(layout, without(lines, 'NF(kg):'))).toBeUndefined();
    expect(await readNet(layout, without(lines, '01/02/2025'))).toBeUndefined();

    const duplicateLabel: Line[] = [...lines, ['Peso:', 0.06, 0.38]];

    expect(await readNet(layout, duplicateLabel)).toBeUndefined();
    expect(
      await readNet(layout, [
        ...without(lines, 'Peso (kg):'),
        ['Peso (kg):', 0.07, 0.33, 0.075],
      ]),
    ).toBeUndefined();

    const sideBySide: Line[] = [
      ...without(lines, 'NF(kg):', 'Peso Líquido', '(1.510)'),
      ['Peso Líquido', 0.31, 0.44, 0.1],
      ['Peso da NF(kg):', 0.14, 0.438, 0.11],
      ['(1.510)', 0.43, 0.45],
      ['Diferença de origem', 0.15, 0.49, 0.14],
    ];

    expect(await readNet(layout, sideBySide, 1)).toBe(1510);
    const invoiceOnly: Line[] = [
      ...without(lines, 'NF(kg):', '(1.510)'),
      ['Peso da NF(kg):', 0.19, 0.44, 0.11],
      ['1.510', 0.34, 0.439],
      ['Diferença de origem', 0.15, 0.49, 0.14],
    ];

    expect(await readNet(layout, invoiceOnly)).toBeUndefined();

    const inlineWeighing: Line[] = [
      ...without(lines, 'Peso (kg):', '12350'),
      ['Peso (kg): 12349', 0.07, 0.37, 0.35],
      ['12350', 0.38, 0.37],
    ];

    expect(await readNet(layout, inlineWeighing, 1)).toBeUndefined();
    expect(
      await readNet(
        layout,
        [
          ...without(inlineWeighing, 'Peso (kg): 12349', '12350'),
          ['Peso (kg): 12350', 0.07, 0.37, 0.35],
        ],
        1,
      ),
    ).toBe(1510);

    const outOfColumnWeighing: Line[] = [
      ...without(inlineWeighing, 'Peso (kg): 12349', '12350'),
      ['Peso (kg): 12350', 0.07, 0.37, 0.13],
    ];

    expect(await readNet(layout, outOfColumnWeighing, 1)).toBeUndefined();

    const inlineNet: Line[] = [
      ...without(lines, 'Peso Líquido', '(1.510)'),
      ['Peso Líquido: (1.510)', 0.07, 0.44, 0.18],
    ];

    expect(await readNet(layout, inlineNet, 1)).toBe(1510);
    const overlappingNet: Line[] = [
      ...without(inlineNet, 'Peso Líquido: (1.510)'),
      ['Peso Líquido: (1.510)', 0.25, 0.44, 0.3],
      ['1.510', 0.35, 0.44],
    ];

    expect(await readNet(layout, overlappingNet)).toBeUndefined();

    expect(
      await readNet(
        layout,
        [...without(inlineNet, 'NF(kg):'), ['NF(kg):', 0.09, 0.43]],
        1,
      ),
    ).toBeUndefined();

    expect(
      await readNet(layout, [...inlineNet, ['1.511', 0.36, 0.44]], 1),
    ).toBeUndefined();
  });

  it('reads dispatch-sheet weights from their columns only when the printed net reconciles', async () => {
    const layout = 'dispatch-sheet';
    const lines: Line[] = [
      ['Ficha de Expedição', 0.16, 0.31, 0.26],
      ['Peso Bruto', 0.18, 0.47, 0.14],
      ['Taragem', 0.39, 0.47, 0.11],
      ['Líquido', 0.57, 0.47, 0.09],
      ['Carga', 0.72, 0.47, 0.14],
      ['14200.0', 0.2, 0.493, 0.08],
      ['10800.0', 0.4, 0.493, 0.08],
      ['3400.0', 0.58, 0.493],
      ['90.0', 0.75, 0.493],
    ];

    expect(await readNet([layout, 'layout-1'], lines)).toBe(3400);
    expect(
      await readNet(layout, without(lines, 'Ficha de Expedição')),
    ).toBeUndefined();
    expect(await readNet(layout, without(lines, '3400.0'))).toBeUndefined();
    expect(
      await readNet(layout, [
        ...without(lines, '3400.0'),
        ['3400.5', 0.58, 0.493],
      ]),
    ).toBeUndefined();

    lines[7] = ['3401.0', 0.58, 0.493];
    expect(await readNet(layout, lines)).toBeUndefined();

    const grouped: Line[] = [
      ...without(lines, '14200.0', '10800.0', '3401.0'),
      ['14.000', 0.2, 0.493, 0.08],
      ['11.000', 0.4, 0.493, 0.08],
      ['3.000', 0.58, 0.493],
    ];

    expect(await readNet(layout, grouped)).toBeUndefined();
    const tonnes: Line[] = [
      ...without(grouped, '14.000', '11.000', '3.000'),
      ['14.0', 0.2, 0.493, 0.08],
      ['11.0', 0.4, 0.493, 0.08],
      ['3.0', 0.58, 0.493],
      ['(t)', 0.3, 0.493, 0.012],
      ['(t)', 0.5, 0.493, 0.012],
      ['(t)', 0.66, 0.493, 0.012],
    ];

    expect(await readNet(layout, tonnes)).toBeUndefined();
    const withoutUnits = without(tonnes, '(t)');
    const trailingUnit: Line[] = [
      ...withoutUnits,
      ['(t)', 0.755, 0.493, 0.012],
    ];
    const kilogramUnit: Line[] = [...withoutUnits, ['kg', 0.755, 0.493, 0.012]];
    const tiltedUnit: Line[] = [
      ...without(withoutUnits, 'Líquido', '3.0'),
      ['Líquido', 0.57, 0.48, 0.09],
      ['3.0', 0.58, 0.503],
      ['t', 0.3, 0.487, 0.012],
    ];

    expect(await readNet(layout, trailingUnit)).toBeUndefined();
    expect(await readNet(layout, kilogramUnit)).toBe(3);
    expect(await readNet(layout, tiltedUnit)).toBeUndefined();
  });

  it('reads a rotated first and second weighing ticket with clipped labels', async () => {
    const layout = 'first-second-weighing';
    const lines: Line[] = [
      ['Ticket: 70001', 0.34, 0.36, 0.12],
      ['rimeira pesagem:', 0.07, 0.53, 0.11],
      ['11230 kg', 0.22, 0.53, 0.1],
      ['egunde pesagem:', 0.07, 0.556, 0.11],
      ['12670 kg', 0.22, 0.556, 0.1],
      ['iguido:', 0.08, 0.58, 0.07],
      ['1440 kg', 0.24, 0.58, 0.08],
    ];

    expect(await readNet(['layout-1', layout], lines, 1)).toBe(1440);
    expect(
      await readNet(layout, without(lines, 'Ticket: 70001'), 1),
    ).toBeUndefined();
    expect(
      await readNet(layout, without(lines, 'rimeira pesagem:'), 1),
    ).toBeUndefined();
    expect(await readNet(layout, without(lines, '1440 kg'), 1)).toBeUndefined();

    const inlineFirst: Line[] = [
      ...without(lines, 'rimeira pesagem:', '11230 kg'),
      ['rimeira pesagem: 11230 kg', 0.07, 0.53, 0.25],
    ];

    expect(await readNet(layout, inlineFirst, 1)).toBe(1440);
    expect(
      await readNet(layout, [...inlineFirst, ['11000 kg', 0.35, 0.53]], 1),
    ).toBeUndefined();
    expect(
      await readNet(
        layout,
        [
          ...without(inlineFirst, 'rimeira pesagem: 11230 kg'),
          ['rimeira pesagem: 11230', 0.07, 0.53, 0.22],
        ],
        1,
      ),
    ).toBeUndefined();

    lines[6] = ['1441 kg', 0.24, 0.58, 0.08];
    expect(await readNet(layout, lines, 1)).toBeUndefined();
  });

  it('withholds the weight when one photograph shows two different ticket formats', async () => {
    const lines: Line[] = [
      ['Ficha de Expedição', 0.16, 0.31, 0.26],
      ['Peso Bruto', 0.18, 0.47, 0.14],
      ['Taragem', 0.39, 0.47, 0.11],
      ['Líquido', 0.57, 0.47, 0.09],
      ['14200.0', 0.2, 0.493, 0.08],
      ['10800.0', 0.4, 0.493, 0.08],
      ['3400.0', 0.58, 0.493],
      ['Ticket: 70001', 0.34, 0.06, 0.12],
      ['Primeira pesagem:', 0.07, 0.23, 0.11],
      ['11230 kg', 0.22, 0.23, 0.1],
      ['Segunda pesagem:', 0.07, 0.256, 0.11],
      ['12670 kg', 0.22, 0.256, 0.1],
      ['Líquido:', 0.08, 0.28, 0.07],
      ['1440 kg', 0.24, 0.28, 0.08],
    ];
    const layouts = ['dispatch-sheet', 'first-second-weighing'];

    for (const layout of layouts) {
      expect(await readNet(layout, lines)).toBeUndefined();
    }

    expect(await readNet('layout-1', lines)).toBeUndefined();
    expect(
      await readNet('dispatch-sheet', without(lines, 'Segunda pesagem:')),
    ).toBeUndefined();

    await expect(readNet(layouts, lines)).rejects.toThrow(
      NoMatchingLayoutError,
    );
    await expect(readNet(layouts.toReversed(), lines)).rejects.toThrow(
      NoMatchingLayoutError,
    );
  });

  it('requires an independent printed net on rotated layout-1 tickets', async () => {
    const lines: Line[] = [
      ['Ticket de pesagem 12345', 0.1, 0.1, 0.15],
      ['Pesagem Inicial: 20000', 0.05, 0.2, 0.17],
      ['Pesagem Final:', 0.4, 0.2, 0.16],
      ['10000', 0.6, 0.206, 0.07],
      ['Peso Líquido:', 0.4, 0.212, 0.16],
    ];

    expect(await readNet('layout-1', lines, 2)).toBeUndefined();
  });

  it('assigns closely spaced layout-1 weight rows independently', async () => {
    const lines: Line[] = [
      ['Ticket de pesagem 12345', 0.1, 0.1, 0.15],
      ['Pesagem Inicial:', 0.25, 0.25, 0.13],
      ['14320', 0.42, 0.256],
      ['Pesagem Final:', 0.25, 0.267, 0.13],
      ['12230', 0.42, 0.262],
      ['Peso Líquido: 2090', 0.25, 0.35, 0.18],
    ];

    expect(await readNet('layout-1', lines)).toBe(2090);
  });

  it('preserves decimal kilograms across duplicate layout-1 tickets', async () => {
    const first: Line[] = [
      ['Ticket de pesagem 12345', 0.1, 0.1, 0.15],
      ['Pesagem Inicial: 1.035,19 kg', 0.1, 0.18, 0.18],
      ['Pesagem Final: 800,27 kg', 0.4, 0.18, 0.15],
      ['Peso Líquido: 234,92 kg', 0.1, 0.26, 0.18],
    ];
    const second = first.map<Line>(([text, left, top, width = 0.06]) => [
      text,
      left,
      top + 0.5,
      width,
    ]);

    expect(await readNet('layout-1', [...first, ...second])).toBe(234.92);

    for (const weight of [
      '0',
      '1.035,19,7',
      '1.035,19x',
      '1.20,19',
      '9007199254740992',
      '1.035,19000000000000001',
    ]) {
      const malformed = [...first, ...second].map<Line>((line) =>
        line[0].startsWith('Pesagem Inicial:')
          ? [`Pesagem Inicial: ${weight} kg`, line[1], line[2], 0.18]
          : line,
      );

      expect(await readNet('layout-1', malformed)).toBeUndefined();
    }
  });

  it('reads only corroborated layout-1 weights on rotated single and agreeing duplicate tickets', async () => {
    const layout = 'layout-1';
    const copy: Line[] = [
      ['Ticket de pesagem', 0.07, 0.08, 0.14],
      ['Pesagem Inicial:', 0.24, 0.15, 0.13],
      ['14500', 0.4, 0.15],
      ['Pesagem Final:', 0.65, 0.15, 0.12],
      ['12300', 0.8, 0.15],
      ['Peso Líquido: 2200', 0.25, 0.25, 0.19],
    ];
    const duplicate = copy.map<Line>(([text, left, top, width]) =>
      width === undefined
        ? [text, left, top + 0.5]
        : [text, left, top + 0.5, width],
    );

    expect(await readNet(layout, copy, 2)).toBe(2200);
    const finalAtLeft = copy.map<Line>((line) => {
      switch (line[0]) {
        case '12300': {
          return [line[0], 0.4, line[2]];
        }
        case '14500': {
          return [line[0], 0.8, line[2]];
        }
        case 'Pesagem Final:': {
          return [line[0], 0.24, line[2], 0.13];
        }
        case 'Pesagem Inicial:': {
          return [line[0], 0.65, line[2], 0.12];
        }

        default: {
          return line;
        }
      }
    });

    expect(await readNet(layout, finalAtLeft, 2)).toBe(2200);

    expect(await readNet(layout, [...copy, ...duplicate], 1)).toBe(2200);

    const changed = duplicate.map<Line>((line) => {
      if (line[0] === '12300') {
        return ['12200', line[1], line[2]];
      }

      return line[0].startsWith('Peso Líquido')
        ? ['Peso Líquido: 2300', line[1], line[2], 0.19]
        : line;
    });

    expect(await readNet(layout, [...copy, ...changed], 1)).toBeUndefined();
    expect(
      await readNet(layout, [...copy, ...duplicate.slice(0, -1)], 1),
    ).toBeUndefined();

    const noisy = duplicate.map<Line>((line) =>
      line[0] === '12300' ? ['12290', line[1], line[2]] : line,
    );

    expect(await readNet(layout, [...copy, ...noisy], 1, '12290')).toBe(2200);
    expect(await readNet(layout, [...copy, ...noisy], 1)).toBeUndefined();
    const noisyFirst = copy.map<Line>((line) =>
      line[0] === '12300' ? ['12290', line[1], line[2]] : line,
    );

    expect(
      await readNet(layout, [...noisyFirst, ...duplicate], 1, '12290'),
    ).toBe(2200);
    expect(await readNet(layout, noisyFirst, 2)).toBeUndefined();
    expect(await readNet(layout, without(copy, '12300'), 2)).toBeUndefined();
  });

  it('reads a rotated tare-gross ticket with an obscured tare label', async () => {
    const result = await readNet(
      'weighing-tare-gross',
      [
        ['Peso Nota Fiscal:', 0.36, 0.37, 0.11],
        ['ara:', 0.13, 0.46, 0.03],
        ['11.120 kg', 0.22, 0.465, 0.06],
        ['Bruto:', 0.13, 0.5, 0.04],
        ['15.320 kg', 0.22, 0.505, 0.06],
        ['so Líquido:', 0.12, 0.54, 0.07],
        ['4.200 kg', 0.22, 0.545, 0.06],
        ['Quebra: 4.200 kg', 0.39, 0.55, 0.12],
      ],
      1,
    );

    expect(result).toBe(4200);
  });

  it('reads a skewed standalone ticket when the net precedes its label in OCR order', async () => {
    const layout = 'standalone-weighing';
    const lines: Line[] = [
      ['Pesagem Avulsa', 0.45, 0.25, 0.14],
      ['Pesagem', 0.1, 0.43, 0.1],
      ['Peso', 0.27, 0.47, 0.05],
      ['Data/Hora', 0.46, 0.46, 0.09],
      ['14.560', 0.33, 0.52],
      ['02/03/2025 09:00:00', 0.42, 0.5, 0.17],
      ['22.980', 0.32, 0.607],
      ['02/03/2025 10:00:00', 0.43, 0.58, 0.18],
      ['8.420', 0.56, 0.695],
      ['Peso Líquido', 0.1, 0.75, 0.15],
      ['Peso da N.F.', 0.09, 0.82, 0.15],
    ];

    expect(await readNet(layout, lines)).toBe(8420);

    const competing: Line[] = [...lines, ['8.421', 0.63, 0.688]];

    expect(await readNet(layout, competing)).toBeUndefined();
    expect(
      await readNet(layout, without(lines, '02/03/2025 09:00:00')),
    ).toBeUndefined();
    expect(await readNet(layout, without(lines, '14.560'))).toBeUndefined();

    const tooSkewed: Line[] = [
      ...without(lines, '14.560'),
      ['14.560', 0.38, 0.535],
    ];

    expect(await readNet(layout, tooSkewed)).toBeUndefined();
    const invoiceProjection: Line[] = [
      ...without(lines, '22.980', '8.420'),
      ['22.980', 0.35, 0.615],
      ['8.420', 0.75, 0.666_55],
    ];

    expect(await readNet(layout, invoiceProjection)).toBeUndefined();
    const divergentProjections: Line[] = [
      ...without(invoiceProjection, 'Peso da N.F.'),
      ['Peso da N.F.', 0.1, 0.9, 0.15],
    ];

    expect(await readNet(layout, divergentProjections)).toBeUndefined();

    expect(
      await readNet(layout, [...lines, ['67', 0.33, 0.521, 0.06]]),
    ).toBeUndefined();
    expect(
      await readNet(layout, [
        ...without(lines, '22.980', '8.420'),
        ['22.980', 0.32, 0.553],
        ['8.420', 0.75, 0.7],
      ]),
    ).toBeUndefined();
  });
});
