import { clearRegistry } from '@carrot-fndn/shared/document-extractor';
import {
  stubTextExtractionResult,
  stubTextExtractionResultWithBlocks,
} from '@carrot-fndn/shared/text-extractor';

import { CdfSinirParser } from './cdf-sinir.parser';

const high = (parsed: string) => ({ confidence: 'high', parsed });

const syntheticWasteRow = (top: number, code: string, quantity: string) => [
  {
    boundingBox: { height: 0.02, left: 0.05, top, width: 0.25 },
    text: `${code} Residuo sintetico`,
  },
  {
    boundingBox: { height: 0.02, left: 0.678, top, width: 0.04 },
    text: quantity,
  },
  {
    boundingBox: { height: 0.02, left: 0.752, top, width: 0.06 },
    text: 'kg',
  },
];

describe('CdfSinirParser', () => {
  const parser = new CdfSinirParser();

  beforeEach(() => {
    clearRegistry();
  });

  const sinirWasteHeaderBlocks = [
    {
      boundingBox: { height: 0.02, left: 0.05, top: 0.29, width: 0.05 },
      text: 'Residuo',
    },
    {
      boundingBox: { height: 0.02, left: 0.575, top: 0.29, width: 0.04 },
      text: 'Classe',
    },
    {
      boundingBox: { height: 0.02, left: 0.663, top: 0.29, width: 0.07 },
      text: 'Quantidade',
    },
    {
      boundingBox: { height: 0.02, left: 0.757, top: 0.29, width: 0.05 },
      text: 'Unidade',
    },
    {
      boundingBox: { height: 0.02, left: 0.858, top: 0.29, width: 0.07 },
      text: 'Tratamento',
    },
  ];

  const validSinirCdfText = [
    'CERTIFICADO DE DESTINAÇÃO FINAL',
    'CDF nº 3001234/2025',
    'Periodo: 01/04/2025 a 30/04/2025',
    'EMPRESA RECICLADORA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
    'os resíduos abaixo discriminados.',
    'Licença Ambiental: LO-1234/2024',
    '',
    'Razão Social:',
    'LATICÍNIOS MODELO LTDA',
    'CPF/CNPJ:',
    '55666777003599',
    'Endereço: Rua Industrial, nº S/N Municipio: Cidade Interior UF: RS',
    '',
    'Identificação dos Resíduos',
    '040108 - Resíduos de couros',
    'Classe II A 1,95000 Tonelada Tratamento',
    '020301 - Lamas de lavagem',
    'Classe II A 3,50000 Tonelada Compostagem',
    '',
    'Declaração',
    'Declaramos que os resíduos foram destinados.',
    'Cidade Interior, 10/05/2025',
    '',
    'Manifestos Incluídos:',
    '240001460711, 240001460712, 240001460713',
    'Nome do Responsável',
    '',
    'Sistema MTR do Sinir',
  ].join('\n');

  const parseGenerator = (field: string) => {
    const text = [
      'Nome Recicladora Sintetica, CPF/CNPJ 44555666000188 certifica que recebeu',
      'Identificacao do Gerador',
      'Razao Social:',
      'Transportador Sintetico Gerador',
      field,
      'Endereco: Rua Sintetica',
      'Municipio: Cidade Modelo',
      'UF: SP',
      'Identificacao dos Residuos',
      'Transportador',
      'Razao Social: Transportador Sintetico',
      'CPF/CNPJ: 99888777000166',
    ].join('\n');

    return parser.parse(stubTextExtractionResult(text)).data.generator;
  };

  describe('parse', () => {
    it.each([
      ['CNPJ/CPF: 01234567890', '01234567890'],
      ['CPF/CNPJ\n012.345.678-90', '012.345.678-90'],
      ['CNPJ/CPF: 01234567000189', '01234567000189'],
      ['CPF / CNPJ: 01.234.567/0001-89', '01.234.567/0001-89'],
      ['CNPJ: 01.234.567/0001-89', '01.234.567/0001-89'],
    ])(
      'should preserve generator identity and address for %s',
      (field, taxId) => {
        expect(parseGenerator(field)).toMatchObject({
          address: high('Rua Sintetica'),
          name: high('Transportador Sintetico Gerador'),
          taxId: high(taxId),
        });
      },
    );

    it.each([
      '',
      'CNPJ/CPF:',
      'CNPJ/CPF:\nResponsavel\nNome: Pessoa Sintetica\nCPF/CNPJ: 01234567890',
      'Responsavel\nCPF/CNPJ: 01234567890',
      'Responsável: Pessoa Sintetica\nCPF/CNPJ: 01234567890',
      'Transportador:\nCPF/CNPJ: 01234567890',
      'CNPJ/CPF: 0123456789',
      'CNPJ/CPF: 012345678901',
      'CNPJ/CPF: 0123456789012',
      'CPF/CNPJ: 012345678901234',
      'CNPJ/CPF: 012.345.678-901',
      'CNPJ: 01.234.567/0001-890',
    ])(
      'should leave an absent or malformed generator ID unread for "%s"',
      (field) => {
        expect(parseGenerator(field)?.taxId).toMatchObject({
          confidence: 'low',
          parsed: '',
        });
      },
    );

    it('should flag partial tokens while preserving the number and date read', () => {
      const text = 'CDF 73101/20247\nDeclaração\n101/01/2024';
      const { data } = parser.parse(stubTextExtractionResult(text));

      expect(data.documentNumber).toMatchObject({
        confidence: 'high',
        hasIncompleteToken: true,
        parsed: '73101/2024',
      });
      expect(data.issueDate).toMatchObject({
        confidence: 'high',
        hasIncompleteToken: true,
        parsed: '01/01/2024',
      });
    });

    it('should parse all fields from a valid SINIR CDF document', () => {
      const result = parser.parse(stubTextExtractionResult(validSinirCdfText));

      expect(result.data.documentNumber?.parsed).toBe('3001234/2025');
      expect(result.data.documentNumber?.confidence).toBe('high');

      expect(result.data.recycler?.name.parsed).toBe(
        'EMPRESA RECICLADORA LTDA',
      );
      expect(result.data.recycler?.taxId.parsed).toBe('44555666000188');
      expect(result.data.recycler?.name.confidence).toBe('high');

      expect(result.data.generator?.name.parsed).toBe('LATICINIOS MODELO LTDA');
      expect(result.data.generator?.taxId.parsed).toBe('55666777003599');
      expect(result.data.generator?.name.confidence).toBe('high');

      expect(result.data.generator?.address.parsed).toBe(
        'Rua Industrial, nº S/N',
      );
      expect(result.data.generator?.city.parsed).toBe('Cidade Interior');
      expect(result.data.generator?.state.parsed).toBe('RS');

      expect(result.data.issueDate?.parsed).toBe('10/05/2025');
      expect(result.data.issueDate?.confidence).toBe('high');

      expect(result.data.processingPeriod?.parsed).toBe(
        '01/04/2025 a 30/04/2025',
      );

      expect(result.data.environmentalLicense?.parsed).toBe('LO-1234/2024');

      expect(result.data.documentType).toBe('recyclingManifest');
      expect(result.reviewRequired).toBe(false);
    });

    it('should extract waste entries from blocks', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validSinirCdfText, [
          ...sinirWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.3 },
            text: '040108 - Residuos de couros',
          },
          {
            boundingBox: { height: 0.02, left: 0.56, top: 0.31, width: 0.08 },
            text: 'Classe II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.678, top: 0.31, width: 0.04 },
            text: '1,95000',
          },
          {
            boundingBox: { height: 0.02, left: 0.752, top: 0.31, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.849, top: 0.31, width: 0.09 },
            text: 'Tratamento',
          },
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.33, width: 0.25 },
            text: '020301 - Lamas de lavagem',
          },
          {
            boundingBox: { height: 0.02, left: 0.56, top: 0.33, width: 0.08 },
            text: 'Classe II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.678, top: 0.33, width: 0.04 },
            text: '3,50000',
          },
          {
            boundingBox: { height: 0.02, left: 0.752, top: 0.33, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.849, top: 0.33, width: 0.09 },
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

      const secondEntry = result.data.wasteEntries?.parsed[1];

      expect(secondEntry?.code).toBe('020301');
      expect(secondEntry?.quantity).toBe(3.5);
    });

    it('should extract 12-digit MTR numbers', () => {
      const result = parser.parse(stubTextExtractionResult(validSinirCdfText));

      expect(result.data.transportManifests?.parsed).toEqual([
        '240001460711',
        '240001460712',
        '240001460713',
      ]);
    });

    it('should handle unformatted 14-digit CNPJ for recycler', () => {
      const text = [
        'CDF nº 100/2023',
        'RECICLADORA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        'Declaração',
        'City, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.recycler?.taxId.parsed).toBe('44555666000188');
    });

    it('should extract generator with separate-line labels', () => {
      const text = [
        'CDF nº 100/2023',
        'RECICLADORA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        'Razão Social:',
        'EMPRESA GERADORA LTDA',
        'CNPJ:',
        '12345678000190',
        'Declaração',
        'City, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.generator?.name.parsed).toBe('EMPRESA GERADORA LTDA');
      expect(result.data.generator?.taxId.parsed).toBe('12345678000190');
    });

    it('should extract generator with same-line labels and CNPJ/CPF format', () => {
      const text = [
        'CDF n° 2834634/2024',
        'Período : 20/03/2024 até 30/04/2024',
        'COMPOST VERDE LTDA., CPF/CNPJ 77888999000122 certifica que',
        'recebeu, em sua unidade de Cidade Industrial PR',
        'Identificação do Gerador',
        'Razão Social :Brasturinvest Investimentos Turistico SA',
        'CNPJ/CPF : 44555666000177',
        'Endereço :',
        'Rua Central,499 Bairro Modelo Hotel Centro',
        'Munícipio :',
        'Curitiba',
        'UF PR',
        'Identificação dos Resíduos',
        'Cidade Industrial, 06/05/2024',
        'Responsável',
        'Sistema MTR do Sinir',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.generator?.name.parsed).toBe(
        'Brasturinvest Investimentos Turistico SA',
      );
      expect(result.data.generator?.name.confidence).toBe('high');
      expect(result.data.generator?.taxId.parsed).toBe('44555666000177');
      expect(result.data.generator?.address.parsed).toBe(
        'Rua Central,499 Bairro Modelo Hotel Centro',
      );
      expect(result.data.generator?.city.parsed).toBe('Curitiba');
      expect(result.data.generator?.state.parsed).toBe('PR');
      expect(result.data.issueDate?.parsed).toBe('06/05/2024');
      expect(result.data.issueDate?.confidence).toBe('high');
    });

    it('should extract generator when OCR drops the label colons', () => {
      const text = [
        'COMPOST VERDE LTDA., CPF/CNPJ 77.888.999/0003-22 certifica que recebeu',
        'Identificacao do Gerador',
        'Razao Social Alimentos Exemplo Brasil Ltda',
        'CNPJ/CPF',
        '11.222.333/0001-44',
        'Endereco',
        ':',
        'Rua das Flores ,100',
        'Municipio :',
        'CIDADE MODELO',
        'UF',
        'SP',
        'Identificacao dos Residuos',
      ].join('\n');

      const { data } = parser.parse(stubTextExtractionResult(text));

      expect(data.generator).toMatchObject({
        address: high('Rua das Flores ,100'),
        city: high('CIDADE MODELO'),
        name: high('Alimentos Exemplo Brasil Ltda'),
        state: high('SP'),
        taxId: high('11.222.333/0001-44'),
      });
    });

    it.each([
      [
        'on one line',
        ['COMPOST VERDE LTDA., CPF/CNPJ 77.888.999/0003-22 certifica que'],
      ],
      [
        'wrapped after the label',
        ['COMPOST VERDE LTDA., CPF/CNPJ', '77.888.999/0003-22 certifica que'],
      ],
      [
        'when the recycler name contains "nome"',
        ['RENOME RECICLAGEM LTDA., CPF/CNPJ 77.888.999/0003-22 certifica que'],
      ],
    ])(
      'should not take the recycler preamble CNPJ %s as the generator tax id',
      (_case, preamble) => {
        const withGeneratorTaxId = [
          'CDF n° 4001234/2025',
          ...preamble,
          'Identificacao do Gerador',
          'Razao Social Alimentos Exemplo Brasil Ltda',
          'CNPJ/CPF',
          '11.222.333/0001-44',
        ].join('\n');
        const withoutGeneratorTaxId = [
          'CDF n° 4001234/2025',
          ...preamble,
          'Identificacao do Gerador',
          'Razao Social Alimentos Exemplo Brasil Ltda',
          'Identificacao dos Residuos',
        ].join('\n');

        expect(
          parser.parse(stubTextExtractionResult(withGeneratorTaxId)).data
            .generator?.taxId.parsed,
        ).toBe('11.222.333/0001-44');

        const missing = parser.parse(
          stubTextExtractionResult(withoutGeneratorTaxId),
        ).data.generator;

        expect(missing?.taxId.parsed).not.toBe('77.888.999/0003-22');
        expect(missing?.taxId.confidence).toBe('low');
      },
    );

    it('should not take a CNPJ after the generator block as the generator tax id', () => {
      const text = [
        'CDF n° 4001234/2025',
        'Identificacao do Gerador',
        'Razao Social Alimentos Exemplo Brasil Ltda',
        'CNPJ/CPF',
        '123.456.789-0',
        'Identificacao dos Residuos',
        'Transportador',
        'CNPJ 99888777000166',
        'Nome do Responsavel',
        'Fulano de Tal',
        'CPF/CNPJ 88777666000155',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.generator?.taxId.parsed).toBe('');
      expect(result.data.generator?.taxId.confidence).toBe('low');
    });

    it('should extract generator address from multi-line OCR layout', () => {
      const text = [
        'CDF n° 2834634/2024',
        'COMPOST VERDE LTDA., CPF/CNPJ 77888999000122 certifica que',
        'recebeu, em sua unidade de Cidade Industrial PR',
        'Razão Social :Empresa Geradora LTDA',
        'CNPJ/CPF : 44555666000177',
        'Endereço :',
        'Rua Floresta, 1575 Jardim',
        'Munícipio',
        'Curitiba',
        'UF PR',
        'Identificação dos Resíduos',
        'Declaração',
        'Cidade Industrial, 06/05/2024',
        'Responsável',
        'Sistema MTR do Sinir',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.generator?.address.parsed).toBe(
        'Rua Floresta, 1575 Jardim',
      );
      expect(result.data.generator?.address.confidence).toBe('high');
      expect(result.data.generator?.city.parsed).toBe('Curitiba');
      expect(result.data.generator?.state.parsed).toBe('PR');
    });

    it.each([
      {
        expected: '18/02/2025',
        lines: ['Cidade Industrial, 18/02/2025', 'Responsável'],
        scenario: 'before Responsável when Declaração is absent',
      },
      {
        expected: '18/02/2025',
        lines: [
          'quantidades, sob as penas da lei.',
          'Cidade Industrial, 18/02/2025',
          'Maria Exemplo',
          'Gerente Tecnico',
          'Responsável Técnico',
        ],
        scenario:
          'on the line after the legal statement when a signatory precedes Responsável',
      },
      {
        expected: '19/02/2025',
        lines: [
          'quantidades, sob as penas da lei.',
          'Cidade Industrial, 18/02/2025',
          'Outra Cidade, 19/02/2025',
          'Responsável',
        ],
        scenario:
          'before Responsável in preference to the line after the legal statement',
      },
      {
        expected: '19/02/2025',
        lines: [
          'Período: 21/01/2025 a 31/01/2025',
          'quantidades, sob as penas da lei.',
          'Cidade Industrial, 18/02/2025',
          'Outra Cidade, 19/02/2025',
          'Responsável',
          'CDF Alterado em: 07/01/2026',
        ],
        scenario: 'using the same signature priority with an alteration notice',
      },
    ])('should extract the issue date $scenario', ({ expected, lines }) => {
      const text = [
        'CDF nº 100/2023',
        'RECICLADORA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        ...lines,
        'Sistema MTR do Sinir',
      ].join('\n');

      expect(
        parser.parse(stubTextExtractionResult(text)).data.issueDate,
      ).toMatchObject({ confidence: 'high', parsed: expected });
    });

    it('should skip the alteration date before the signature when Declaração is absent', () => {
      const text = [
        'CDF 54321/2024',
        'Cidade Modelo, 01/01/2024',
        'CDF Alterado em:',
        '07/01/2025.',
        'Responsável',
      ].join('\n');

      expect(
        parser.parse(stubTextExtractionResult(text)).data.issueDate?.parsed,
      ).toBe('01/01/2024');
    });

    it('should leave the issue date absent when the signature follows only the alteration date', () => {
      const text = [
        'CDF 54321/2024',
        'CDF Alterado em: 07/01/2025',
        'Responsável',
      ].join('\n');

      expect(
        parser.parse(stubTextExtractionResult(text)).data.issueDate,
      ).toBeUndefined();
    });

    it.each(['', 'CDF Alterado em: 07/01/2026'])(
      'should not read an out-of-position issue date with footer %j',
      (footer) => {
        const text = [
          'CDF nº 100/2023',
          'quantidades, sob as penas da lei.',
          'Maria Exemplo',
          'Cidade Industrial, 18/02/2025',
          footer,
        ].join('\n');

        expect(
          parser.parse(stubTextExtractionResult(text)).data.issueDate?.parsed,
        ).toBeUndefined();
      },
    );

    it('should set low confidence when recycler preamble is missing', () => {
      const noRecyclerText = [
        'CDF nº 100/2023',
        'Razão Social:',
        'Company LTDA',
        'CNPJ:',
        '55666777003599',
        'Declaração',
        'City, 10/04/2023',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noRecyclerText));

      expect(result.data.recycler?.name.confidence).toBe('low');
      expect(result.reviewRequired).toBe(true);
    });

    it('should set low confidence when generator section is missing', () => {
      const noGeneratorText = [
        'CDF nº 100/2023',
        'EMPRESA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        'Declaração',
        'City, 10/04/2023',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noGeneratorText));

      expect(result.data.generator?.name.confidence).toBe('low');
      expect(result.reviewRequired).toBe(true);
    });

    it('should set reviewRequired when required fields are missing', () => {
      const incompleteCdfText = [
        'CERTIFICADO DE DESTINAÇÃO FINAL',
        'Some random text without useful data',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(incompleteCdfText));

      expect(result.reviewRequired).toBe(true);
    });

    it('should not extract waste entries when none are present', () => {
      const noWasteText = [
        'CDF nº 100/2023',
        'EMPRESA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        'Declaração',
        'City, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noWasteText));

      expect(result.data.wasteEntries).toBeUndefined();
    });

    it('should not extract transport manifests when section is missing', () => {
      const noMtrText = [
        'CDF nº 100/2023',
        'EMPRESA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        'Declaração',
        'City, 01/04/2024',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noMtrText));

      expect(result.data.transportManifests).toBeUndefined();
    });

    it('should extract waste entries from bounding-box table when blocks are available', () => {
      const rawText = [
        'CERTIFICADO DE DESTINAÇÃO FINAL',
        'CDF n° 3661772/2025',
        'COMPOST VERDE LTDA., CPF/CNPJ 77888999000122 certifica que recebeu',
        'Identificação dos Resíduos',
        'Resíduo Classe Quantidade Unidade Tratamento',
        '200108 Resíduos biodegradáveis de cozinha e cantinas CLASSE II A 1,1200 Tonelada Compostagem',
        'Declaração',
        'Cidade Industrial, 18/02/2025',
        'Responsável',
        'Sistema MTR do Sinir',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinirWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.34 },
            text: '200108 Residuos biodegradaveis de cozinha e cantinas',
          },
          {
            boundingBox: { height: 0.02, left: 0.56, top: 0.31, width: 0.08 },
            text: 'CLASSE II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.678, top: 0.31, width: 0.04 },
            text: '1,1200',
          },
          {
            boundingBox: { height: 0.02, left: 0.752, top: 0.31, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.849, top: 0.31, width: 0.09 },
            text: 'Compostagem',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(1);

      const entry = result.data.wasteEntries?.parsed[0];

      expect(entry?.code).toBe('200108');
      expect(entry?.description).toBe(
        'Residuos biodegradaveis de cozinha e cantinas',
      );
      expect(entry?.classification).toBe('CLASSE II A');
      expect(entry?.quantity).toBe(1.12);
      expect(entry?.unit).toBe('Tonelada');
      expect(entry?.technology).toBe('Compostagem');
      expect(result.data.wasteEntries?.confidence).toBe('high');
    });

    it('should extract multiple waste entries from bounding-box table', () => {
      const rawText = [
        'CERTIFICADO DE DESTINAÇÃO FINAL',
        'CDF n° 100/2025',
        'RECICLADORA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        'Identificação dos Resíduos',
        'Resíduo Classe Quantidade Unidade Tratamento',
        '040108 Resíduos de couros CLASSE II A 1,9500 Tonelada Tratamento',
        '020301 Lamas de lavagem CLASSE II A 3,5000 Tonelada Compostagem',
        'Declaração',
        'City, 10/05/2025',
        'Responsável',
        'Sistema MTR do Sinir',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinirWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.25 },
            text: '040108 Residuos de couros',
          },
          {
            boundingBox: { height: 0.02, left: 0.56, top: 0.31, width: 0.08 },
            text: 'CLASSE II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.678, top: 0.31, width: 0.04 },
            text: '1,9500',
          },
          {
            boundingBox: { height: 0.02, left: 0.752, top: 0.31, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.849, top: 0.31, width: 0.09 },
            text: 'Tratamento',
          },
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.33, width: 0.22 },
            text: '020301 Lamas de lavagem',
          },
          {
            boundingBox: { height: 0.02, left: 0.56, top: 0.33, width: 0.08 },
            text: 'CLASSE II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.678, top: 0.33, width: 0.04 },
            text: '3,5000',
          },
          {
            boundingBox: { height: 0.02, left: 0.752, top: 0.33, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.849, top: 0.33, width: 0.09 },
            text: 'Compostagem',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(2);

      const first = result.data.wasteEntries?.parsed[0];

      expect(first?.code).toBe('040108');
      expect(first?.description).toBe('Residuos de couros');
      expect(first?.quantity).toBe(1.95);

      const second = result.data.wasteEntries?.parsed[1];

      expect(second?.code).toBe('020301');
      expect(second?.description).toBe('Lamas de lavagem');
      expect(second?.quantity).toBe(3.5);
    });

    it.each([
      { firstTop: 0.32, markers: 'both pages' },
      { firstTop: 0.32, markers: 'second page only' },
      { firstTop: 0.8, markers: 'neither page' },
    ])(
      'should retain both page rows with PAGE markers on $markers',
      ({ firstTop, markers }) => {
        const page = [{ blockType: 'PAGE', text: '' }];
        const result = parser.parse(
          stubTextExtractionResultWithBlocks('CDF nº 1/2025', [
            ...(markers === 'both pages' ? page : []),
            ...sinirWasteHeaderBlocks,
            ...syntheticWasteRow(firstTop, '040108', '100'),
            ...(markers === 'neither page' ? [] : page),
            ...syntheticWasteRow(0.1, '020301', '200'),
          ]),
        );

        expect(result.data.wasteEntries).toMatchObject({
          confidence: 'high',
          parsed: [
            { code: '040108', quantity: 100, unit: 'kg' },
            { code: '020301', quantity: 200, unit: 'kg' },
          ],
        });
      },
    );

    it('should skip rows with non-code residuo text in bounding-box table', () => {
      const rawText = [
        'CDF n° 100/2025',
        'RECICLADORA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        'Resíduo Classe Quantidade Unidade Tratamento',
        'random text',
        'Declaração',
        'City, 07/02/2025',
        'Responsável',
        'Sistema MTR do Sinir',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinirWasteHeaderBlocks,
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
        'CDF n° 100/2025',
        'RECICLADORA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        'Resíduo Classe Quantidade Unidade Tratamento',
        '200108 Resíduos biodegradáveis',
        'Declaração',
        'City, 07/02/2025',
        'Responsável',
        'Sistema MTR do Sinir',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinirWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.3 },
            text: '200108 Residuos biodegradaveis',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(1);

      const entry = result.data.wasteEntries?.parsed[0];

      expect(entry?.code).toBe('200108');
      expect(entry?.description).toBe('Residuos biodegradaveis');
      expect(entry?.classification).toBeUndefined();
      expect(entry?.quantity).toBeUndefined();
      expect(entry?.unit).toBeUndefined();
      expect(entry?.technology).toBeUndefined();
    });

    it('should handle waste code without dash in bounding-box table', () => {
      const rawText = [
        'CDF n° 100/2025',
        'RECICLADORA LTDA, CPF/CNPJ 44555666000188 certifica que recebeu',
        'Resíduo Classe Quantidade Unidade Tratamento',
        '200108 Resíduos biodegradáveis CLASSE II A 3,0912 Tonelada Compostagem',
        'Declaração',
        'City, 07/02/2025',
        'Responsável',
        'Sistema MTR do Sinir',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sinirWasteHeaderBlocks,
          {
            boundingBox: { height: 0.02, left: 0.05, top: 0.31, width: 0.3 },
            text: '200108 Residuos biodegradaveis',
          },
          {
            boundingBox: { height: 0.02, left: 0.56, top: 0.31, width: 0.08 },
            text: 'CLASSE II A',
          },
          {
            boundingBox: { height: 0.02, left: 0.678, top: 0.31, width: 0.04 },
            text: '3,0912',
          },
          {
            boundingBox: { height: 0.02, left: 0.752, top: 0.31, width: 0.06 },
            text: 'Tonelada',
          },
          {
            boundingBox: { height: 0.02, left: 0.849, top: 0.31, width: 0.09 },
            text: 'Compostagem',
          },
        ]),
      );

      expect(result.data.wasteEntries?.parsed).toHaveLength(1);

      const entry = result.data.wasteEntries?.parsed[0];

      expect(entry?.code).toBe('200108');
      expect(entry?.description).toBe('Residuos biodegradaveis');
      expect(entry?.quantity).toBe(3.0912);
    });
  });

  describe('getMatchScore', () => {
    it('should return high score for valid SINIR CDF text', () => {
      const score = parser.getMatchScore(
        stubTextExtractionResult(validSinirCdfText),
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
  });

  describe('metadata', () => {
    it('should have correct document type and layout id', () => {
      expect(parser.documentType).toBe('recyclingManifest');
      expect(parser.layoutId).toBe('cdf-sinir');
      expect(parser.textractMode).toBe('detect');
    });
  });
});
