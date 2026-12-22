import {
  clearRegistry,
  createBlankField,
  createLowConfidenceField,
  getDefaultLayouts,
  registerParser,
  selectBestParser,
} from '@carrot-fndn/shared/document-extractor';
import {
  stubTextExtractionResult,
  stubTextExtractionResultWithBlocks,
} from '@carrot-fndn/shared/text-extractor';

import { toWasteTypeEntryData } from './mtr-shared.helpers';
import { MtrSigorParser } from './mtr-sigor.parser';
import { MtrSinfatParser } from './mtr-sinfat.parser';
import { MtrSinirParser } from './mtr-sinir.parser';

const sinfatWithHaulerValues = (values: string[]) =>
  [
    'Manifesto de Transporte de Resíduos',
    'MTR nº 0124048986',
    'Data de Emissão: 15/03/2024',
    '',
    'Transportador',
    'TRANSPORTES LTDA',
    'CNPJ: 98.765.432/0001-10',
    'Nome do Motorista',
    'Placa do Veículo',
    ...values,
    '',
    'Destinatário',
    'RECICLAGEM LTDA',
    'CNPJ: 11.222.333/0001-44',
    'Tecnologia: Compostagem',
  ].join('\n');

describe('MtrSinfatParser', () => {
  const parser = new MtrSinfatParser();

  beforeEach(() => {
    clearRegistry();
  });

  const validSinfatText = `Manifesto de Transporte de Resíduos
Fundação Estadual de Proteção Ambiental
MTR nº 0124048986
Data de Emissão: 15/03/2024
Data de Transporte: 16/03/2024
Data de Recebimento: 18/03/2024

Gerador
EMPRESA GERADORA LTDA
CNPJ: 12.345.678/0001-90
Endereço: Rua Industrial, nº S/N
Município: Cidade Interior
UF: RS

Transportador
TRANSPORTES AMBIENTAIS S.A.
CNPJ: 98.765.432/0001-10
Endereço: Av. Brasil, 500
Município: Porto Alegre
Estado: RS
Placa do Veículo: ABC-1D23
Motorista: Pedro Santos

Destinatário
RECICLAGEM SUSTENTÁVEL LTDA
CNPJ: 11.222.333/0001-44
Endereço: Rod. BR-116, Km 20
Município: Curitiba
UF: PR

Identificação dos Resíduos
Item. Código IBAMA e Denominação
Estado Físico
Classe
Qtde
Unidade
Tecnologia
1. 200108 Resíduos biodegradáveis de cozinha e cantinas
Sólido
IIA
Caçamba Fechada
1.500,50000
Quilograma
Compostagem`;

  describe('parse', () => {
    it('should parse a valid SINFAT MTR document with high confidence', () => {
      const result = parser.parse(stubTextExtractionResult(validSinfatText));

      expect(result.data.documentNumber?.parsed).toBe('0124048986');
      expect(result.data.documentNumber?.confidence).toBe('high');
      expect(result.data.issueDate?.parsed).toBe('15/03/2024');
      expect(result.data.generator?.name.parsed).toBe('EMPRESA GERADORA LTDA');
      expect(result.data.generator?.taxId.parsed).toBe('12.345.678/0001-90');
      expect(result.data.generator?.address.parsed).toBe(
        'Rua Industrial, nº S/N',
      );
      expect(result.data.generator?.city.parsed).toBe('Cidade Interior');
      expect(result.data.generator?.state.parsed).toBe('RS');
      expect(result.data.hauler?.name.parsed).toBe(
        'TRANSPORTES AMBIENTAIS S.A.',
      );
      expect(result.data.hauler?.taxId.parsed).toBe('98.765.432/0001-10');
      expect(result.data.receiver?.name.parsed).toBe(
        'RECICLAGEM SUSTENTAVEL LTDA',
      );
      expect(result.data.receiver?.taxId.parsed).toBe('11.222.333/0001-44');
      expect(result.data.vehiclePlate?.parsed).toBe('ABC-1D23');
      expect(result.data.driverName?.parsed).toBe('Pedro Santos');
      expect(result.data.transportDate?.parsed).toBe('16/03/2024');
      expect(result.data.receivingDate?.parsed).toBe('18/03/2024');
      expect(result.data.documentType).toBe('transportManifest');
      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          code: '200108',
          description: 'Residuos biodegradaveis de cozinha e cantinas',
        },
      ]);
      expect(result.data.wasteTypes?.[0]?.quantity.confidence).toBe('low');
      expect(result.data.wasteTypes?.[0]?.unit.confidence).toBe('low');
      expect(result.reviewRequired).toBe(true);
    });

    it.each([
      { separator: '    ', shape: 'on the same line as the name' },
      { separator: '\n', shape: 'on a separate line' },
      {
        separator: '\n',
        shape: 'on the line after its label',
        valueSeparator: '\n  ',
      },
    ])(
      'should read the generator CPF $shape',
      ({ separator, valueSeparator = ' ' }) => {
        const text = `Manifesto de Transporte de Resíduos
Fundação Estadual de Proteção Ambiental
MTR nº 0124048986

Identificação do Gerador
Razão Social: PESSOA GERADORA - 12345${separator}CPF/CNPJ:${valueSeparator}111.111.111-11
Endereço: Rua Modelo, 100
Município: Cidade Interior
UF: RS

Identificação do Transportador
Razão Social: TRANSPORTES LTDA
CPF/CNPJ: 98.765.432/0001-10`;

        const { data } = parser.parse(stubTextExtractionResult(text));

        expect(data.generator?.taxId).toMatchObject({
          confidence: 'high',
          parsed: '111.111.111-11',
        });
        expect(data.generator?.taxId.rawMatch).toContain(
          `Razao Social: PESSOA GERADORA - 12345${separator}CPF/CNPJ:${valueSeparator}111.111.111-11`,
        );
        expect(data.generator?.name.parsed).toBe('PESSOA GERADORA');
        expect(data.generator?.address.parsed).toBe('Rua Modelo, 100');
        expect(data.lowConfidenceFields).not.toContain('generator.taxId');
        expect(data.hauler?.taxId.parsed).toBe('98.765.432/0001-10');
      },
    );

    it('should read the hauler CPF', () => {
      const text = `Manifesto de Transporte de Resíduos
Fundação Estadual de Proteção Ambiental
MTR nº 0124048986

Identificação do Gerador
Razão Social: GERADORA LTDA
CPF/CNPJ: 12.345.678/0001-90

Identificação do Transportador
Razão Social: PESSOA TRANSPORTADORA - 12345    CPF/CNPJ: 111.111.111-11
Endereço: Linha Modelo, n° S/N
Município: Cidade Interior
UF: RS`;

      const { data } = parser.parse(stubTextExtractionResult(text));

      expect(data.hauler?.taxId).toMatchObject({
        confidence: 'high',
        parsed: '111.111.111-11',
      });
      expect(data.hauler?.name.parsed).toBe('PESSOA TRANSPORTADORA');
      expect(data.hauler?.address.parsed).toBe('Linha Modelo, n° S/N');
      expect(data.lowConfidenceFields).not.toContain('hauler.taxId');
      expect(data.generator?.taxId.parsed).toBe('12.345.678/0001-90');
    });

    it.each([
      'CPF/CNPJ:',
      'CPF/CNPJ: 22.333.4A4/0001-55',
      'CNPJ: 22.333.4A4/0001-55',
    ])(
      'should not read a later CPF as the hauler tax ID when its own line is "%s"',
      (taxIdLine) => {
        const text = `Manifesto de Transporte de Resíduos
Fundação Estadual de Proteção Ambiental
MTR nº 0124048986

Identificação do Transportador
Razão Social: TRANSPORTES LTDA
${taxIdLine}
Endereço: Linha Modelo, n° 1
Município: Cidade Interior
UF: RS
Nome do Motorista: PESSOA MOTORISTA
CPF/CNPJ: 111.111.111-11`;

        const { data } = parser.parse(stubTextExtractionResult(text));

        expect(data.hauler?.taxId).toEqual(createLowConfidenceField(''));
      },
    );

    it('should leave a wrapped CPF under review when the generator name is blank', () => {
      const text = `Identificação do Gerador
Razão Social:
CPF/CNPJ:
111.111.111-11
Endereço: Rua Modelo, 100
Município: Cidade Interior
UF: RS

Identificação do Transportador
Razão Social: TRANSPORTES LTDA
CPF/CNPJ: 98.765.432/0001-10`;

      const { data } = parser.parse(stubTextExtractionResult(text));

      expect(data.generator?.name).toEqual(createLowConfidenceField(''));
      expect(data.generator?.taxId).toEqual(createLowConfidenceField(''));
    });

    it('should leave state empty when the FEPAM state cell holds address overflow', () => {
      const text = `Manifesto de Transporte de Resíduos
Fundação Estadual de Proteção Ambiental
MTR nº 0124048986

Identificação do Gerador
Razão Social: EMPRESA GERADORA LTDA - 12345
CPF/CNPJ: 12.345.678/0001-90
Endereço: Rodovia RS-100, S/N- KM 12,5, nº S/N
Município: Cidade Interior
Estado:
Celular:

Identificação do Transportador
Razão Social: TRANSPORTES AMBIENTAIS S.A. - 54321
CPF/CNPJ: 98.765.432/0001-10
Endereço: Rua das Flores, nº 100 sala B segundo piso
Município: Cidade Capital
Estado: sala B

Identificação do Destinador
Razão Social: RECICLAGEM SUSTENTÁVEL LTDA - 67890
CPF/CNPJ: 11.222.333/0001-44
Endereço: Rodovia BR-101, nº S/N Km 120+500 no Acesso Norte
Estado: Km
Município: Cidade Vizinha`;

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.generator?.city.parsed).toBe('Cidade Interior');
      expect(result.data.generator?.state.parsed).toBe('');
      expect(result.data.hauler?.city.parsed).toBe('Cidade Capital');
      expect(result.data.hauler?.state.parsed).toBe('');
      expect(result.data.receiver?.address.parsed).toBe(
        'Rodovia BR-101, nº S/N Km 120+500 no Acesso Norte',
      );
      expect(result.data.receiver?.city.parsed).toBe('Cidade Vizinha');
      expect(result.data.receiver?.state.parsed).toBe('');
    });

    it('should match 10-digit MTR numbers without colon', () => {
      const text = `Manifesto de Transporte de Resíduos
MTR nº 0124048986
Data de Emissão: 15/03/2024`;

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.documentNumber?.parsed).toBe('0124048986');
    });

    it('should set reviewRequired when required fields are missing', () => {
      const incompleteText = `Manifesto de Transporte de Resíduos
Fundação Estadual de Proteção Ambiental
Data de Emissão: 15/03/2024

Gerador
EMPRESA GERADORA LTDA`;

      const result = parser.parse(stubTextExtractionResult(incompleteText));

      expect(result.reviewRequired).toBe(true);
    });

    it('should set low confidence for entities with missing CNPJ', () => {
      const noCnpjText = `Manifesto de Transporte de Resíduos
MTR nº 0124048986
Data de Emissão: 01/01/2024

Gerador
EMPRESA SEM CNPJ

Transportador
TRANSPORTE SEM CNPJ

Destinatário
DESTINO SEM CNPJ`;

      const result = parser.parse(stubTextExtractionResult(noCnpjText));

      expect(result.data.generator?.name.confidence).toBe('low');
      expect(result.data.hauler?.name.confidence).toBe('low');
      expect(result.data.receiver?.name.confidence).toBe('low');
    });

    it('should strip trailing registration numbers from entity names', () => {
      const text = `Manifesto de Transporte de Resíduos
MTR nº 0124048986
Data de Emissão: 15/03/2024

Gerador
BODY FOOD FABRICANTES 262960
CNPJ: 88999000000133

Transportador
COMPOST VERDE LTDA. - 112752
CNPJ: 77888999000122

Destinatário
RECICLAGEM VERDE LTDA
CNPJ: 11222333000144`;

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.generator?.name.parsed).toBe('BODY FOOD FABRICANTES');
      expect(result.data.hauler?.name.parsed).toBe('COMPOST VERDE LTDA.');
    });

    it('should extract driver and plate from multi-line section layout', () => {
      const text = `Manifesto de Transporte de Resíduos
Fundação Estadual de Proteção Ambiental
MTR nº 0124048986
Data de Emissão: 15/03/2024

Transportador
TRANSPORTES AMBIENTAIS S.A.
CNPJ: 98.765.432/0001-10
Nome do Motorista
Placa do Veículo
Lucas Ferreira
HIJ3K56
nome e assinatura do responsável

Destinatário
RECICLAGEM SUSTENTÁVEL LTDA
CNPJ: 11.222.333/0001-44
Tecnologia: Compostagem`;

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.driverName?.parsed).toBe('Lucas Ferreira');
      expect(result.data.driverName?.confidence).toBe('high');
      expect(result.data.vehiclePlate?.parsed).toBe('HIJ3K56');
      expect(result.data.vehiclePlate?.confidence).toBe('high');
    });

    it('should set low confidence when driver/plate labels are outside any section', () => {
      const text = `Manifesto de Transporte de Resíduos
MTR nº 0124048986
Data de Emissão: 15/03/2024
Motorista
Placa do Veículo
Tecnologia: Compostagem`;

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.driverName?.parsed).toBe('');
      expect(result.data.driverName?.confidence).toBe('low');
      expect(result.data.vehiclePlate?.parsed).toBe('');
      expect(result.data.vehiclePlate?.confidence).toBe('low');
    });

    it('should keep low confidence when a driver value is present but not parsed as a name', () => {
      const result = parser.parse(
        stubTextExtractionResult(sinfatWithHaulerValues(['JOAO'])),
      );

      expect(result.data.driverName).toEqual(createLowConfidenceField(''));
      expect(result.data.blankFields ?? []).not.toContain('driverName');
    });

    it('should mark the driver name and the plate blank when driver/plate labels exist but no values', () => {
      const result = parser.parse(
        stubTextExtractionResult(sinfatWithHaulerValues([])),
      );

      expect(result.data.driverName).toEqual(createBlankField(''));
      expect(result.data.blankFields).toContain('driverName');
      expect(result.data.vehiclePlate).toEqual(createBlankField(''));
      expect(result.data.blankFields).toContain('vehiclePlate');
    });

    it('should extract waste types from Textract blocks using table extraction', () => {
      const headerY = 0.68;
      const dataY = 0.71;

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          {
            boundingBox: {
              height: 0.02,
              left: 0.04,
              top: headerY,
              width: 0.18,
            },
            text: 'Item. Código IBAMA e Denominação',
          },
          {
            boundingBox: { height: 0.02, left: 0.4, top: headerY, width: 0.07 },
            text: 'Estado Físico',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.49,
              top: headerY,
              width: 0.03,
            },
            text: 'Classe',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.54,
              top: headerY,
              width: 0.09,
            },
            text: 'Acondicionamento',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.65,
              top: headerY,
              width: 0.02,
            },
            text: 'Qtde',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.72,
              top: headerY,
              width: 0.04,
            },
            text: 'Unidade',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.84,
              top: headerY,
              width: 0.05,
            },
            text: 'Tecnologia',
          },
          {
            boundingBox: { height: 0.02, left: 0.04, top: dataY, width: 0.31 },
            text: '1. 020501 Materiais impróprios para consumo',
          },
          {
            boundingBox: { height: 0.02, left: 0.49, top: dataY, width: 0.03 },
            text: 'IIA',
          },
          {
            boundingBox: { height: 0.02, left: 0.65, top: dataY, width: 0.05 },
            text: '14,95000',
          },
          {
            boundingBox: { height: 0.02, left: 0.72, top: dataY, width: 0.04 },
            text: 'Tonelada',
          },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          classification: 'IIA',
          code: '020501',
          description: 'Materiais impróprios para consumo',
          quantity: 14.95,
          unit: 'Tonelada',
        },
      ]);
    });

    it('should extract multiple waste items from text fallback', () => {
      const text = `Manifesto de Transporte de Resíduos
Fundação Estadual de Proteção Ambiental
MTR nº 0124048986
Data de Emissão: 15/03/2024
Data de Transporte: 16/03/2024
Data de Recebimento: 18/03/2024

Gerador
EMPRESA GERADORA LTDA
CNPJ: 12.345.678/0001-90

Transportador
TRANSPORTES AMBIENTAIS S.A.
CNPJ: 98.765.432/0001-10

Destinatário
RECICLAGEM SUSTENTÁVEL LTDA
CNPJ: 11.222.333/0001-44

1. 020502 Lodos do Tratamento local de efluentes
2. 200108 Resíduos biodegradáveis de cozinha e cantinas`;

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          code: '020502',
          description: 'Lodos do Tratamento local de efluentes',
        },
        {
          code: '200108',
          description: 'Residuos biodegradaveis de cozinha e cantinas',
        },
      ]);
    });

    it('should handle waste row with unparseable quantity in table extraction', () => {
      const headerY = 0.68;
      const dataY = 0.71;

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          {
            boundingBox: {
              height: 0.02,
              left: 0.04,
              top: headerY,
              width: 0.18,
            },
            text: 'Item. Código IBAMA e Denominação',
          },
          {
            boundingBox: { height: 0.02, left: 0.4, top: headerY, width: 0.07 },
            text: 'Estado Físico',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.49,
              top: headerY,
              width: 0.03,
            },
            text: 'Classe',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.54,
              top: headerY,
              width: 0.09,
            },
            text: 'Acondicionamento',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.65,
              top: headerY,
              width: 0.02,
            },
            text: 'Qtde',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.72,
              top: headerY,
              width: 0.04,
            },
            text: 'Unidade',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.84,
              top: headerY,
              width: 0.05,
            },
            text: 'Tecnologia',
          },
          {
            boundingBox: { height: 0.02, left: 0.04, top: dataY, width: 0.31 },
            text: '1. 020501 Materiais impróprios para consumo',
          },
          {
            boundingBox: { height: 0.02, left: 0.49, top: dataY, width: 0.03 },
            text: 'IIA',
          },
          {
            boundingBox: { height: 0.02, left: 0.65, top: dataY, width: 0.05 },
            text: '...',
          },
          {
            boundingBox: { height: 0.02, left: 0.72, top: dataY, width: 0.04 },
            text: 'Tonelada',
          },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          classification: 'IIA',
          code: '020501',
          description: 'Materiais impróprios para consumo',
          unit: 'Tonelada',
        },
      ]);
    });

    it('should parse document without issue date', () => {
      const text = `Manifesto de Transporte de Resíduos
Fundação Estadual de Proteção Ambiental
MTR nº 0124048986
Data de Transporte: 16/03/2024

Gerador
EMPRESA GERADORA LTDA
CNPJ: 12.345.678/0001-90

Transportador
TRANSPORTES AMBIENTAIS S.A.
CNPJ: 98.765.432/0001-10

Destinatário
RECICLAGEM SUSTENTÁVEL LTDA
CNPJ: 11.222.333/0001-44
Tecnologia: Compostagem`;

      const result = parser.parse(stubTextExtractionResult(text));

      expect(result.data.issueDate).toBeUndefined();
      expect(result.data.transportDate?.parsed).toBe('16/03/2024');
    });

    it('should skip rows without description in table extraction', () => {
      const headerY = 0.68;
      const dataY = 0.71;

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          {
            boundingBox: {
              height: 0.02,
              left: 0.04,
              top: headerY,
              width: 0.18,
            },
            text: 'Item. Código IBAMA e Denominação',
          },
          {
            boundingBox: { height: 0.02, left: 0.4, top: headerY, width: 0.07 },
            text: 'Estado Físico',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.49,
              top: headerY,
              width: 0.03,
            },
            text: 'Classe',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.54,
              top: headerY,
              width: 0.09,
            },
            text: 'Acondicionamento',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.65,
              top: headerY,
              width: 0.02,
            },
            text: 'Qtde',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.72,
              top: headerY,
              width: 0.04,
            },
            text: 'Unidade',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.84,
              top: headerY,
              width: 0.05,
            },
            text: 'Tecnologia',
          },
          {
            boundingBox: { height: 0.02, left: 0.49, top: dataY, width: 0.03 },
            text: 'IIA',
          },
        ]),
      );

      expect(result.data.wasteTypes).toBeUndefined();
    });

    it('should filter out footer lines that are not waste entries in table extraction', () => {
      const headerY = 0.68;
      const dataY = 0.71;
      const footerY = 0.73;

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          {
            boundingBox: {
              height: 0.02,
              left: 0.04,
              top: headerY,
              width: 0.18,
            },
            text: 'Item. Código IBAMA e Denominação',
          },
          {
            boundingBox: { height: 0.02, left: 0.4, top: headerY, width: 0.07 },
            text: 'Estado Físico',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.49,
              top: headerY,
              width: 0.03,
            },
            text: 'Classe',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.54,
              top: headerY,
              width: 0.09,
            },
            text: 'Acondicionamento',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.65,
              top: headerY,
              width: 0.02,
            },
            text: 'Qtde',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.72,
              top: headerY,
              width: 0.04,
            },
            text: 'Unidade',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.84,
              top: headerY,
              width: 0.05,
            },
            text: 'Tecnologia',
          },
          {
            boundingBox: { height: 0.02, left: 0.04, top: dataY, width: 0.31 },
            text: '1. 020299 Outros resíduos',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.04,
              top: footerY,
              width: 0.21,
            },
            text: 'Descrição int. do Gerador: Efluente Industrial',
          },
          {
            boundingBox: { height: 0.02, left: 0.04, top: 0.76, width: 0.35 },
            text: 'Observação do Recebimento dos Residuos',
          },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        { code: '020299', description: 'Outros resíduos' },
      ]);
    });

    it('should capture waste row when item marker is emitted as a separate block within the description column', () => {
      const headerY = 0.7;
      const dataY = 0.72;

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          {
            boundingBox: {
              height: 0.02,
              left: 0.04,
              top: headerY,
              width: 0.18,
            },
            text: 'Item. Código IBAMA e Denominação',
          },
          {
            boundingBox: { height: 0.02, left: 0.4, top: headerY, width: 0.07 },
            text: 'Estado Físico',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.49,
              top: headerY,
              width: 0.03,
            },
            text: 'Classe',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.54,
              top: headerY,
              width: 0.09,
            },
            text: 'Acondicionamento',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.65,
              top: headerY,
              width: 0.02,
            },
            text: 'Qtde',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.72,
              top: headerY,
              width: 0.04,
            },
            text: 'Unidade',
          },
          {
            boundingBox: {
              height: 0.02,
              left: 0.84,
              top: headerY,
              width: 0.05,
            },
            text: 'Tecnologia',
          },
          // CONAMA-code+description block emitted first (slightly lower top).
          {
            boundingBox: {
              height: 0.02,
              left: 0.057,
              top: dataY - 0.001,
              width: 0.22,
            },
            text: '999900 Fictional waste description',
          },
          // Item-marker block emitted later in y order but within the same cluster
          // and inside the description column's x range.
          {
            boundingBox: {
              height: 0.02,
              left: 0.04,
              top: dataY + 0.0005,
              width: 0.01,
            },
            text: '1.',
          },
          {
            boundingBox: { height: 0.02, left: 0.4, top: dataY, width: 0.07 },
            text: 'Semi-solido',
          },
          {
            boundingBox: { height: 0.02, left: 0.49, top: dataY, width: 0.03 },
            text: 'IIA',
          },
          {
            boundingBox: { height: 0.02, left: 0.65, top: dataY, width: 0.05 },
            text: '8.400,00000',
          },
          {
            boundingBox: { height: 0.02, left: 0.72, top: dataY, width: 0.04 },
            text: 'Quilograma',
          },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          classification: 'IIA',
          code: '999900',
          description: 'Fictional waste description',
          quantity: 8400,
          unit: 'Quilograma',
        },
      ]);
    });
  });

  describe('table layout defects', () => {
    type BlockInput = Parameters<
      typeof stubTextExtractionResultWithBlocks
    >[1][number];

    const cell = (
      text: string,
      left: number,
      top: number,
      width = 0.05,
      blockType = 'LINE',
    ): BlockInput => ({
      blockType,
      boundingBox: { height: 0.008, left, top, width },
      text,
    });

    const headerCells = (top: number): BlockInput[] => [
      cell('Item. Código IBAMA e Denominação', 0.04, top, 0.18),
      cell('Estado Físico', 0.4, top, 0.07),
      cell('Classe', 0.49, top, 0.03),
      cell('Acondicionamento', 0.54, top, 0.09),
      cell('Qtde', 0.65, top, 0.02),
      cell('Unidade', 0.72, top, 0.04),
      cell('Tecnologia', 0.84, top, 0.05),
    ];

    const wasteRowCells = (top: number): BlockInput[] => [
      cell('1. 999999 Waste X', 0.04, top, 0.2),
      cell('IIA', 0.49, top, 0.02),
      cell('1.234,00000', 0.63, top),
      cell('Quilograma', 0.72, top),
    ];

    const expectedWasteX = {
      classification: 'IIA',
      code: '999999',
      description: 'Waste X',
      quantity: 1234,
      unit: 'Quilograma',
    };

    it('should split a waste row that Textract returned as one line into its word cells', () => {
      const rowTop = 0.71;
      const word = (text: string, left: number, right: number) =>
        cell(text, left, rowTop, right - left, 'WORD');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          ...headerCells(0.68),
          cell(
            '1. 999999 Waste X Solido IIA Bag 1.234,00000 Quilograma',
            0.04,
            rowTop,
            0.73,
          ),
          word('1.', 0.04, 0.05),
          word('999999', 0.053, 0.1),
          word('Waste', 0.103, 0.22),
          word('X', 0.223, 0.23),
          word('Solido', 0.4, 0.43),
          word('IIA', 0.49, 0.505),
          word('Bag', 0.54, 0.56),
          word('1.234,00000', 0.63, 0.68),
          word('Quilograma', 0.72, 0.77),
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        expectedWasteX,
      ]);
    });

    it('should keep page-1 lines out of a waste table that starts on page 2', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          cell('Identificação do Destinador', 0.04, 0.6, 0.3),
          cell('Endereço: Rua Ficticia, 100', 0.04, 0.712, 0.3),
          cell('Telefone: (00) 0000-0000', 0.49, 0.712, 0.2),
          cell('Data do recebimento: 18/03/2024', 0.65, 0.712, 0.2),
          cell('Rodapé da página 1', 0.04, 0.95, 0.3),
          cell('Identificação dos Resíduos', 0.04, 0.05, 0.3),
          ...headerCells(0.68),
          ...wasteRowCells(0.71),
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        expectedWasteX,
      ]);
    });

    it('should split a one-line waste row on page 2 and stop at the page-2 receipt remarks', () => {
      const rowTop = 0.71;
      const word = (text: string, left: number, right: number) =>
        cell(text, left, rowTop, right - left, 'WORD');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          cell('Endereço: Rua Ficticia, 100', 0.04, 0.712, 0.3),
          cell('Rodapé da página 1', 0.04, 0.95, 0.3),
          cell('Identificação dos Resíduos', 0.04, 0.05, 0.3),
          ...headerCells(0.68),
          cell(
            '1. 999999 Waste X IIA 1.234,00000 Quilograma',
            0.04,
            rowTop,
            0.73,
          ),
          cell('Observação do Recebimento: 888888 alterado', 0.04, 0.76, 0.35),
          word('1.', 0.04, 0.05),
          word('999999', 0.053, 0.1),
          word('Waste', 0.103, 0.22),
          word('X', 0.223, 0.23),
          word('IIA', 0.49, 0.505),
          word('1.234,00000', 0.63, 0.68),
          word('Quilograma', 0.72, 0.77),
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        expectedWasteX,
      ]);
    });

    it('keeps internal identification lines separate from waste', () => {
      const blocks = [
        ...headerCells(0.68),
        ...wasteRowCells(0.71),
        cell('Identificação interna do Gerador: 998822', 0.04, 0.76, 0.26),
        cell('Identificação interna do Destinador:', 0.04, 0.78, 0.24),
        cell('Não Informado', 0.04, 0.8, 0.12),
      ];
      const { data } = parser.parse(
        stubTextExtractionResultWithBlocks(
          blocks.map(({ text }) => text).join('\n'),
          blocks,
        ),
      );

      expect(data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        expectedWasteX,
      ]);
    });

    it.each([
      '991234 ID Interno do Destinador:',
      '987654 Identificação Interna do Destinador:',
    ])('excludes the internal generator identifier in %s', (footer) => {
      const { data } = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          ...headerCells(0.68),
          ...wasteRowCells(0.71),
          cell('Observação do Recebimento', 0.04, 0.8, 0.25),
          cell(footer, 0.04, 0.76, 0.25),
        ]),
      );

      expect(data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        expectedWasteX,
      ]);
    });

    it('keeps a second unnumbered waste code before internal identifiers', () => {
      const { data } = parser.parse(
        stubTextExtractionResultWithBlocks(validSinfatText, [
          ...headerCells(0.68),
          ...wasteRowCells(0.71),
          cell('998877 ID Interno do Destinador:', 0.04, 0.725, 0.25),
          cell('998877 Waste Y', 0.04, 0.74, 0.18),
          cell('3,5', 0.65, 0.74),
          cell('Tonelada', 0.72, 0.74),
          cell('ID Interno do Gerador:', 0.04, 0.77, 0.18),
          cell('998877', 0.04, 0.79),
          cell('ID Interno do Destinador:', 0.14, 0.79, 0.2),
        ]),
      );

      expect(data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        expectedWasteX,
        {
          code: '998877',
          description: 'Waste Y',
          quantity: 3.5,
          unit: 'Tonelada',
        },
      ]);
    });

    it('should stop the waste table at the receipt remarks', () => {
      const extraction = stubTextExtractionResultWithBlocks(validSinfatText, [
        cell('Observação do Recebimento dos Resíduos', 0.04, 0.6, 0.35),
        ...headerCells(0.68),
        ...wasteRowCells(0.71),
        cell('Observação do Recebimento: 888888 alterado', 0.04, 0.76, 0.35),
        cell('Resíduo alterado, correto é 888888', 0.2, 0.78, 0.2),
        cell('777777', 0.1, 0.784, 0.04),
      ]);

      extraction.blocks.unshift({
        blockType: 'LINE',
        boundingBox: { height: 0.008, left: 0.04, top: 0.74, width: 0.1 },
        id: 'line-without-text',
      });

      const result = parser.parse(extraction);

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        expectedWasteX,
      ]);
    });

    it.each(['1234.00000', '1.234.00000'])(
      'should read the five-decimal quantity "%s" whose decimal comma OCR read as a dot',
      (quantity) => {
        const result = parser.parse(
          stubTextExtractionResultWithBlocks(validSinfatText, [
            ...headerCells(0.68),
            ...wasteRowCells(0.71).map((block) =>
              block.text === '1.234,00000'
                ? { ...block, text: quantity }
                : block,
            ),
          ]),
        );

        expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
          expectedWasteX,
        ]);
      },
    );

    it.each(['1234.5', '1234.500', '1234.000000'])(
      'should leave the quantity "%s" unread when the dot is not before five decimals',
      (quantity) => {
        const result = parser.parse(
          stubTextExtractionResultWithBlocks(validSinfatText, [
            ...headerCells(0.68),
            ...wasteRowCells(0.71).map((block) =>
              block.text === '1.234,00000'
                ? { ...block, text: quantity }
                : block,
            ),
          ]),
        );

        expect(result.data.wasteTypes?.[0]?.quantity.parsed).toBeUndefined();
      },
    );
  });

  describe('IMA/SC manifest', () => {
    type ImaLine = [text: string, left: number, top: number, width: number];

    // Text order and geometry follow the printed form; every value is fictitious.
    const imaLines: ImaLine[] = [
      [
        'IMA - Instituto de Meio Ambiente do Estado de Santa Catarina',
        0.192,
        0.066,
        0.6,
      ],
      ['Página 1 de 1', 0.82, 0.096, 0.1],
      ['MANIFESTO DE TRANSPORTE DE RESÍDUOS E REJEITOS', 0.113, 0.13, 0.5],
      ['MTR nº 9900000001', 0.787, 0.13, 0.17],
      ['Identificação do Gerador', 0.037, 0.22, 0.22],
      ['Razão Social: GERADORA FICTICIA LTDA - 1234', 0.037, 0.245, 0.35],
      ['CPF/CNPJ: 12.345.678/0001-90', 0.714, 0.245, 0.22],
      ['data da emissão: 10/03/2024', 0.718, 0.264, 0.2],
      ['Endereço: Rua Exemplo, nº.100', 0.037, 0.269, 0.25],
      ['Telefone: (00) 0000-0000', 0.492, 0.269, 0.16],
      ['Município: Cidade Origem', 0.037, 0.288, 0.15],
      ['Estado: SC', 0.378, 0.288, 0.07],
      ['Fax/Tel:', 0.499, 0.288, 0.05],
      ['Identificação do Transportador', 0.037, 0.333, 0.27],
      ['Razão Social: TRANSPORTES FICTICIOS LTDA - 5678', 0.037, 0.358, 0.38],
      ['CPF/CNPJ: 98.765.432/0001-10', 0.714, 0.358, 0.22],
      ['data do transporte: 11/03/2024', 0.718, 0.377, 0.2],
      ['Endereço: Avenida Modelo, nº.200', 0.037, 0.382, 0.26],
      ['Telefone: (00) 0000-0000', 0.492, 0.382, 0.16],
      ['Município: Cidade Rota', 0.037, 0.401, 0.15],
      ['Estado: SC', 0.378, 0.401, 0.07],
      ['Fax/Tel:', 0.499, 0.401, 0.05],
      ['Nome do Motorista', 0.037, 0.413, 0.1],
      ['Placa do Veículo', 0.479, 0.413, 0.09],
      ['nome e assinatura do responsável', 0.733, 0.425, 0.18],
      ['FULANO', 0.037, 0.43, 0.06],
      ['ABC1D23', 0.479, 0.43, 0.06],
      ['Identificação do Destinador', 0.037, 0.446, 0.25],
      ['Razão Social: COMPOSTAGEM FICTICIA LTDA - 9012', 0.037, 0.471, 0.38],
      ['CPF/CNPJ: 11.222.333/0001-44', 0.714, 0.471, 0.22],
      ['data do recebimento: 12/03/2024', 0.718, 0.489, 0.2],
      ['Endereço: Estrada Teste, nº.300', 0.037, 0.496, 0.25],
      ['Telefone : (00) 0000-0000', 0.496, 0.496, 0.16],
      ['Município: Cidade Destino', 0.037, 0.522, 0.15],
      ['Estado: SC', 0.378, 0.522, 0.07],
      ['Fax/Tel :', 0.503, 0.522, 0.05],
      ['Observações do Gerador', 0.037, 0.58, 0.2],
      ['Identificação dos Resíduos', 0.037, 0.628, 0.22],
      ['Item. Código IBAMA e Denominação', 0.037, 0.6523, 0.177],
      ['Acondicionamento', 0.5353, 0.6523, 0.091],
      ['Estado Físico', 0.4025, 0.6565, 0.066],
      ['Classe', 0.4888, 0.6565, 0.033],
      ['Qtde', 0.6532, 0.6565, 0.023],
      ['Unidade', 0.7163, 0.6565, 0.04],
      ['Tecnologia', 0.8414, 0.6565, 0.053],
      [
        '1. 020202 - Resíduos de exemplo com nome (parte um,',
        0.037,
        0.6767,
        0.33,
      ],
      ['E08 - Caçamba', 0.5456, 0.6767, 0.07],
      ['Sólido', 0.4213, 0.6808, 0.028],
      ['IIA', 0.4989, 0.6808, 0.012],
      ['1,23000', 0.6465, 0.6808, 0.036],
      ['Tonelada', 0.7151, 0.6808, 0.042],
      ['Compostagem', 0.8336, 0.6808, 0.066],
      ['parte dois, etc.)', 0.037, 0.685, 0.115],
      ['Aberta', 0.5658, 0.685, 0.03],
      ['ONU', 0.037, 0.6951, 0.022],
      ['Observação do Recebimento dos Residuos', 0.037, 0.7165, 0.35],
      ['Observações Gerais do Destinador', 0.037, 0.7485, 0.17],
    ];

    const extraction = stubTextExtractionResultWithBlocks(
      imaLines.map(([text]) => text).join('\n'),
      imaLines.map(([text, left, top, width]) => ({
        boundingBox: { height: 0.0066, left, top, width },
        text,
      })),
    );

    it('should select the SINFAT layout over SIGOR and SINIR', () => {
      registerParser('transportManifest', 'mtr-sinir', MtrSinirParser);
      registerParser('transportManifest', 'mtr-sigor', MtrSigorParser);
      registerParser('transportManifest', 'mtr-sinfat', MtrSinfatParser);

      const match = selectBestParser(
        extraction,
        'transportManifest',
        getDefaultLayouts('transportManifest'),
      );

      expect(match?.parser.layoutId).toBe('mtr-sinfat');
    });

    it('should read a waste row whose description and packaging wrap', () => {
      const { data, reviewRequired } = parser.parse(extraction);

      expect(data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          classification: 'IIA',
          code: '020202',
          description:
            'Resíduos de exemplo com nome (parte um, parte dois, etc.)',
          quantity: 1.23,
          unit: 'Tonelada',
        },
      ]);
      expect(reviewRequired).toBe(false);
    });

    it('should read the header fields', () => {
      const { data } = parser.parse(extraction);

      expect(data.documentNumber?.parsed).toBe('9900000001');
      expect(data.issueDate?.parsed).toBe('10/03/2024');
      expect(data.transportDate?.parsed).toBe('11/03/2024');
      expect(data.receivingDate?.parsed).toBe('12/03/2024');
      expect(data.generator?.name.parsed).toBe('GERADORA FICTICIA LTDA');
      expect(data.generator?.taxId.parsed).toBe('12.345.678/0001-90');
      expect(data.hauler?.name.parsed).toBe('TRANSPORTES FICTICIOS LTDA');
      expect(data.hauler?.taxId.parsed).toBe('98.765.432/0001-10');
      expect(data.receiver?.name.parsed).toBe('COMPOSTAGEM FICTICIA LTDA');
      expect(data.receiver?.taxId.parsed).toBe('11.222.333/0001-44');
      expect(data.receiver?.address.parsed).toBe('Estrada Teste, nº.300');
      expect(data.receiver?.city.parsed).toBe('Cidade Destino');
      expect(data.receiver?.state.parsed).toBe('SC');
      expect(data.driverName?.parsed).toBe('FULANO');
      expect(data.vehiclePlate?.parsed).toBe('ABC1D23');
    });
  });

  describe('getMatchScore', () => {
    it('should return high score for valid SINFAT MTR text', () => {
      const score = parser.getMatchScore(
        stubTextExtractionResult(validSinfatText),
      );

      expect(score).toBeGreaterThan(0.5);
    });

    it('should return low score for non-MTR text', () => {
      const irrelevantText = 'This is a random document with no MTR patterns';
      const score = parser.getMatchScore(
        stubTextExtractionResult(irrelevantText),
      );

      expect(score).toBeLessThan(0.3);
    });
  });

  describe('metadata', () => {
    it('should have correct document type and layout id', () => {
      expect(parser.documentType).toBe('transportManifest');
      expect(parser.layoutId).toBe('mtr-sinfat');
      expect(parser.textractMode).toBe('detect');
    });
  });
});
