import { clearRegistry } from '@carrot-fndn/shared/document-extractor';
import {
  stubTextExtractionResult,
  stubTextExtractionResultWithBlocks,
} from '@carrot-fndn/shared/text-extractor';

import { CdfSinfatParser } from './cdf-sinfat.parser';

const cell = (text: string, left: number, top: number, width = 0.06) => ({
  boundingBox: { height: 0.01, left, top, width },
  text,
});

const documentText = (...lines: string[]) =>
  [
    'Identificação dos Resíduos',
    ...lines,
    'Declaração',
    'MTRs incluídos',
    '9900000001, 9900000002, 9900000003',
  ].join('\n');

const withGeneratorLines = (
  generatorLines: string[],
  continuationLeft = 0.04,
  continuationTop = 0.29,
) => {
  const lines = [
    'Certificado de Destinação Final CDF nº 2154920/2023',
    'Identificação do Gerador',
    ...generatorLines,
    'Identificação dos Resíduos',
    'Declaração',
    'MTRs incluidos',
  ];

  return stubTextExtractionResultWithBlocks(
    lines.join('\n'),
    lines.map((text, index) => ({
      boundingBox: {
        height: 0.01,
        left: index === 5 ? continuationLeft : 0.04,
        top: index === 5 ? continuationTop : 0.23 + index * 0.012,
        width: 0.4,
      },
      text,
    })),
  );
};

// [text, left, top, confidence, blockType]
type AddressRow = [string, number, number, number, string?];

const withAddressRow = ({
  city = 'Municipio: Cidade Interior',
  headingConfidence = 99,
  labelConfidence = 99,
  street = 'Endereço:',
  valueRows = [],
  wasteRows = [],
}: {
  city?: string;
  headingConfidence?: number;
  labelConfidence?: number;
  street?: string;
  valueRows?: AddressRow[];
  wasteRows?: AddressRow[];
} = {}) => {
  // The three address labels share one printed row.
  const rows: AddressRow[] = [
    ['Identificação do Gerador', 0.04, 0.248, 99],
    ['Razão Social: Refeições Exemplo LTDA', 0.04, 0.276, 99],
    ['CPF/CNPJ: 55.666.777/0035-99', 0.69, 0.275, 99],
    [street, 0.04, 0.3, labelConfidence],
    [city, 0.51, 0.3, 99],
    ['UF: RS', 0.89, 0.299, 99],
    ...valueRows,
    ['Identificação dos Resíduos', 0.04, 0.33, headingConfidence],
    ...wasteRows,
  ];
  const input = stubTextExtractionResultWithBlocks(
    rows.map(([text]) => text).join('\n'),
    rows.map(([text, left, top, , blockType = 'LINE']) => ({
      blockType,
      boundingBox: { height: 0.012, left, top, width: 0.3 },
      text,
    })),
  );

  return {
    ...input,
    blocks: input.blocks.map((block, index) => ({
      ...block,
      confidence: rows[index]![3],
    })),
  };
};

describe('CdfSinfatParser', () => {
  const parser = new CdfSinfatParser();

  beforeEach(() => {
    clearRegistry();
  });

  const validCdfText = [
    'Periodo: 01/02/2023 até 28/02/2023',
    'Certificado de Destinação Final CDF nº 2154920/2023',
    'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
    'os resíduos abaixo discriminados.',
    '',
    'Identificação do Gerador',
    'Razão Social: Laticínios Modelo LTDA CPF/CNPJ: 55.666.777/0035-99',
    'Endereço: Rua Industrial, nº S/N Municipio: Cidade Interior UF: RS',
    '',
    'Identificação dos Resíduos',
    '1. 040108 - Resíduos de couros (aparas, resíduos de corte, pó de rebaixamento, pó de lixamento)',
    'Classe II A 1,95000 Tonelada Compostagem',
    '2. 020301 - Lamas de lavagem, limpeza, descasque, centrifugação e separação',
    'Classe II A 3,50000 Tonelada Compostagem',
    '',
    'Declaração',
    'Declaramos que os resíduos foram destinados conforme legislação ambiental vigente.',
    'Cidade Interior, 10/04/2023',
    '',
    'MTRs incluidos',
    '2302037916, 2302037795, 2302037801',
    'Nome do Responsável',
  ].join('\n');

  const sinfatWasteHeaderBlocks = [
    {
      boundingBox: { height: 0.02, left: 0.05, top: 0.29, width: 0.05 },
      text: 'Residuo',
    },
    {
      boundingBox: { height: 0.02, left: 0.475, top: 0.29, width: 0.04 },
      text: 'Classe',
    },
    {
      boundingBox: { height: 0.02, left: 0.563, top: 0.29, width: 0.07 },
      text: 'Quantidade',
    },
    {
      boundingBox: { height: 0.02, left: 0.657, top: 0.29, width: 0.05 },
      text: 'Unidade',
    },
    {
      boundingBox: { height: 0.02, left: 0.758, top: 0.29, width: 0.07 },
      text: 'Tecnologia',
    },
  ];

  describe('parse', () => {
    const wrappedAddress = [
      'Razão Social: Refeições Exemplo LTDA (Unidade Modelo)',
      'CPF/CNPJ: 55.666.777/0035-99',
      'Endereço: Avenida dos Ipês, nº 840 RESTAURANTE INTERNO',
      'BLOCO DE SERVIÇOS',
      'Municipio: Cidade Interior',
      'UF: RS',
    ];

    it.each(['', ' '])(
      'should read a wrapped address with a separate tax ID and spacing %j',
      (space) => {
        const { data } = parser.parse(
          withGeneratorLines(
            wrappedAddress.map((line) =>
              line.replace('CPF/CNPJ:', `CPF/CNPJ${space}:`),
            ),
          ),
        );

        expect(data.generator).toMatchObject({
          address: {
            confidence: 'high',
            parsed:
              'Avenida dos Ipes, nº 840 RESTAURANTE INTERNO BLOCO DE SERVICOS',
          },
          city: { confidence: 'high', parsed: 'Cidade Interior' },
          state: { confidence: 'high', parsed: 'RS' },
        });
      },
    );

    it.each(['', ' '])(
      'should read a wrapped address with an inline tax ID and spacing %j',
      (space) => {
        const { data } = parser.parse(
          withGeneratorLines([
            `Razão Social: Refeições Exemplo LTDA CPF/CNPJ${space}: 55.666.777/0035-99`,
            ...wrappedAddress.slice(2),
          ]),
        );

        expect(data.generator).toMatchObject({
          address: {
            confidence: 'high',
            parsed:
              'Avenida dos Ipes, nº 840 RESTAURANTE INTERNO BLOCO DE SERVICOS',
          },
          city: { confidence: 'high', parsed: 'Cidade Interior' },
          state: { confidence: 'high', parsed: 'RS' },
        });
      },
    );

    const [, taxId, street, continuation, city, state] = wrappedAddress as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const name = 'Razão Social: UNIDADE MODELO - EMPRESA EXEMPLO DE';
    const nameTail = 'SANEAMENTO S.A.';

    it.each(['1º de Exemplo, 42', '15  de Exemplo, 42', '1ª\tde Exemplo, 42'])(
      'should preserve the filled street %s',
      (fullStreet) => {
        const { data } = parser.parse(
          withGeneratorLines([
            name,
            taxId,
            `Endereço: ${fullStreet} ${city} ${state}`,
          ]),
        );

        expect(data.generator).toMatchObject({
          address: { confidence: 'high', parsed: fullStreet },
          city: { parsed: 'Cidade Interior' },
          state: { parsed: 'RS' },
        });
      },
    );

    it.each(['Rua Exemplo, 42', '15 de Exemplo, 42'])(
      'should preserve a full street on the line after its label: %s',
      (fullStreet) => {
        const { data } = parser.parse(
          withGeneratorLines([
            name,
            taxId,
            'Endereço:',
            fullStreet,
            city,
            state,
          ]),
        );

        expect(data.generator?.address).toMatchObject({
          confidence: 'high',
          parsed: fullStreet,
        });
      },
    );

    const numericStreet = 'Endereço: Rua Exemplo, 42 Complemento: Via Interna';

    it.each([
      'Complemento:',
      'Extensão',
      'Ramal',
      'Estrada Interna',
      'Complemento: Via Interna',
      'Complemento:Via Interna',
    ])('should append a number to the street ending in %s', (suffix) => {
      const { data } = parser.parse(
        withGeneratorLines([
          name,
          taxId,
          `Endereço: Rua Exemplo, 42 ${suffix}`,
          '12',
          city,
          state,
        ]),
      );

      expect(data.generator).toMatchObject({
        address: {
          confidence: 'high',
          parsed: `Rua Exemplo, 42 ${suffix.replace('ã', 'a')} 12`,
        },
        city: { confidence: 'high', parsed: 'Cidade Interior' },
        state: { confidence: 'high', parsed: 'RS' },
      });
    });

    it.each([
      [street, '12', city, state],
      ['Endereço:', '12', city, state],
      ['Endereço:', '12A', city, state],
      ['Endereço:', '12A MTR 123456789', city, state],
      ['Endereço:', '12 MTR 123456789', city, state],
      ['Endereço:', '12 13', city, state],
      ['Endereço:', `12 ${city} ${state}`],
      ['Endereço:', 'MTR 123456789', city, state],
      ['Endereço: Complemento Via Interna', '12', city, state],
      [street, 'MTR123456789', city, state],
      ['Endereço: Complemento:', '12', city, state],
      ['Endereço: Rua Exemplo CEP: Ramal', '12', city, state],
      [numericStreet, '123456789', city, state],
      [numericStreet, '1234567890', city, state],
      [street, 'MTR 123456789', city, state],
      [numericStreet, '12345', city, state],
      [numericStreet, '12A', city, state],
      [numericStreet, '12', '13', city, state],
      [numericStreet, city, '12', state],
      [numericStreet, '12', city, 'UF: XX'],
      [numericStreet, '12', 'Município:', state],
      [numericStreet, '12', city, state, 'Outra linha'],
    ])('should reject ambiguous numeric address lines %#', (...lines) => {
      const { data } = parser.parse(
        withGeneratorLines([name, taxId, ...lines]),
      );

      expect(data.generator?.address).toMatchObject({
        confidence: 'low',
        parsed: '',
      });
    });

    it.each([
      [0.51, 0.29],
      [0.04, 0.279],
      [0.04, 0.32],
    ])('should reject a misplaced number at %f, %f', (left, top) => {
      const { data } = parser.parse(
        withGeneratorLines(
          [name, taxId, numericStreet, '12', city, state],
          left,
          top,
        ),
      );

      expect(data.generator?.address.confidence).toBe('low');
    });

    it.each([
      [2, 'Razão Social:'],
      [3, '12'],
      [4, 'Endereço:'],
      [5, 'Identificação dos Resíduos'],
      [8, 'Outra seção'],
    ] as const)(
      'should require the generator block at index %i',
      (index, text) => {
        const input = withGeneratorLines([
          name,
          taxId,
          numericStreet,
          '12',
          city,
          state,
        ]);
        const blocks = input.blocks.with(index, {
          ...input.blocks[index]!,
          text,
        });

        expect(
          parser.parse({ ...input, blocks }).data.generator?.address.confidence,
        ).toBe('low');
      },
    );

    it('should reject a number without a readable line height', () => {
      const input = withGeneratorLines([
        name,
        taxId,
        numericStreet,
        '12',
        city,
        state,
      ]);
      const number = input.blocks[5]!;
      const blocks = input.blocks.with(5, {
        ...number,
        boundingBox: { ...number.boundingBox!, height: 0 },
      });

      expect(
        parser.parse({ ...input, blocks }).data.generator?.address.confidence,
      ).toBe('low');
    });

    // Table cells put each wrapped half on its own line, in an order OCR picks.
    it.each([
      [name, nameTail, taxId, street, continuation, city, state],
      [name, taxId, nameTail, street, continuation, city, state],
      [name, nameTail, taxId, street, city, continuation, state],
      [`${name} ${taxId}`, nameTail, street, continuation, city, state],
    ])(
      'should read the address when the generator name also wraps: %#',
      (...generatorLines) => {
        const streetIndex = generatorLines.indexOf(street);
        const input = withGeneratorLines(generatorLines);
        const streetBox = input.blocks[streetIndex + 2]!.boundingBox!;
        const blocks = input.blocks.map((block) =>
          block.text === continuation
            ? {
                ...block,
                boundingBox: { ...streetBox, top: streetBox.top + 0.012 },
              }
            : block,
        );

        const { data } = parser.parse({ ...input, blocks });

        expect(data.generator).toMatchObject({
          address: {
            confidence: 'high',
            parsed:
              'Avenida dos Ipes, nº 840 RESTAURANTE INTERNO BLOCO DE SERVICOS',
          },
          city: { confidence: 'high', parsed: 'Cidade Interior' },
          state: { confidence: 'high', parsed: 'RS' },
        });
      },
    );

    it.each([
      [name, nameTail, 'OUTRA LINHA', taxId],
      [name, taxId, taxId],
      [name, nameTail],
      [name, 'Nome Fantasia: UNIDADE', taxId],
    ])(
      'should abstain when the identity lines are ambiguous: %#',
      (...identity) => {
        const { data } = parser.parse(
          withGeneratorLines([...identity, ...wrappedAddress.slice(2)]),
        );

        expect(data.generator?.address.confidence ?? 'low').toBe('low');
      },
    );

    it('should abstain when no identity line precedes the street', () => {
      const input = withGeneratorLines(wrappedAddress.slice(2));
      const { data } = parser.parse({
        ...input,
        rawText: `${input.rawText}\n${wrappedAddress.slice(0, 2).join('\n')}`,
      });

      expect(data.generator?.address.confidence).toBe('low');
    });

    it('should abstain when the address tail is missing', () => {
      const { data } = parser.parse(
        withGeneratorLines(wrappedAddress.slice(0, 3)),
      );

      expect(data.generator?.address.confidence).toBe('low');
    });

    it('should abstain when a combined identity line has a blank name', () => {
      const { data } = parser.parse(
        withGeneratorLines([
          'Razão Social:  CPF/CNPJ: 55.666.777/0035-99',
          ...wrappedAddress.slice(2),
        ]),
      );

      expect(data.generator?.address.confidence).toBe('low');
    });

    it.each([
      'Complemento: BLOCO DE SERVIÇOS',
      'Complemento BLOCO DE SERVIÇOS',
      'CEP 12345-678',
      'Identificação do Transportador',
    ])(
      'should keep the address unobserved when the next line is %s',
      (interveningLine) => {
        const generatorLines = wrappedAddress.with(3, interveningLine);
        const { data } = parser.parse(withGeneratorLines(generatorLines));

        expect(data.generator).toMatchObject({
          address: { confidence: 'low' },
          city: { confidence: 'low' },
          state: { confidence: 'low' },
        });
      },
    );

    it.each([
      { description: 'in another column', left: 0.5, top: 0.29 },
      { description: 'overlapping the street line', left: 0.04, top: 0.279 },
    ])('should abstain when the next line is $description', ({ left, top }) => {
      const { data } = parser.parse(
        withGeneratorLines(wrappedAddress, left, top),
      );

      expect(data.generator?.address.confidence).toBe('low');
    });

    it('should abstain when the street line has no height', () => {
      const input = withGeneratorLines(wrappedAddress, 0.04, 0.23 + 4 * 0.012);
      const blocks = input.blocks.map((block, index) =>
        index === 4 && block.boundingBox
          ? { ...block, boundingBox: { ...block.boundingBox, height: 0 } }
          : block,
      );
      const { data } = parser.parse({ ...input, blocks });

      expect(data.generator?.address.confidence).toBe('low');
    });

    it.each([
      [2, 'Avenida dos Ipês, nº 840 RESTAURANTE INTERNO'],
      [4, 'Cidade Interior'],
      [5, 'RS'],
      [5, 'UF: ZZ'],
    ] as const)('should abstain when field %i reads %s', (index, text) => {
      const { data } = parser.parse(
        withGeneratorLines(wrappedAddress.with(index, text)),
      );

      expect(data.generator?.address.confidence).toBe('low');
    });

    it.each([false, true])(
      'should abstain without street text (empty OCR block: %s)',
      (includeEmptyBlock) => {
        const input = withGeneratorLines(wrappedAddress);
        const streetBox = input.blocks[4]?.boundingBox;
        const blocks = includeEmptyBlock
          ? input.blocks.with(4, {
              blockType: 'LINE',
              ...(streetBox && { boundingBox: streetBox }),
              id: 'empty',
            })
          : input.blocks.slice(0, 4);

        const { data } = parser.parse({ ...input, blocks });

        expect(data.generator?.address.confidence).toBe('low');
      },
    );

    it.each([
      { blockCount: 2, field: 'generator identity' },
      { blockCount: 8, field: 'waste section boundary' },
    ])('should abstain when the $field is missing', ({ blockCount }) => {
      const input = withGeneratorLines(wrappedAddress);
      const { data } = parser.parse({
        ...input,
        blocks: input.blocks.slice(0, blockCount),
      });

      expect(data.generator?.address.confidence).toBe('low');
    });

    it('should report a blank street and read the city and state on their own', () => {
      const { data, reviewReasons } = parser.parse(withAddressRow());

      expect(data.generator).toMatchObject({
        address: { blank: true, confidence: 'low', parsed: '' },
        city: { confidence: 'high', parsed: 'Cidade Interior' },
        state: { confidence: 'high', parsed: 'RS' },
      });
      expect(data.blankFields).toContain('generator.address');

      const codes = reviewReasons.map(({ code }) => code);

      expect(codes).toContain('BLANK_FIELD_GENERATOR.ADDRESS');
      expect(
        codes.filter((code) =>
          /^LOW_CONFIDENCE_GENERATOR\.(?:ADDRESS|CITY|STATE)$/.test(code),
        ),
      ).toEqual([]);
    });

    it('should keep an unreadable city low beside a blank street', () => {
      const { data } = parser.parse(withAddressRow({ city: 'Municipio:' }));

      expect(data.generator).toMatchObject({
        address: { blank: true },
        city: { confidence: 'low', parsed: '' },
        state: { confidence: 'high', parsed: 'RS' },
      });
    });

    it('should not take the city and state from below the generator section', () => {
      const { data } = parser.parse(
        withAddressRow({
          city: 'Municipio:',
          wasteRows: [['Municipio: Outra Cidade', 0.51, 0.5, 99]],
        }),
      );

      expect(data.generator).toMatchObject({
        address: { blank: true },
        city: { confidence: 'low', parsed: '' },
      });
    });

    it.each(['Identificação do Gerador', 'Identificação dos Resíduos'])(
      'should keep the street low confidence without the "%s" heading',
      (heading) => {
        const input = withAddressRow();
        const { data } = parser.parse({
          ...input,
          blocks: input.blocks.filter(({ text }) => text !== heading),
        });

        expect(data.generator?.address.confidence).toBe('low');
        expect(data.generator?.address.blank).toBeUndefined();
      },
    );

    it('should read a filled street on the same row', () => {
      const { data } = parser.parse(
        withAddressRow({ street: 'Endereço: Avenida dos Ipês, nº 840' }),
      );

      expect(data.generator).toMatchObject({
        address: { confidence: 'high', parsed: 'Avenida dos Ipes, nº 840' },
        city: { confidence: 'high', parsed: 'Cidade Interior' },
        state: { confidence: 'high', parsed: 'RS' },
      });
      expect(data.blankFields).toBeUndefined();
    });

    it.each([
      { case: 'the label is poorly read', input: { labelConfidence: 60 } },
      {
        case: 'the next heading is poorly read',
        input: { headingConfidence: 60 },
      },
      {
        case: 'something is printed under the label',
        input: { valueRows: [['Av1 ///', 0.04, 0.313, 60] as AddressRow] },
      },
      {
        case: 'something is printed below and right of the label',
        input: { valueRows: [['Av1 ///', 0.4, 0.313, 60] as AddressRow] },
      },
      {
        case: 'something is printed beside the label',
        input: { valueRows: [['Av1 ///', 0.36, 0.3, 60] as AddressRow] },
      },
      {
        case: 'an image sits under the label',
        input: {
          valueRows: [['', 0.04, 0.313, 99, 'IMAGE'] as AddressRow],
        },
      },
    ])('should keep the street low confidence when $case', ({ input }) => {
      const { data } = parser.parse(withAddressRow(input));

      expect(data.generator).toMatchObject({
        address: { confidence: 'low', parsed: '' },
        city: { confidence: 'low' },
        state: { confidence: 'low' },
      });
      expect(data.generator?.address.blank).toBeUndefined();
    });

    it('should parse all fields from a valid CDF document', () => {
      const result = parser.parse(stubTextExtractionResult(validCdfText));

      expect(result.data.documentNumber?.parsed).toBe('2154920/2023');
      expect(result.data.documentNumber?.confidence).toBe('high');

      expect(result.data.recycler?.name.parsed).toBe(
        'ADUBOS VERDES ORGANICOS LTDA',
      );
      expect(result.data.recycler?.taxId.parsed).toBe('44.555.666/0001-88');
      expect(result.data.recycler?.name.confidence).toBe('high');

      expect(result.data.generator?.name.parsed).toBe('Laticinios Modelo LTDA');
      expect(result.data.generator?.taxId.parsed).toBe('55.666.777/0035-99');
      expect(result.data.generator?.address.parsed).toBe(
        'Rua Industrial, nº S/N',
      );
      expect(result.data.generator?.city.parsed).toBe('Cidade Interior');
      expect(result.data.generator?.state.parsed).toBe('RS');
      expect(result.data.generator?.name.confidence).toBe('high');

      expect(result.data.issueDate?.parsed).toBe('10/04/2023');
      expect(result.data.issueDate?.confidence).toBe('high');

      expect(result.data.processingPeriod?.parsed).toBe(
        '01/02/2023 ate 28/02/2023',
      );

      expect(result.data.documentType).toBe('recyclingManifest');
      expect(result.reviewRequired).toBe(false);
    });

    describe('split waste rows', () => {
      const row = '1. 990011 - Resíduo de teste';
      const details = 'Classe II A 7,25000 Tonelada Compostagem';

      it.each([
        'Resíduos orgânicos não abrangidos em 98 76 54 (*)',
        'Materiais não especificados em 97 65 43',
      ])('keeps a textual code reference in %s', (description) => {
        const text = documentText(`1. 990022 - ${description}`, details);

        expect(
          parser.parse(stubTextExtractionResult(text)).data.wasteEntries
            ?.parsed,
        ).toMatchObject([{ code: '990022', quantity: 7.25, unit: 'Tonelada' }]);
      });

      it.each([true, false])(
        'stops at the MTR list with merged cells = %s',
        (merged) => {
          const blocks = [
            cell('Identificação dos Resíduos', 0.05, 0.26),
            ...sinfatWasteHeaderBlocks,
            cell(
              '1. 990022 - Resíduos orgânicos não abrangidos em 98 76 54 (*)',
              0.05,
              0.31,
            ),
            ...(merged
              ? [
                  cell(
                    'Classe II A   6,45000   Tonelada   Compostagem',
                    0.46,
                    0.33,
                  ),
                ]
              : [
                  cell('Classe II A', 0.46, 0.33),
                  cell('6,45000', 0.56, 0.33),
                  cell('Tonelada', 0.66, 0.33),
                  cell('Compostagem', 0.76, 0.33),
                ]),
            cell('  MTRs   incluídos', 0.05, 0.38),
            cell('9900000001, 9900000002', 0.05, 0.4),
          ];
          const { data } = parser.parse(
            stubTextExtractionResultWithBlocks(
              blocks.map(({ text }) => text).join('\n'),
              blocks,
            ),
          );

          expect(data.wasteEntries?.parsed).toMatchObject([
            {
              code: '990022',
              description: expect.stringContaining('98 76 54 (*)'),
              quantity: 6.45,
              unit: 'Tonelada',
            },
          ]);
          expect(data.transportManifests?.parsed).toHaveLength(2);
        },
      );

      it.each([
        [details, 7.25],
        ['Classe I 13,8 Tonelada Tratamento térmico', 13.8],
      ] as const)('reads the printed mass once from %s', (line, quantity) => {
        const { data } = parser.parse(
          stubTextExtractionResult(documentText(row, line)),
        );

        expect(data.wasteEntries?.parsed).toMatchObject([
          {
            code: '990011',
            description: 'Residuo de teste',
            quantity,
            unit: 'Tonelada',
          },
        ]);
        expect(data.transportManifests?.parsed).toHaveLength(3);
      });

      it.each([
        ['990011', '', 7.25],
        ['990012', '', undefined],
        ['990011', 'kg', undefined],
      ] as const)(
        'checks the table code %s and unit "%s" before recovery',
        (code, unit, expected) => {
          const { data } = parser.parse(
            stubTextExtractionResultWithBlocks(
              documentText(
                'Resíduo Classe Quantidade Unidade Tecnologia',
                row,
                details,
              ),
              [
                ...sinfatWasteHeaderBlocks,
                cell(row.replace('990011', code), 0.05, 0.31, 0.3),
                cell(details, 0.46, 0.33, 0.4),
                ...(unit ? [cell(unit, 0.66, 0.31)] : []),
              ],
            ),
          );

          expect(data.wasteEntries?.parsed[0]?.quantity).toBe(expected);
          expect(data.wasteEntries?.parsed[0]?.code).toBe(code);
        },
      );

      it.each([
        [row, 'Classe II A 1.2,50 Tonelada Compostagem'],
        [row, 'Classe II A 7,25000 Compostagem'],
        [`${row} 8,2 Tonelada`, details],
        [`${row} 8 Tonelada`, details],
        [`${row} 98 76 54 (*)`, details],
        [`${row} em 98 76 54 32`, details],
        [`${row} em 98 76 54 8 Tonelada`, details],
        [`${row} 8 kg em 98 76 54 (*)`, details],
        [`${row} em 987654`, details],
        [`${row} 2. 990012 - Outro material`, details],
        ['Identificação dos Resíduos', row, details],
        ['Lote 990011 - Teste', details],
        [row, 'Classe II A 7,25 9,50 Tonelada Compostagem'],
        [row, 'Classe II A 7,25 Tonelada Compostagem 9,50 Tonelada'],
        [row, 'Total 7,25 Tonelada Compostagem'],
        [row, details, details],
        [row, 'Observações', details],
        [row, '2. 990012 - Outro material', details],
        [row, details, '2. 990012 - Outro material', details],
      ])('leaves ambiguous or incomplete evidence unread (%#)', (...lines) => {
        const { data } = parser.parse(
          stubTextExtractionResult(documentText(...lines)),
        );

        expect(data.wasteEntries).toBeUndefined();
      });
    });

    it('should extract waste entries with code, classification, quantity, unit, and technology', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validCdfText, [
          ...sinfatWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.4 },
            text: '1. 040108 - Residuos de couros (aparas, residuos de corte, po de rebaixamento, po de lixamento)',
          },
          {
            boundingBox: { height: 0.02, left: 0.46, top: 0.31, width: 0.08 },
            text: 'Classe II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.578, top: 0.31, width: 0.04 },
            text: '1,95000',
          },
          {
            boundingBox: { height: 0.02, left: 0.652, top: 0.31, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.749, top: 0.31, width: 0.09 },
            text: 'Compostagem',
          },
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.33, width: 0.4 },
            text: '2. 020301 - Lamas de lavagem, limpeza, descasque, centrifugacao e separacao',
          },
          {
            boundingBox: { height: 0.02, left: 0.46, top: 0.33, width: 0.08 },
            text: 'Classe II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.578, top: 0.33, width: 0.04 },
            text: '3,50000',
          },
          {
            boundingBox: { height: 0.02, left: 0.652, top: 0.33, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.749, top: 0.33, width: 0.09 },
            text: 'Compostagem',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(2);

      const firstEntry = result.data.wasteEntries?.parsed[0];

      expect(firstEntry?.code).toBe('040108');
      expect(firstEntry?.classification).toBe('Classe II A');
      expect(firstEntry?.quantity).toBe(1.95);
      expect(firstEntry?.unit).toBe('Tonelada');
      expect(firstEntry?.technology).toBe('Compostagem');

      const secondEntry = result.data.wasteEntries?.parsed[1];

      expect(secondEntry?.code).toBe('020301');
      expect(secondEntry?.quantity).toBe(3.5);
    });

    it('should extract transport manifest numbers', () => {
      const result = parser.parse(stubTextExtractionResult(validCdfText));

      expect(result.data.transportManifests?.parsed).toEqual([
        '2302037916',
        '2302037795',
        '2302037801',
      ]);
    });

    it('should extract 9-digit transport manifest numbers when the section runs to the end of the document', () => {
      const text = [
        'Certificado de Destinação Final CDF nº 2154920/2026',
        'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Identificação do Gerador',
        'Razão Social: Laticínios Modelo LTDA CPF/CNPJ: 55.666.777/0035-99',
        'Declaração',
        'Cidade Interior, 10/04/2026',
        'MTRs incluidos',
        '612345678, 612345679, 612345680',
        'CDF emitido no Sistema MTR',
        'FAZENDA EXEMPLO, nº S/N Zona Rural Cep 12345000 Cidade Interior RS',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.transportManifests?.parsed).toEqual([
        '612345678',
        '612345679',
        '612345680',
      ]);
    });

    it('should set low confidence when recycler preamble is missing', () => {
      const noRecyclerText = [
        'Certificado de Destinação Final CDF nº 100/2023',
        'Identificação do Gerador',
        'Razão Social: Some Company LTDA CPF/CNPJ: 02.089.969/0035-55',
        'Declaração',
        'Cidade Interior, 10/04/2023',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noRecyclerText));

      expect(result.data.recycler?.name.confidence).toBe('low');
      expect(result.reviewRequired).toBe(true);
    });

    it('should set low confidence when generator section is missing', () => {
      const noGeneratorText = [
        'Certificado de Destinação Final CDF nº 100/2023',
        'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Declaração',
        'Cidade Interior, 10/04/2023',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noGeneratorText));

      expect(result.data.generator?.name.confidence).toBe('low');
      expect(result.reviewRequired).toBe(true);
    });

    it('should set reviewRequired when required fields are missing', () => {
      const incompleteCdfText = [
        'Certificado de Destinação Final',
        'Some random text without useful data',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(incompleteCdfText));

      expect(result.reviewRequired).toBe(true);
    });

    it('should handle CDF number variations', () => {
      const variations = [
        { expected: '2154920/2023', text: 'CDF nº 2154920/2023' },
        { expected: '100/2023', text: 'CDF n° 100/2023' },
        { expected: '12345', text: 'CDF: 12345' },
      ];

      for (const { expected, text } of variations) {
        const fullText = `${text}\nDeclaração\n01/01/2024`;
        const result = parser.parse(stubTextExtractionResult(fullText));

        expect(result.data.documentNumber?.parsed).toBe(expected);
      }
    });

    it('should extract issue date from Declaração section', () => {
      const text = [
        'CDF nº 100/2023',
        'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Identificação do Gerador',
        'Razão Social: Company LTDA CPF/CNPJ: 02.089.969/0035-55',
        'Declaração',
        'Declaramos que os resíduos foram destinados.',
        'Cidade Interior, 15/06/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.issueDate?.parsed).toBe('15/06/2024');
    });

    it.each([
      {
        lines: ['Declaração', 'CDF Alterado em: 07/01/2025', '31/12/2024'],
        scenario: 'the alteration date first',
      },
      {
        lines: ['Declaração', '31/12/2024', 'CDF Alterado em: 07/01/2025'],
        scenario: 'the issue date first',
      },
      {
        lines: ['Declaracao.', '31/12/2024', 'CDF Alterado em: 07/01/2025'],
        scenario: 'a period after the heading',
      },
      {
        lines: ['Declaração: 31/12/2024', 'CDF Alterado em: 07/01/2025'],
        scenario: 'the issue date on the heading line',
      },
    ])(
      'should read a bare declaration date in an altered CDF with $scenario',
      ({ lines }) => {
        const text = ['CDF 54321/2024', ...lines].join('\n');

        expect(
          parser.parse(stubTextExtractionResult(text)).data.issueDate,
        ).toMatchObject({ confidence: 'high', parsed: '31/12/2024' });
      },
    );

    it('should extract generator taxId when it is a CPF', () => {
      const text = [
        'CDF nº 100/2023',
        'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Identificação do Gerador',
        'Razão Social: Pedro Santos CPF/CNPJ: 123.456.789-01',
        'Endereço: Rua Principal, 100 Municipio: São Paulo UF: SP',
        'Declaração',
        'São Paulo, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.generator?.taxId.parsed).toBe('123.456.789-01');
      expect(result.data.generator?.name.parsed).toBe('Pedro Santos');
    });

    it('should extract processing period range', () => {
      const text = [
        'CDF nº 100/2023',
        'Periodo: 01/01/2024 até 31/03/2024',
        'Declaração',
        'City, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.processingPeriod?.parsed).toBe(
        '01/01/2024 ate 31/03/2024',
      );
    });

    it('should not extract waste entries when none are present', () => {
      const noWasteText = [
        'CDF nº 100/2023',
        'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Declaração',
        'City, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noWasteText));

      expect(result.data.wasteEntries).toBeUndefined();
    });

    it('should not extract transport manifests when section is missing', () => {
      const noMtrText = [
        'CDF nº 100/2023',
        'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Declaração',
        'City, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noMtrText));

      expect(result.data.transportManifests).toBeUndefined();
    });

    it('should extract environmental license', () => {
      const text = [
        'CDF nº 100/2023',
        'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Licença Ambiental: LO-12345/2024',
        'Identificação do Gerador',
        'Razão Social: Company LTDA CPF/CNPJ: 02.089.969/0035-55',
        'Declaração',
        'City, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.environmentalLicense?.parsed).toBe('LO-12345/2024');
    });

    it('should skip rows with non-code residuo text in bounding-box table', () => {
      const rawText = [
        'Certificado de Destinação Final CDF nº 100/2025',
        'BIOPROCESSO LTDA, CPF/CNPJ 66.777.888/0003-11 certifica que recebeu',
        'Identificação dos Resíduos',
        'Resíduo Classe Quantidade Unidade Tecnologia',
        'random text',
        'Declaração',
        'City, 31/03/2025',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinfatWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.15 },
            text: 'random text',
          },
        ]),
      );

      expect(result.data.wasteEntries).toBeUndefined();
    });

    it('should extract waste entry from blocks without quantity columns', () => {
      const rawText = [
        'Certificado de Destinação Final CDF nº 100/2025',
        'BIOPROCESSO LTDA, CPF/CNPJ 66.777.888/0003-11 certifica que recebeu',
        'Identificação dos Resíduos',
        'Resíduo Classe Quantidade Unidade Tecnologia',
        '1. 020204 - Lodos do Tratamento',
        'Declaração',
        'City, 31/03/2025',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinfatWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.34 },
            text: '1. 020204 - Lodos do Tratamento',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(1);

      const entry = result.data.wasteEntries?.parsed[0];

      expect(entry?.code).toBe('020204');
      expect(entry?.description).toBe('Lodos do Tratamento');
      expect(entry?.classification).toBeUndefined();
      expect(entry?.quantity).toBeUndefined();
      expect(entry?.unit).toBeUndefined();
      expect(entry?.technology).toBeUndefined();
    });

    it('should extract waste entries from bounding-box table when blocks are available', () => {
      const rawText = [
        'Certificado de Destinação Final CDF nº 3305038/2025',
        'BIOPROCESSO SOLUCOES AMBIENTAIS LTDA, CPF/CNPJ 66.777.888/0003-11 certifica que recebeu',
        'Identificação dos Resíduos',
        'Resíduo Classe Quantidade Unidade Tecnologia',
        '1. 020204 - Lodos do Tratamento local de efluentes Classe II A 2,41000 Tonelada Compostagem',
        'Declaração',
        'Cidade Rural, 31/03/2025',
        'MTRs incluidos',
        '1224257176, 1224231434',
        'Nome do Responsável',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinfatWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.34 },
            text: '1. 020204 - Lodos do Tratamento local de efluentes',
          },
          {
            boundingBox: { height: 0.02, left: 0.46, top: 0.31, width: 0.08 },
            text: 'Classe II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.578, top: 0.31, width: 0.04 },
            text: '2,41000',
          },
          {
            boundingBox: { height: 0.02, left: 0.652, top: 0.31, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.749, top: 0.31, width: 0.09 },
            text: 'Compostagem',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(1);

      const entry = result.data.wasteEntries?.parsed[0];

      expect(entry?.code).toBe('020204');
      expect(entry?.description).toBe('Lodos do Tratamento local de efluentes');
      expect(entry?.classification).toBe('Classe II A');
      expect(entry?.quantity).toBe(2.41);
      expect(entry?.unit).toBe('Tonelada');
      expect(entry?.technology).toBe('Compostagem');
      expect(result.data.wasteEntries?.confidence).toBe('high');
    });

    it('should merge multi-line waste descriptions and stop at Observacoes boundary', () => {
      const rawText = [
        'Certificado de Destinacao Final CDF nº 9900001/2025',
        'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Identificacao dos Residuos',
        'Residuo Classe Quantidade Unidade Tecnologia',
        '1. 020106 - Fezes, urina e estrume de animais (incluindo palha suja),',
        'efluentes recolhidos separadamente e tratados noutro local',
        'Classe II A 420,00000 Tonelada Compostagem',
        'Observacoes',
        'Declaracao.',
        'MTRs incluidos',
        '1224249738, 0125173306, 0125074115',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinfatWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.4 },
            text: '1. 020106 - Fezes, urina e estrume de animais (incluindo palha suja),',
          },
          {
            boundingBox: { height: 0.02, left: 0.46, top: 0.31, width: 0.08 },
            text: 'Classe II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.578, top: 0.31, width: 0.04 },
            text: '420,00000',
          },
          {
            boundingBox: { height: 0.02, left: 0.652, top: 0.31, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.749, top: 0.31, width: 0.09 },
            text: 'Compostagem',
          },
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.33, width: 0.4 },
            text: 'efluentes recolhidos separadamente e tratados noutro local',
          },
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.38, width: 0.1 },
            text: 'Observacoes',
          },
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.45, width: 0.3 },
            text: '1224249738, 0125173306, 0125074115',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(1);

      const entry = result.data.wasteEntries?.parsed[0];

      expect(entry?.code).toBe('020106');
      expect(entry?.description).toBe(
        'Fezes, urina e estrume de animais (incluindo palha suja), efluentes recolhidos separadamente e tratados noutro local',
      );
      expect(entry?.classification).toBe('Classe II A');
      expect(entry?.quantity).toBe(420);
    });

    it('should carry over data columns from continuation rows when data is Y-aligned with the continuation line', () => {
      const rawText = [
        'Certificado de Destinacao Final CDF nº 9900002/2025',
        'VERDE ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Identificacao dos Residuos',
        'Residuo Classe Quantidade Unidade Tecnologia',
        '1. 020106 - Fezes, urina e estrume de animais (incluindo palha suja),',
        'efluentes recolhidos separadamente e tratados noutro local Classe II A 420,00000 Tonelada Compostagem',
        'Observacoes',
        'Declaracao.',
        'MTRs incluidos',
        '9900000001, 9900000002',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinfatWasteHeaderBlocks,
          {
            boundingBox: { height: 0.01, left: 0.05, top: 0.31, width: 0.4 },
            text: '1. 020106 - Fezes, urina e estrume de animais (incluindo palha suja),',
          },
          {
            boundingBox: { height: 0.01, left: 0.05, top: 0.33, width: 0.4 },
            text: 'efluentes recolhidos separadamente e tratados noutro local',
          },
          {
            boundingBox: { height: 0.008, left: 0.46, top: 0.325, width: 0.08 },
            text: 'Classe II A',
          },
          {
            boundingBox: {
              height: 0.009,
              left: 0.578,
              top: 0.325,
              width: 0.04,
            },
            text: '420,00000',
          },
          {
            boundingBox: {
              height: 0.008,
              left: 0.652,
              top: 0.325,
              width: 0.06,
            },
            text: 'Tonelada',
          },
          {
            boundingBox: {
              height: 0.009,
              left: 0.749,
              top: 0.325,
              width: 0.09,
            },
            text: 'Compostagem',
          },
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.38, width: 0.1 },
            text: 'Observacoes',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(1);

      const entry = result.data.wasteEntries?.parsed[0];

      expect(entry?.code).toBe('020106');
      expect(entry?.description).toBe(
        'Fezes, urina e estrume de animais (incluindo palha suja), efluentes recolhidos separadamente e tratados noutro local',
      );
      expect(entry?.classification).toBe('Classe II A');
      expect(entry?.quantity).toBe(420);
      expect(entry?.unit).toBe('Tonelada');
      expect(entry?.technology).toBe('Compostagem');
    });

    it('should exclude MTR numbers below the Observacoes table boundary', () => {
      const rawText = [
        'Certificado de Destinacao Final CDF nº 100/2025',
        'VERDE SOLUCOES LTDA, CPF/CNPJ 66.777.888/0003-11 certifica que recebeu',
        'Identificacao dos Residuos',
        'Residuo Classe Quantidade Unidade Tecnologia',
        '1. 020106 - Residuos organicos',
        'Observacoes',
        'MTRs incluidos',
        '1224249738, 0125173306',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinfatWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.3 },
            text: '1. 020106 - Residuos organicos',
          },
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.38, width: 0.1 },
            text: 'Observacoes',
          },
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.45, width: 0.3 },
            text: '1224249738, 0125173306',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(1);
      expect(result.data.wasteEntries?.parsed[0]?.code).toBe('020106');
      expect(result.data.wasteEntries?.parsed[0]?.description).not.toContain(
        '1224249738',
      );
    });

    it('should extract generator without address', () => {
      const text = [
        'CDF nº 100/2023',
        'ADUBOS VERDES ORGANICOS LTDA, CPF/CNPJ 44.555.666/0001-88 certifica que recebeu',
        'Identificação do Gerador',
        'Razão Social: Company LTDA CPF/CNPJ: 02.089.969/0035-55',
        'Declaração',
        'City, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.generator?.name.parsed).toBe('Company LTDA');
      expect(result.data.generator?.address.parsed).toBe('');
      expect(result.data.generator?.address.confidence).toBe('low');
      expect(result.data.generator?.city.parsed).toBe('');
      expect(result.data.generator?.city.confidence).toBe('low');
      expect(result.data.generator?.state.parsed).toBe('');
      expect(result.data.generator?.state.confidence).toBe('low');
    });
  });

  describe('getMatchScore', () => {
    it('should return high score for valid CDF text', () => {
      const score = parser.getMatchScore(
        stubTextExtractionResult(validCdfText),
      );

      expect(score).toBeGreaterThan(0.5);
    });

    it('should return low score for non-CDF text', () => {
      const irrelevantText = 'This is a random document with no CDF patterns';
      const score = parser.getMatchScore(
        stubTextExtractionResult(irrelevantText),
      );

      expect(score).toBeLessThan(0.3);
    });

    it('should return medium score for partial CDF text', () => {
      const partialCdfText = [
        'Certificado de Destinação',
        'Gerador',
        'Resíduo tratado',
      ].join('\n');
      const score = parser.getMatchScore(
        stubTextExtractionResult(partialCdfText),
      );

      expect(score).toBeGreaterThanOrEqual(0.1);
      expect(score).toBeLessThan(0.7);
    });
  });

  describe('metadata', () => {
    it('should have correct document type and layout id', () => {
      expect(parser.documentType).toBe('recyclingManifest');
      expect(parser.layoutId).toBe('cdf-sinfat');
      expect(parser.textractMode).toBe('detect');
    });
  });
});
