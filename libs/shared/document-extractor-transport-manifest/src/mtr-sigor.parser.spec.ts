import {
  clearRegistry,
  createBlankField,
  DocumentExtractor,
  registerParser,
} from '@carrot-fndn/shared/document-extractor';
import {
  stubTextExtractionResult,
  stubTextExtractionResultWithBlocks,
} from '@carrot-fndn/shared/text-extractor';

import type { MtrExtractedData } from './transport-manifest.types';

import { toWasteTypeEntryData } from './mtr-shared.helpers';
import { MtrSigorParser } from './mtr-sigor.parser';
import { MtrSinfatParser } from './mtr-sinfat.parser';
import { MtrSinirParser } from './mtr-sinir.parser';

const stubBoundingBox = (left: number, top: number) => ({
  height: 0.015,
  left,
  top,
  width: 0.1,
});

const sigorHeaderBlocks = [
  { boundingBox: stubBoundingBox(0.048, 0.35), text: 'Item' },
  {
    boundingBox: stubBoundingBox(0.098, 0.35),
    text: 'Código IBAMA e Denominação',
  },
  { boundingBox: stubBoundingBox(0.474, 0.35), text: 'Estado Físico' },
  { boundingBox: stubBoundingBox(0.567, 0.35), text: 'Classe' },
  { boundingBox: stubBoundingBox(0.624, 0.35), text: 'Acondicionamento' },
  { boundingBox: stubBoundingBox(0.767, 0.35), text: 'Qtde' },
  { boundingBox: stubBoundingBox(0.823, 0.35), text: 'Unidade' },
  { boundingBox: stubBoundingBox(0.886, 0.35), text: 'Tratamento' },
];

const wasteRow = (top: number, item?: string) => [
  ...(item === undefined
    ? []
    : [{ boundingBox: stubBoundingBox(0.048, top), text: item }]),
  {
    boundingBox: stubBoundingBox(0.098, top),
    text: '190805 - Lodos de tratamento',
  },
  { boundingBox: stubBoundingBox(0.767, top), text: '2,5000' },
  { boundingBox: stubBoundingBox(0.823, top), text: 'TON' },
];
const expectedWaste = {
  code: '190805',
  description: 'Lodos de tratamento',
  quantity: 2.5,
  unit: 'TON',
};
const headersWithout = (...texts: string[]) =>
  sigorHeaderBlocks.filter((block) => !texts.includes(block.text));

describe('MtrSigorParser', () => {
  const parser = new MtrSigorParser();

  beforeEach(() => {
    clearRegistry();
  });

  const validCetesbText = [
    'Manifesto de Transporte de Resíduos MTR',
    'MTR n° 240001460711',
    'CETESB',
    '',
    'Identificação do Gerador',
    'Razão Social: Exemplo Indústrias de Alimentos Ltda 2845',
    'CPF/CNPJ: 11.222.333/0004-55',
    'Endereço: Rua Modelo, 1855',
    'Município: Cidade Nova',
    'UF: SP',
    'Data da emissão: 08/07/2024',
    'Data do transporte: 09/07/2024',
    'Data do recebimento: 10/07/2024',
    '',
    'Identificação do Transportador',
    'Razão Social: RECICLADOS MODELO LTDA 5193',
    'CPF/CNPJ: 22.333.444/0001-66',
    'Endereço: Av. Principal, 1000',
    'Município: São Paulo',
    'Estado: SP',
    'Nome do Motorista',
    'Placa do Veículo',
    'CARLOS OLIVEIRA DOS SANTOS',
    'FKE1A23',
    '',
    'Identificação do Destinador',
    'Razão Social: DESTINO AMBIENTAL LTDA. - 596',
    'CPF/CNPJ: 33.444.555/0003-77',
    'Endereço: Rod. XX-101, Km 5',
    'Município: Cidade Sul',
    'UF: SP',
    '',
    'Identificação dos Resíduos',
    'IBAMA',
    '190812-Lodos de tratamento biológico de águas residuárias',
    'CLASSE',
    'IIA',
    '13,4700 TON',
  ].join('\n');

  describe('parse', () => {
    it('should parse a valid CETESB MTR document with high confidence', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validCetesbText, [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: '190812-Lodos de tratamento biológico de águas residuárias',
          },
          { boundingBox: stubBoundingBox(0.474, 0.4), text: 'SEMISSÓLIDO' },
          { boundingBox: stubBoundingBox(0.567, 0.4), text: 'CLASSE IIA' },
          { boundingBox: stubBoundingBox(0.624, 0.4), text: 'CAÇAMBA ABERTA' },
          { boundingBox: stubBoundingBox(0.767, 0.4), text: '13,4700' },
          { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
          { boundingBox: stubBoundingBox(0.886, 0.4), text: 'Compostagem' },
        ]),
      );

      expect(result.data.documentNumber?.parsed).toBe('240001460711');
      expect(result.data.documentNumber?.confidence).toBe('high');
      expect(result.data.issueDate?.parsed).toBe('08/07/2024');
      expect(result.data.issueDate?.confidence).toBe('high');
      expect(result.data.generator?.name.parsed).toBe(
        'Exemplo Industrias de Alimentos Ltda',
      );
      expect(result.data.generator?.taxId.parsed).toBe('11.222.333/0004-55');
      expect(result.data.generator?.address.parsed).toBe('Rua Modelo, 1855');
      expect(result.data.generator?.city.parsed).toBe('Cidade Nova');
      expect(result.data.generator?.state.parsed).toBe('SP');
      expect(result.data.generator?.name.confidence).toBe('high');
      expect(result.data.hauler?.name.parsed).toBe('RECICLADOS MODELO LTDA');
      expect(result.data.hauler?.taxId.parsed).toBe('22.333.444/0001-66');
      expect(result.data.hauler?.address.parsed).toBe('Av. Principal, 1000');
      expect(result.data.hauler?.city.parsed).toBe('Sao Paulo');
      expect(result.data.hauler?.state.parsed).toBe('SP');
      expect(result.data.receiver?.name.parsed).toBe('DESTINO AMBIENTAL LTDA.');
      expect(result.data.receiver?.taxId.parsed).toBe('33.444.555/0003-77');
      expect(result.data.receiver?.address.parsed).toBe('Rod. XX-101, Km 5');
      expect(result.data.receiver?.city.parsed).toBe('Cidade Sul');
      expect(result.data.receiver?.state.parsed).toBe('SP');
      expect(result.data.driverName?.parsed).toBe('CARLOS OLIVEIRA DOS SANTOS');
      expect(result.data.vehiclePlate?.parsed).toBe('FKE1A23');
      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          classification: 'CLASSE IIA',
          code: '190812',
          description: 'Lodos de tratamento biológico de águas residuárias',
          quantity: 13.47,
          unit: 'TON',
        },
      ]);
      expect(result.data.transportDate?.parsed).toBe('09/07/2024');
      expect(result.data.receivingDate?.parsed).toBe('10/07/2024');
      expect(result.data.documentType).toBe('transportManifest');
      expect(result.reviewRequired).toBe(false);
    });

    it('should scope repeated address lines to each participant section', () => {
      const text = validCetesbText
        .replace('Endereço: Av. Principal, 1000', 'Endereço: Rua Modelo, 1855')
        .replace('Endereço: Rod. XX-101, Km 5', 'Endereço: Rua Modelo, 1855');
      const blocks = text.split('\n').map((line, index) => ({
        boundingBox: stubBoundingBox(0.04, index * 0.02),
        text: line,
      }));
      const result = parser.parse(
        stubTextExtractionResultWithBlocks(text, blocks),
      );

      expect(result.data.generator?.address.parsed).toBe('Rua Modelo, 1855');
      expect(result.data.hauler?.address.parsed).toBe('Rua Modelo, 1855');
      expect(result.data.receiver?.address.parsed).toBe('Rua Modelo, 1855');
    });

    it('should retain only wrapped text in the address column', () => {
      const text = validCetesbText.replace(
        'Endereço: Rua Modelo, 1855',
        'Endereço: Rua Modelo, 1855 BAIRRO\nData da emissao: 01/01/2025\nMODELO\nCARIMBO',
      );
      const input = stubTextExtractionResultWithBlocks(text, [
        { text: 'Identificação do Gerador' },
        {
          boundingBox: stubBoundingBox(0.04, 0.2),
          text: 'Endereço: Rua Modelo, 1855 BAIRRO',
        },
        { boundingBox: stubBoundingBox(0.04, 0.22), text: 'MODELO' },
        { boundingBox: stubBoundingBox(0.7, 0.22), text: 'CARIMBO' },
        {
          boundingBox: stubBoundingBox(0.04, 0.24),
          text: 'Município: Cidade Nova',
        },
        {
          boundingBox: stubBoundingBox(0.04, 0.26),
          text: 'NOME ABAIXO DO MUNICIPIO',
        },
        { text: 'Sem geometria' },
      ]);

      input.blocks.splice(1, 0, {
        blockType: 'LINE',
        id: 'empty-address-line',
      });
      input.blocks.unshift({ blockType: 'LINE', id: 'empty-section-line' });
      input.blocks.push({ blockType: 'WORD', id: 'address-word' });
      const result = parser.parse(input);

      expect(result.data.generator?.address.parsed).toBe(
        'Rua Modelo, 1855 BAIRRO MODELO',
      );
    });

    it('should keep the first address line when the municipality has no geometry', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks(validCetesbText, [
          { text: 'Identificação do Gerador' },
          {
            boundingBox: stubBoundingBox(0.04, 0.2),
            text: 'Endereço: Rua Modelo, 1855',
          },
          { text: 'Município: Cidade Nova' },
        ]),
      );

      expect(result.data.generator?.address.parsed).toBe('Rua Modelo, 1855');
    });

    it('should parse entities without address fields', () => {
      const noAddressText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Gerador',
        'Razão Social: Test Company',
        'CPF/CNPJ: 12.345.678/0001-90',
        '',
        'Identificação do Transportador',
        'Razão Social: Transport Co',
        'CPF/CNPJ: 98.765.432/0001-10',
        '',
        'Identificação do Destinador',
        'Razão Social: Receiver Co',
        'CPF/CNPJ: 11.222.333/0001-44',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noAddressText));

      expect(result.data.generator?.name.parsed).toBe('Test Company');
      expect(result.data.generator?.address.parsed).toBe('');
      expect(result.data.generator?.address.confidence).toBe('low');
      expect(result.data.generator?.city.parsed).toBe('');
      expect(result.data.generator?.city.confidence).toBe('low');
      expect(result.data.generator?.state.parsed).toBe('');
      expect(result.data.generator?.state.confidence).toBe('low');
      expect(result.data.hauler?.address.parsed).toBe('');
      expect(result.data.hauler?.address.confidence).toBe('low');
      expect(result.data.receiver?.address.parsed).toBe('');
      expect(result.data.receiver?.address.confidence).toBe('low');
    });

    it('should set reviewRequired when required fields are missing', () => {
      const incompleteText = [
        'Manifesto de Transporte de Resíduos MTR',
        'CETESB',
        'Identificação do Gerador',
        'Razão Social: Some Company',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(incompleteText));

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons.length).toBeGreaterThan(0);
    });

    it('should set low confidence for entities with missing CPF/CNPJ', () => {
      const noCnpjText = [
        'MTR n° 999888777',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Gerador',
        'Razão Social: EMPRESA SEM CNPJ',
        '',
        'Identificação do Transportador',
        'Razão Social: TRANSPORTE SEM CNPJ',
        '',
        'Identificação do Destinador',
        'Razão Social: DESTINO SEM CNPJ',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noCnpjText));

      expect(result.data.generator?.name.confidence).toBe('low');
      expect(result.data.hauler?.name.confidence).toBe('low');
      expect(result.data.receiver?.name.confidence).toBe('low');
      expect(result.data.extractionConfidence).toBe('low');
      expect(result.reviewRequired).toBe(true);
    });

    it('should strip trailing registration numbers from Razão Social', () => {
      const textWithRegistrationNumbers = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Gerador',
        'Razão Social: Empresa Alpha Ltda 2845',
        'CPF/CNPJ: 12.345.678/0001-90',
        '',
        'Identificação do Transportador',
        'Razão Social: Beta Transportes SA 5193',
        'CPF/CNPJ: 98.765.432/0001-10',
        '',
        'Identificação do Destinador',
        'Razão Social: Gama Reciclagem LTDA. - 596',
        'CPF/CNPJ: 11.222.333/0001-44',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResult(textWithRegistrationNumbers),
      );

      expect(result.data.generator?.name.parsed).toBe('Empresa Alpha Ltda');
      expect(result.data.hauler?.name.parsed).toBe('Beta Transportes SA');
      expect(result.data.receiver?.name.parsed).toBe('Gama Reciclagem LTDA.');
    });

    it('should extract driver name and vehicle plate from grouped label-value pattern', () => {
      const labelValueText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Gerador',
        'Razão Social: Test Company',
        'CPF/CNPJ: 12.345.678/0001-90',
        '',
        'Identificação do Transportador',
        'Razão Social: Transport Co',
        'CPF/CNPJ: 98.765.432/0001-10',
        'Nome do Motorista',
        'Placa do Veículo',
        'PEDRO ALMEIDA',
        'FKE2B34',
        '',
        'Identificação do Destinador',
        'Razão Social: Receiver Co',
        'CPF/CNPJ: 11.222.333/0001-44',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(labelValueText));

      expect(result.data.driverName?.parsed).toBe('PEDRO ALMEIDA');
      expect(result.data.vehiclePlate?.parsed).toBe('FKE2B34');
    });

    it('should mark the driver name blank when labels have no following values', () => {
      const noValueText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Transportador',
        'Razão Social: Transport Co',
        'CPF/CNPJ: 98.765.432/0001-10',
        'Nome do Motorista',
        'Placa do Veículo',
        '',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noValueText));

      expect(result.data.driverName).toEqual(createBlankField(''));
      expect(result.data.blankFields).toContain('driverName');
      expect(result.data.vehiclePlate).toEqual(createBlankField(''));
      expect(result.data.blankFields).toContain('vehiclePlate');
    });

    it('should extract OCR-mangled plate when driver name is identified', () => {
      const ocrMangledPlateText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Transportador',
        'Razão Social: Transport Co',
        'CPF/CNPJ: 98.765.432/0001-10',
        'Nome do Motorista',
        'Placa do Veículo',
        'PEDRO ALMEIDA',
        'NKW 1/62',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResult(ocrMangledPlateText),
      );

      expect(result.data.driverName?.parsed).toBe('PEDRO ALMEIDA');
      expect(result.data.vehiclePlate?.parsed).toBe('NKW 1/62');
      expect(result.data.vehiclePlate?.confidence).toBe('high');
    });

    it('should extract driver name when only driver label is present', () => {
      const onlyDriverText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Transportador',
        'Razão Social: Transport Co',
        'CPF/CNPJ: 98.765.432/0001-10',
        'Nome do Motorista',
        'ANA FERREIRA',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(onlyDriverText));

      expect(result.data.driverName?.parsed).toBe('ANA FERREIRA');
    });

    it('should extract vehicle plate when only plate label is present', () => {
      const onlyPlateText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Transportador',
        'Razão Social: Transport Co',
        'CPF/CNPJ: 98.765.432/0001-10',
        'Placa do Veículo',
        'FKE2B34',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(onlyPlateText));

      expect(result.data.vehiclePlate?.parsed).toBe('FKE2B34');
      expect(result.data.driverName).toBeUndefined();
    });

    it('should set low confidence for entity with CPF/CNPJ but no Razão Social', () => {
      const noCnpjNoRazaoText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Gerador',
        'CPF/CNPJ: 12.345.678/0001-90',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noCnpjNoRazaoText));

      expect(result.data.generator?.name.confidence).toBe('low');
    });

    it('should handle entity with Razão Social but no valid name after stripping', () => {
      const shortNameText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Gerador',
        'Razão Social: AB 123',
        'CPF/CNPJ: 12.345.678/0001-90',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(shortNameText));

      expect(result.data.generator?.name.confidence).toBe('low');
    });

    it('should mark date fields as low confidence when label is present but value is empty', () => {
      const emptyDatesText = [
        'MTR n° 123456',
        'Data da emissão:',
        'Data do transporte:',
        'Data do recebimento:',
        'CETESB',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(emptyDatesText));

      expect(result.data.issueDate?.parsed).toBe('');
      expect(result.data.issueDate?.confidence).toBe('low');
      expect(result.data.transportDate?.parsed).toBe('');
      expect(result.data.transportDate?.confidence).toBe('low');
      expect(result.data.receivingDate?.parsed).toBe('');
      expect(result.data.receivingDate?.confidence).toBe('low');
    });

    it('should recognize a blank transport date followed by the address label', () => {
      const text = [
        'MTR n° 123456',
        'CETESB',
        'Identificação do Transportador',
        'Razão Social: TRANSPORTES MODELO LTDA. - 1234',
        'CPF/CNPJ: 22.333.444/0001-66',
        'Data do transporte:',
        'Endereço: RUA EXEMPLO, 31 CENTRO',
        'Telefone: 1100000000',
      ].join('\n');

      const extraction = stubTextExtractionResultWithBlocks(text, [
        {
          boundingBox: { height: 0.02, left: 0.1, top: 0.2, width: 0.2 },
          text: 'Data do transporte:',
        },
        {
          boundingBox: { height: 0.02, left: 0.1, top: 0.25, width: 0.4 },
          text: 'Endereço: RUA EXEMPLO, 31 CENTRO',
        },
      ]);
      const result = parser.parse({
        ...extraction,
        blocks: extraction.blocks.map((block) => ({
          ...block,
          confidence: 99,
        })),
      });

      expect(result.data.transportDate).toEqual(createBlankField(''));
      expect(result.data.blankFields).toContain('transportDate');
      expect(result.data.lowConfidenceFields).not.toContain('transportDate');
    });

    it('should not extract hauler fields when hauler section is missing', () => {
      const noTransporterText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
        '',
        'Identificação do Gerador',
        'Razão Social: Company',
        'CPF/CNPJ: 12.345.678/0001-90',
      ].join('\n');

      const result = parser.parse(stubTextExtractionResult(noTransporterText));

      expect(result.data.driverName).toBeUndefined();
      expect(result.data.vehiclePlate).toBeUndefined();
    });
  });

  describe('coordinate-based waste extraction', () => {
    it('should extract waste fields with continuation rows', () => {
      const rawText = [
        'MTR n° 240001460711',
        'Data da emissão: 08/07/2024',
        'CETESB',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: '190812-Lodos de tratamento biológico de efluentes industriais não',
          },
          { boundingBox: stubBoundingBox(0.474, 0.4), text: 'SEMISSÓLIDO' },
          { boundingBox: stubBoundingBox(0.567, 0.4), text: 'CLASSE' },
          { boundingBox: stubBoundingBox(0.624, 0.4), text: 'CAÇAMBA ABERTA' },
          { boundingBox: stubBoundingBox(0.767, 0.4), text: '13,4700' },
          { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
          { boundingBox: stubBoundingBox(0.886, 0.4), text: 'Compostagem' },
          {
            boundingBox: stubBoundingBox(0.098, 0.42),
            text: 'abrangidos em 08 11 (*)',
          },
          { boundingBox: stubBoundingBox(0.567, 0.42), text: 'IIA' },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          classification: 'CLASSE IIA',
          code: '190812',
          description:
            'Lodos de tratamento biológico de efluentes industriais não abrangidos em 08 11 (*)',
          quantity: 13.47,
          unit: 'TON',
        },
      ]);
    });

    it('should extract multiple waste rows', () => {
      const rawText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: '190812-Lodos de tratamento',
          },
          { boundingBox: stubBoundingBox(0.567, 0.4), text: 'CLASSE IIA' },
          { boundingBox: stubBoundingBox(0.767, 0.4), text: '13,4700' },
          { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
          { boundingBox: stubBoundingBox(0.048, 0.45), text: '2' },
          {
            boundingBox: stubBoundingBox(0.098, 0.45),
            text: '020101-Lodos de lavagem',
          },
          { boundingBox: stubBoundingBox(0.767, 0.45), text: '5,0000' },
          { boundingBox: stubBoundingBox(0.823, 0.45), text: 'KG' },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          classification: 'CLASSE IIA',
          code: '190812',
          description: 'Lodos de tratamento',
          quantity: 13.47,
          unit: 'TON',
        },
        {
          code: '020101',
          description: 'Lodos de lavagem',
          quantity: 5,
          unit: 'KG',
        },
      ]);
    });

    it.each([
      ['200201 Residuos de varricao', '200201', 'Residuos de varricao'],
      ['200201 (*) Residuos de varricao', '200201', 'Residuos de varricao'],
      ['200201-Residuos de varricao', '200201', 'Residuos de varricao'],
      ['200201 - Residuos de varricao', '200201', 'Residuos de varricao'],
    ])(
      'should read the waste code from description cell "%s"',
      (cellText, code, description) => {
        const result = parser.parse(
          stubTextExtractionResultWithBlocks('CETESB', [
            ...sigorHeaderBlocks,
            { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
            { boundingBox: stubBoundingBox(0.098, 0.4), text: cellText },
            { boundingBox: stubBoundingBox(0.767, 0.4), text: '1,0000' },
            { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
          ]),
        );

        expect(result.data.wasteTypes?.[0]?.code.parsed).toBe(code);
        expect(result.data.wasteTypes?.[0]?.code.confidence).toBe('high');
        expect(result.data.wasteTypes?.[0]?.description.parsed).toBe(
          description,
        );
      },
    );

    it('should not read six digits inside the description as the waste code', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks('CETESB', [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: 'Residuos de varricao lote 200201 coletado',
          },
          { boundingBox: stubBoundingBox(0.767, 0.4), text: '1,0000' },
          { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
        ]),
      );

      expect(result.data.wasteTypes?.[0]?.code.confidence).toBe('low');
      expect(result.data.wasteTypes?.[0]?.code.parsed).not.toBe('200201');
      expect(result.data.lowConfidenceFields).toContain('wasteTypes[0].code');
    });

    it('should dynamically detect column positions from header blocks', () => {
      const rawText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
      ].join('\n');

      // Use non-standard X positions to prove dynamic detection works
      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          // Header row
          { boundingBox: stubBoundingBox(0.03, 0.2), text: 'Item' },
          {
            boundingBox: stubBoundingBox(0.08, 0.2),
            text: 'Código IBAMA e Denominação',
          },
          { boundingBox: stubBoundingBox(0.4, 0.2), text: 'Estado Físico' },
          { boundingBox: stubBoundingBox(0.52, 0.2), text: 'Classe' },
          { boundingBox: stubBoundingBox(0.6, 0.2), text: 'Acondicionamento' },
          { boundingBox: stubBoundingBox(0.72, 0.2), text: 'Qtde' },
          { boundingBox: stubBoundingBox(0.8, 0.2), text: 'Unidade' },
          { boundingBox: stubBoundingBox(0.88, 0.2), text: 'Tratamento' },
          // Data row with matching shifted X positions
          { boundingBox: stubBoundingBox(0.03, 0.3), text: '1' },
          {
            boundingBox: stubBoundingBox(0.08, 0.3),
            text: '190812-Lodos de tratamento',
          },
          { boundingBox: stubBoundingBox(0.52, 0.3), text: 'CLASSE IIA' },
          { boundingBox: stubBoundingBox(0.72, 0.3), text: '7,5000' },
          { boundingBox: stubBoundingBox(0.8, 0.3), text: 'KG' },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          classification: 'CLASSE IIA',
          code: '190812',
          description: 'Lodos de tratamento',
          quantity: 7.5,
          unit: 'KG',
        },
      ]);
    });

    it('should not extract waste fields when table has no data rows', () => {
      const rawText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, sigorHeaderBlocks),
      );

      expect(result.data.wasteTypes).toBeUndefined();
    });

    it('should not extract waste fields when headers are not detected', () => {
      const rawText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          { boundingBox: stubBoundingBox(0.9, 0.1), text: 'Random text' },
        ]),
      );

      expect(result.data.wasteTypes).toBeUndefined();
    });

    it('should handle description without waste code pattern', () => {
      const rawText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: 'Resíduo genérico sem código',
          },
          { boundingBox: stubBoundingBox(0.767, 0.4), text: '10,0000' },
          { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          description: 'Resíduo genérico sem código',
          quantity: 10,
          unit: 'TON',
        },
      ]);
    });

    it('should skip rows where item column is not a positive integer (e.g. footer text)', () => {
      const rawText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: '190812-Lodos de tratamento',
          },
          { boundingBox: stubBoundingBox(0.767, 0.4), text: '13,4700' },
          { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
          // Footer text picked up by Textract with "0" aligning to item column
          { boundingBox: stubBoundingBox(0.048, 0.85), text: '0' },
          {
            boundingBox: stubBoundingBox(0.098, 0.85),
            text: 'Uma via deste MTR deve acompanhar 0 transporte',
          },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          code: '190812',
          description: 'Lodos de tratamento',
          quantity: 13.47,
          unit: 'TON',
        },
      ]);
    });

    it('should handle waste row with unparseable quantity', () => {
      const rawText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: '190812-Lodos de tratamento',
          },
          { boundingBox: stubBoundingBox(0.767, 0.4), text: '...' },
          { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        { code: '190812', description: 'Lodos de tratamento', unit: 'TON' },
      ]);
    });

    it('should skip rows without description column', () => {
      const rawText = [
        'MTR n° 123456',
        'Data da emissão: 01/01/2024',
        'CETESB',
      ].join('\n');

      const result = parser.parse(
        stubTextExtractionResultWithBlocks(rawText, [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          { boundingBox: stubBoundingBox(0.767, 0.4), text: '10,0000' },
          { boundingBox: stubBoundingBox(0.048, 0.45), text: '2' },
          {
            boundingBox: stubBoundingBox(0.098, 0.45),
            text: '190812-Lodos de tratamento',
          },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        { code: '190812', description: 'Lodos de tratamento' },
      ]);
    });

    it.each(['Observação Resíduo:', 'Observacao Residuo:'])(
      'should exclude %s and its value from a wrapped waste description',
      (label) => {
        const result = parser.parse(
          stubTextExtractionResultWithBlocks('CETESB', [
            ...sigorHeaderBlocks,
            { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
            {
              boundingBox: stubBoundingBox(0.098, 0.4),
              text: '190805 - Lodos de tratamento de efluentes',
            },
            { boundingBox: stubBoundingBox(0.098, 0.412), text: 'urbanos' },
            {
              boundingBox: stubBoundingBox(0.098, 0.424),
              text: `${label} MATERIAL DE EXEMPLO`,
            },
            { boundingBox: stubBoundingBox(0.767, 0.4), text: '2,5000' },
            { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
          ]),
        );

        expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
          {
            code: '190805',
            description: 'Lodos de tratamento de efluentes urbanos',
            quantity: 2.5,
            unit: 'TON',
          },
        ]);
      },
    );

    it('should ignore blocks without text or geometry while aligning the table', () => {
      const input = stubTextExtractionResultWithBlocks('CETESB', [
        ...sigorHeaderBlocks,
        { text: 'Unpositioned text' },
        { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
        { boundingBox: stubBoundingBox(0.098, 0.4), text: '190805 - Lodos' },
      ]);

      input.blocks.unshift({ blockType: 'LINE', id: 'empty-line' });
      input.blocks.push({ blockType: 'WORD', id: 'word', text: 'ignored' });

      expect(parser.parse(input).data.wasteTypes?.[0]?.code.parsed).toBe(
        '190805',
      );
    });

    it.each([-0.07, 0.04])(
      'should extract separate rows from a table with slope %s',
      (slope) => {
        const blocks = [
          ...sigorHeaderBlocks,
          ...[0.4, 0.46].flatMap((top, index) => [
            {
              boundingBox: stubBoundingBox(0.048, top),
              text: String(index + 1),
            },
            {
              boundingBox: stubBoundingBox(0.098, top),
              text: '190805 - Lodos de tratamento',
            },
            {
              boundingBox: stubBoundingBox(0.098, top + 0.015),
              text: 'de efluentes urbanos',
            },
            { boundingBox: stubBoundingBox(0.767, top), text: '2,5000' },
            { boundingBox: stubBoundingBox(0.823, top), text: 'TON' },
          ]),
        ].map((block) => {
          const { left, top } = block.boundingBox;
          const angle = Math.atan(slope);

          return {
            ...block,
            boundingBox: {
              ...block.boundingBox,
              left: left * Math.cos(angle) - top * Math.sin(angle),
              top: left * Math.sin(angle) + top * Math.cos(angle),
            },
          };
        });
        const result = parser.parse(
          stubTextExtractionResultWithBlocks('CETESB', blocks),
        );

        expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual(
          Array.from({ length: 2 }, () => ({
            code: '190805',
            description: 'Lodos de tratamento de efluentes urbanos',
            quantity: 2.5,
            unit: 'TON',
          })),
        );
      },
    );

    it('should extract the waste code when OCR places another description fragment first', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks('CETESB', [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: 'de efluentes urbanos 190805-Lodos de tratamento',
          },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          code: '190805',
          description: 'de efluentes urbanos Lodos de tratamento',
        },
      ]);
    });

    it.each([
      [
        'should exclude the transport block "ONU 200108 ..." from the waste description',
        '200108 - Residuos biodegradaveis de cozinha e cantinas ONU 200108 Residuos Biodegradaveis 3 III',
        'Residuos biodegradaveis de cozinha e cantinas',
      ],
      [
        'should exclude the transport block "ONU: 3077 ..." from the waste description',
        '200108 - Residuos biodegradaveis de cozinha e cantinas ONU: 3077 Substancia que apresenta risco para o meio ambiente 9 III',
        'Residuos biodegradaveis de cozinha e cantinas',
      ],
      [
        'should keep a description that mentions ONU without a UN number',
        '200108 - Residuos de cozinha conforme ONU',
        'Residuos de cozinha conforme ONU',
      ],
    ])('%s', (_title, text, description) => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks('CETESB', [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          { boundingBox: stubBoundingBox(0.098, 0.4), text },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        { code: '200108', description },
      ]);
    });

    it('should not read a waste code from discarded observation metadata', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks('CETESB', [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: 'Lodos sem codigo Observacao Residuo: Remessa 123456-EXEMPLO',
          },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        { description: 'Lodos sem codigo' },
      ]);
    });

    const strippedDescription = 'Lodos de tratamento de efluentes urbanos';

    it.each([
      {
        blocks: [
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: '190805 - Lodos de tratamento de efluentes',
          },
          { boundingBox: stubBoundingBox(0.098, 0.415), text: 'urbanos' },
          {
            boundingBox: stubBoundingBox(0.098, 0.425),
            text: 'A099-Outros residuos nao',
          },
        ],
        expectedDescription: strippedDescription,
        scenario: 'on its own line below a wrapped denomination',
      },
      {
        blocks: [
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: '190805 - Lodos de tratamento de efluentes urbanos D099 - Outros residuos nao',
          },
        ],
        expectedDescription: strippedDescription,
        scenario: 'on the same line as the denomination',
      },
      {
        blocks: [
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: '190805 - A099-Outros residuos nao',
          },
        ],
        expectedDescription: '',
        scenario: 'right after the waste code',
      },
    ])(
      'should drop the residue class line and keep the waste code when the class line is $scenario',
      ({ blocks, expectedDescription }) => {
        const result = parser.parse(
          stubTextExtractionResultWithBlocks('CETESB', [
            ...sigorHeaderBlocks,
            { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
            ...blocks,
          ]),
        );

        expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
          { code: '190805', description: expectedDescription },
        ]);
      },
    );
  });

  describe('cropped and OCR-damaged photos', () => {
    it('should read participants under section headings and labels cut at the left edge', () => {
      const text = validCetesbText
        .replace('Identificação do Gerador', 'ficação do Gerador')
        .replace('Razão Social: Exemplo', 'zão Social: Exemplo')
        .replace('Identificação do Transportador', 'ação, l do Transportador')
        .replace('Identificação do Destinador', 'do Destinador');

      const { data } = parser.parse(stubTextExtractionResult(text));

      expect(data.generator?.name.parsed).toBe(
        'Exemplo Industrias de Alimentos Ltda',
      );
      expect(data.generator?.taxId.parsed).toBe('11.222.333/0004-55');
      expect(data.hauler?.name.parsed).toBe('RECICLADOS MODELO LTDA');
      expect(data.receiver?.name.parsed).toBe('DESTINO AMBIENTAL LTDA.');
    });

    it.each([
      { label: 'Razão Social Exemplo', scenario: 'on the same line' },
      { label: 'Razão Social\nExemplo', scenario: 'on the next line' },
    ])(
      'should read the company name after a label without a colon $scenario',
      ({ label }) => {
        const text = validCetesbText.replace('Razão Social: Exemplo', label);

        expect(
          parser.parse(stubTextExtractionResult(text)).data.generator?.name
            .parsed,
        ).toBe('Exemplo Industrias de Alimentos Ltda');
      },
    );

    it('should not treat the generator observations heading as the generator section', () => {
      const text = [
        'MTR n° 240001460711',
        'CETESB',
        'Observações do Gerador',
        'Razão Social: OBSERVACAO QUALQUER LTDA',
        'CPF/CNPJ: 11.222.333/0004-55',
        'Identificação do Transportador',
      ].join('\n');

      const { data } = parser.parse(stubTextExtractionResult(text));

      expect(data.generator?.name.confidence).toBe('low');
      expect(data.generator?.name.parsed).toBe('');
    });

    it('should normalize a comma-separated tax ID', () => {
      const text = validCetesbText.replace(
        'CPF/CNPJ: 11.222.333/0004-55',
        'CPF/CNPJ: 11,222,333/0004-55',
      );

      expect(
        parser.parse(stubTextExtractionResult(text)).data.generator?.taxId,
      ).toMatchObject({ confidence: 'high', parsed: '11.222.333/0004-55' });
    });

    it('should mark the vehicle plate as low confidence when the plate area holds two distinct plates', () => {
      const text = validCetesbText.replace('FKE1A23', 'FKE1A23\nABC 4567');

      expect(
        parser.parse(stubTextExtractionResult(text)).data.vehiclePlate,
      ).toMatchObject({ confidence: 'low', parsed: 'FKE1A23' });
    });

    it('should read a waste code flagged as hazardous with (*)', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks('CETESB', [
          ...sigorHeaderBlocks,
          { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: '190813 (*) - Lodos de outros tratamentos',
          },
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        { code: '190813', description: 'Lodos de outros tratamentos' },
      ]);
    });

    it('should detect the description header when OCR inserts a stray character', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks('CETESB', [
          ...sigorHeaderBlocks.map((block) =>
            block.text.startsWith('Código')
              ? { ...block, text: 'Código U IBAMA e Denominação' }
              : block,
          ),
          ...wasteRow(0.4, '1'),
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        expectedWaste,
      ]);
    });

    it.each([
      { headers: headersWithout('Item'), scenario: 'Item header is missing' },
      {
        headers: headersWithout('Tratamento'),
        scenario: 'Tratamento header is missing',
      },
      {
        headers: headersWithout('Item', 'Tratamento'),
        scenario: 'Item and Tratamento headers are missing',
      },
    ])('should start rows at waste codes when the $scenario', ({ headers }) => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks('CETESB', [
          ...headers,
          ...wasteRow(0.4),
          {
            boundingBox: stubBoundingBox(0.098, 0.415),
            text: 'de efluentes',
          },
          ...wasteRow(0.44),
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        { ...expectedWaste, description: 'Lodos de tratamento de efluentes' },
        expectedWaste,
      ]);
    });

    it('should start rows at waste codes when the Item column is empty', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks('CETESB', [
          ...sigorHeaderBlocks,
          ...wasteRow(0.4),
        ]),
      );

      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        expectedWaste,
      ]);
    });

    it('should not start a row at a description that does not begin with a waste code', () => {
      const result = parser.parse(
        stubTextExtractionResultWithBlocks('CETESB', [
          ...sigorHeaderBlocks,
          {
            boundingBox: stubBoundingBox(0.098, 0.4),
            text: 'Lodos sem codigo 190805',
          },
        ]),
      );

      expect(result.data.wasteTypes).toBeUndefined();
    });

    it.each([
      { headers: sigorHeaderBlocks, scenario: 'all headers' },
      {
        headers: headersWithout('Tratamento'),
        scenario: 'the Tratamento header cropped',
      },
    ])(
      'should extract a table from a photo rotated a quarter turn with $scenario',
      ({ headers }) => {
        const rotated = [...headers, ...wasteRow(0.4, '1')].map(
          ({ boundingBox, text }) => ({
            boundingBox: {
              height: boundingBox.width,
              left: 1 - boundingBox.top - boundingBox.height,
              top: boundingBox.left,
              width: boundingBox.height,
            },
            text,
          }),
        );

        const result = parser.parse(
          stubTextExtractionResultWithBlocks('CETESB', rotated),
        );

        expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
          expectedWaste,
        ]);
      },
    );
  });

  describe('layout selection', () => {
    beforeEach(() => {
      registerParser('transportManifest', 'mtr-sinir', MtrSinirParser);
      registerParser('transportManifest', 'mtr-sigor', MtrSigorParser);
      registerParser('transportManifest', 'mtr-sinfat', MtrSinfatParser);
    });

    it('should select SIGOR and extract its waste table when the photo cuts off the issuer and generator heading', async () => {
      const text = validCetesbText
        .replace('CETESB\n', '')
        .replace('Identificação do Gerador', 'Gerador');
      const blocks = [
        ...sigorHeaderBlocks,
        { boundingBox: stubBoundingBox(0.048, 0.4), text: '1' },
        {
          boundingBox: stubBoundingBox(0.098, 0.4),
          text: '190812-Lodos de tratamento biológico de águas residuárias',
        },
        { boundingBox: stubBoundingBox(0.767, 0.4), text: '7,2500' },
        { boundingBox: stubBoundingBox(0.823, 0.4), text: 'TON' },
      ];
      const input = stubTextExtractionResultWithBlocks(
        [text, ...blocks.map((block) => block.text)].join('\n'),
        blocks,
      );
      const extractor = new DocumentExtractor({
        extractText: vi.fn().mockResolvedValue(input),
      });
      const result = await extractor.extract<MtrExtractedData>(
        { filePath: 'cropped-manifest.jpg' },
        { documentType: 'transportManifest' },
      );

      expect(result.layoutId).toBe('mtr-sigor');
      expect(result.data.wasteTypes?.map(toWasteTypeEntryData)).toEqual([
        {
          code: '190812',
          description: 'Lodos de tratamento biologico de aguas residuarias',
          quantity: 7.25,
          unit: 'TON',
        },
      ]);
    });

    it('should select SIGOR when the photo cuts off section headings and the treatment header', async () => {
      const text = validCetesbText
        .replace('CETESB\n', '')
        .replace('Identificação do Gerador', 'ficação do Gerador')
        .replace('Identificação do Transportador', 'ação do Transportador')
        .replace('Identificação do Destinador', 'do Destinador')
        .replaceAll('Razão Social', 'Social');
      const extractor = new DocumentExtractor({
        extractText: vi
          .fn()
          .mockResolvedValue(stubTextExtractionResult(`${text}\nTratame`)),
      });

      const result = await extractor.extract(
        { filePath: 'cropped-manifest.jpg' },
        { documentType: 'transportManifest' },
      );

      expect(result.layoutId).toBe('mtr-sigor');
    });

    it.each([
      {
        layoutId: 'mtr-sinir',
        signature: 'Tipo de Resíduo: Plástico\nTratamento de resíduos',
      },
      {
        layoutId: 'mtr-sinir',
        signature: 'Tipo de Resíduo: Plástico\nTratamentos\nDados do Gerador',
      },
      {
        layoutId: 'mtr-sinfat',
        signature:
          'Fundação Estadual de Proteção Ambiental\nTecnologia\nTratamentos\nDados do Gerador',
      },
      {
        layoutId: 'mtr-sinfat',
        signature:
          'Fundação Estadual de Proteção Ambiental\nCódigo IBAMA e Denominação\nTecnologia',
      },
    ])(
      'should keep selecting $layoutId for its own layout',
      async ({ layoutId, signature }) => {
        const input = stubTextExtractionResult(
          [
            'Manifesto de Transporte de Resíduos MTR',
            'Gerador',
            'Transportador',
            'Destinatário',
            'IBAMA',
            signature,
          ].join('\n'),
        );
        const extractor = new DocumentExtractor({
          extractText: vi.fn().mockResolvedValue(input),
        });
        const result = await extractor.extract(
          { filePath: 'manifest.pdf' },
          { documentType: 'transportManifest' },
        );

        expect(result.layoutId).toBe(layoutId);
      },
    );
  });

  describe('getMatchScore', () => {
    it('should return high score for valid CETESB MTR text', () => {
      const score = parser.getMatchScore(
        stubTextExtractionResult(validCetesbText),
      );

      expect(score).toBeGreaterThanOrEqual(0.8);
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
      expect(parser.layoutId).toBe('mtr-sigor');
      expect(parser.textractMode).toBe('detect');
    });
  });
});
