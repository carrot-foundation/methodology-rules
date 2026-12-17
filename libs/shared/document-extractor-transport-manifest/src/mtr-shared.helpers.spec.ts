import type { MtrExtractedData } from './transport-manifest.types';

import {
  clearRegistry,
  createHighConfidenceField,
  createLowConfidenceField,
} from '@carrot-fndn/shared/document-extractor';
import { stubTextExtractionResultWithBlocks } from '@carrot-fndn/shared/text-extractor';

import {
  extractAddressFields,
  extractDriverAndVehicle,
  extractMtrDates,
  extractMtrEntityWithAddress,
  finalizeMtrExtraction,
  getMtrExtractionConfidence,
  MTR_DEFAULT_PATTERNS,
  stripTrailingRegistrationNumber,
} from './mtr-shared.helpers';

describe('MTR shared helpers', () => {
  beforeEach(() => {
    clearRegistry();
  });

  describe('extractMtrDates', () => {
    it.each([
      {
        expected: { blank: true, confidence: 'low', parsed: '' },
        field: 'receivingDate',
        label: 'Data do recebimento:',
      },
      {
        expected: { confidence: 'low', parsed: '' },
        field: 'transportDate',
        label: 'Data do transporte:',
      },
    ] as const)(
      'should handle signature fragments below $label',
      ({ expected, field, label }) => {
        const texts = [label, 'Abc', 'nome e assinatura do responsavel'];
        const extraction = stubTextExtractionResultWithBlocks(
          texts.join('\n'),
          texts.map((text, index) => ({
            boundingBox: {
              height: 0.01,
              left: 0.5,
              top: 0.1 + index * 0.025,
              width: 0.2,
            },
            text,
          })),
        );
        const blocks = extraction.blocks.map((block, index) => ({
          ...block,
          confidence: index === 1 ? 20 : 99,
        }));
        const data: Partial<MtrExtractedData> = {};

        extractMtrDates(extraction.rawText, blocks, data);

        expect(data).toEqual({ [field]: expected });
      },
    );
  });

  describe('stripTrailingRegistrationNumber', () => {
    it('should strip trailing numeric registration number', () => {
      expect(stripTrailingRegistrationNumber('EMPRESA LTDA 262960')).toBe(
        'EMPRESA LTDA',
      );
    });

    it('should strip trailing registration number with dash', () => {
      expect(
        stripTrailingRegistrationNumber('COMPOST VERDE LTDA. - 112752'),
      ).toBe('COMPOST VERDE LTDA.');
    });

    it('should strip trailing registration number with en-dash', () => {
      expect(stripTrailingRegistrationNumber('COMPANY NAME – 596')).toBe(
        'COMPANY NAME',
      );
    });

    it('should not modify name without trailing number', () => {
      expect(stripTrailingRegistrationNumber('EMPRESA LTDA')).toBe(
        'EMPRESA LTDA',
      );
    });

    it('should trim whitespace', () => {
      expect(stripTrailingRegistrationNumber('  EMPRESA LTDA  ')).toBe(
        'EMPRESA LTDA',
      );
    });
  });

  describe('extractAddressFields', () => {
    it('should extract address, city, and state from section text', () => {
      const section = [
        'Razao Social: Test Company',
        'Endereco: Rua Industrial, nº S/N',
        'Municipio: Cidade Interior',
        'UF: RS',
      ].join('\n');

      expect(extractAddressFields(section)).toEqual({
        address: 'Rua Industrial, nº S/N',
        city: 'Cidade Interior',
        state: 'RS',
      });
    });

    it('should handle Estado variant for state', () => {
      const section = [
        'Endereco: Av. Principal, 500',
        'Municipio: Sao Paulo',
        'Estado: SP',
      ].join('\n');

      expect(extractAddressFields(section)).toEqual({
        address: 'Av. Principal, 500',
        city: 'Sao Paulo',
        state: 'SP',
      });
    });

    it('should return undefined when address is missing', () => {
      expect(extractAddressFields('Municipio: City\nUF: SP')).toBeUndefined();
    });

    it('should return undefined when city is missing', () => {
      expect(
        extractAddressFields('Endereco: Rua Test\nUF: SP'),
      ).toBeUndefined();
    });

    it('should not take the next line as the city when Municipio is blank', () => {
      expect(
        extractAddressFields('Endereco: Rua Test, 10\nMunicipio:\nUF: SP'),
      ).toBeUndefined();
    });

    it('should omit state when it is missing', () => {
      expect(
        extractAddressFields('Endereco: Rua Test\nMunicipio: City'),
      ).toEqual({ address: 'Rua Test', city: 'City' });
    });

    it.each([
      {
        description: 'empty before the next label',
        state: 'Estado:\nCelular:',
      },
      { description: 'address overflow text', state: 'Estado: sala B' },
      { description: 'a kilometer marker', state: 'Estado: Km 120+500 no' },
      {
        description: 'a two-letter word that is not a UF',
        state: 'Estado: Km',
      },
    ])(
      'should omit state when the state field holds $description',
      ({ state }) => {
        const section = [
          'Endereco: Rodovia BR-101, Km 120+500',
          'Municipio: Cidade Interior',
          state,
        ].join('\n');

        expect(extractAddressFields(section)).toEqual({
          address: 'Rodovia BR-101, Km 120+500',
          city: 'Cidade Interior',
        });
      },
    );

    it.each([
      {
        description: 'an earlier Estado label with a non-UF word',
        lines: ['Estado: Km', 'UF: SC'],
      },
      {
        address: 'Avenida Estado de Israel, 100',
        description: 'Estado inside the address text',
        lines: ['UF: SC'],
      },
    ])(
      'should return the later valid UF when $description',
      ({ address = 'Rua Test', lines }) => {
        const section = [
          `Endereco: ${address}`,
          'Municipio: City',
          ...lines,
        ].join('\n');

        expect(extractAddressFields(section)).toEqual({
          address,
          city: 'City',
          state: 'SC',
        });
      },
    );

    it('should accept a lowercase UF and return it uppercased', () => {
      expect(
        extractAddressFields('Endereco: Rua Test\nMunicipio: City\nUF: sc'),
      ).toEqual({ address: 'Rua Test', city: 'City', state: 'SC' });
    });
  });

  describe('extractDriverAndVehicle', () => {
    it('should extract driver name and plate when both labels present (driver first, then plate)', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'CARLOS OLIVEIRA DOS SANTOS',
        'FKE1A23',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'CARLOS OLIVEIRA DOS SANTOS',
        vehiclePlate: 'FKE1A23',
      });
    });

    it('should extract when plate appears before driver name in values', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'HIJ3K56',
        'Rafael Silva',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'Rafael Silva',
        vehiclePlate: 'HIJ3K56',
      });
    });

    it('should filter boilerplate lines', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'PEDRO ALMEIDA',
        'FKE2B34',
        'nome e assinatura do responsavel',
        'cargo',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'PEDRO ALMEIDA',
        vehiclePlate: 'FKE2B34',
      });
    });

    it('should extract only driver name when only driver label is present', () => {
      const section = ['Nome do Motorista', 'ANA FERREIRA'].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'ANA FERREIRA',
      });
    });

    it('should mark the driver name blank when only the driver label is present with no value', () => {
      const section = ['Nome do Motorista', ''].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        isDriverNameBlank: true,
      });
    });

    it.each([
      { scenario: 'a one-word name', value: 'JOAO' },
      { scenario: 'an accented name', value: 'JOSÉ' },
    ])(
      'should not mark the driver name blank when $scenario follows the labels but is not parsed',
      ({ value }) => {
        const section = ['Nome do Motorista', 'Placa do Veiculo', value].join(
          '\n',
        );

        expect(extractDriverAndVehicle(section)).toEqual({});
      },
    );

    it('should extract only plate when only plate label is present', () => {
      const section = ['Placa do Veiculo', 'FKE2B34'].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        vehiclePlate: 'FKE2B34',
      });
    });

    it('should mark the vehicle plate blank when only the plate label is present with no value', () => {
      const section = ['Placa do Veiculo', ''].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        isVehiclePlateBlank: true,
      });
    });

    it.each([
      { scenario: 'a truncated plate', value: 'FK2B34' },
      { scenario: 'a plate with a misread glyph', value: 'FKE 2.B34' },
      { scenario: 'a plate misread without digits', value: 'FKEZBEA' },
    ])(
      'should not mark the vehicle plate blank when $scenario follows the plate label',
      ({ value }) => {
        const section = ['Placa do Veiculo', value].join('\n');

        expect(extractDriverAndVehicle(section)).toEqual({});
      },
    );

    it('should not mark the vehicle plate blank when the plate label line carries an unparsable value', () => {
      const section = ['Placa do Veiculo: FKE 2.B34'].join('\n');

      expect(extractDriverAndVehicle(section)).not.toHaveProperty(
        'isVehiclePlateBlank',
      );
    });

    it('should mark the vehicle plate blank when only a driver name follows the plate label', () => {
      const section = [
        'Placa do Veiculo:',
        'Nome do Motorista',
        'PEDRO ALMEIDA',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'PEDRO ALMEIDA',
        isVehiclePlateBlank: true,
      });
    });

    it('should return empty when no labels are found', () => {
      expect(extractDriverAndVehicle('Random text')).toEqual({});
    });

    it('should not mark the driver name blank when a name sits between the driver and plate labels', () => {
      const section = [
        'Nome do Motorista',
        'JOAO',
        'Placa do Veiculo',
        'FKE2B34',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).not.toHaveProperty(
        'isDriverNameBlank',
      );
    });

    it('should mark the driver name blank when only a truncated plate follows the labels', () => {
      const section = ['Nome do Motorista', 'Placa do Veiculo', 'FK2B34'].join(
        '\n',
      );

      expect(extractDriverAndVehicle(section)).toMatchObject({
        isDriverNameBlank: true,
      });
    });

    it('should mark the driver name blank when labels have no following values', () => {
      const section = ['Nome do Motorista', 'Placa do Veiculo', ''].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        isDriverNameBlank: true,
        isVehiclePlateBlank: true,
      });
    });

    it('should mark the driver name blank when an inline plate follows an empty driver label', () => {
      const section = ['Nome do Motorista', 'Placa do Veiculo: FKE2B34'].join(
        '\n',
      );

      expect(extractDriverAndVehicle(section)).toEqual({
        isDriverNameBlank: true,
        vehiclePlate: 'FKE2B34',
      });
    });

    it('should mark the driver name blank when the driver label has a trailing colon and nothing else', () => {
      const section = ['Nome do Motorista:', 'Placa do Veiculo'].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        isDriverNameBlank: true,
        isVehiclePlateBlank: true,
      });
    });

    it('should not mark the driver name blank when the driver label line carries an unparsable value', () => {
      const section = [
        'Nome do Motorista: 4N4 S1LV4',
        'Placa do Veiculo',
        'FKE2B34',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).not.toHaveProperty(
        'isDriverNameBlank',
      );
    });

    it('should handle Mercosul plate format', () => {
      const section = ['Placa do Veiculo', 'ABC1D23'].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        vehiclePlate: 'ABC1D23',
      });
    });

    it.each([
      ['PEDRO ALMEIDA', 'rubrica', 'ABC1D23'],
      ['rubrica', 'PEDRO ALMEIDA', 'ABC1D23'],
    ])(
      'should select the plate among name and signature lines: %j',
      (...values) => {
        const result = extractDriverAndVehicle(
          ['Nome do Motorista', 'Placa do Veiculo', ...values].join('\n'),
        );

        expect(result.vehiclePlate).toBe('ABC1D23');
      },
    );

    it('should not extract a second name as a plate when the plate is absent', () => {
      const result = extractDriverAndVehicle(
        [
          'Nome do Motorista',
          'Placa do Veiculo',
          'PEDRO ALMEIDA',
          'rubrica',
        ].join('\n'),
      );

      expect(result.vehiclePlate).toBeUndefined();
    });

    it('should accept OCR-mangled plate when driver name is identified', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'PEDRO ALMEIDA',
        'HIJ 3/56',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'PEDRO ALMEIDA',
        vehiclePlate: 'HIJ 3/56',
      });
    });

    it('should extract inline values (label: value on same line)', () => {
      const section = [
        'Motorista: Pedro Santos',
        'Placa do Veiculo: ABC1D23',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'Pedro Santos',
        vehiclePlate: 'ABC1D23',
      });
    });

    it('should extract inline driver with "Motorista" label variant', () => {
      const section = 'Motorista: Andre Ferreira';

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'Andre Ferreira',
      });
    });

    it('should extract inline plate only when no driver label is present', () => {
      const section = 'Placa do Veiculo: ABC1D23';

      expect(extractDriverAndVehicle(section)).toEqual({
        vehiclePlate: 'ABC1D23',
      });
    });

    it('should extract only plate and mark the driver name blank when both labels present but only a plate follows', () => {
      const section = ['Nome do Motorista', 'Placa do Veiculo', 'FKE2B34'].join(
        '\n',
      );

      expect(extractDriverAndVehicle(section)).toEqual({
        isDriverNameBlank: true,
        vehiclePlate: 'FKE2B34',
      });
    });

    it('should not assign driverName when single value matches neither name nor plate pattern', () => {
      const section = ['Nome do Motorista', 'Placa do Veiculo', '12345'].join(
        '\n',
      );

      expect(extractDriverAndVehicle(section)).toEqual({});
    });

    it('should extract name with trailing period', () => {
      const section = ['Nome do Motorista', 'ALEX .'].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'ALEX .',
      });
    });

    it('should extract name with trailing quotes', () => {
      const section = ['Nome do Motorista', "MARCOS ANTONIO '''"].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: "MARCOS ANTONIO '''",
      });
    });

    it('should extract name with hyphen', () => {
      const section = ['Nome do Motorista', 'JEAN-PIERRE SILVA'].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'JEAN-PIERRE SILVA',
      });
    });

    it('should extract short name (>= 2 chars)', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'MAX',
        'LMN4P78',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'MAX',
        vehiclePlate: 'LMN4P78',
      });
    });

    it('should extract name with trailing comma', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'MARCOS ANTONIO DOS SANTOS,',
        'PQR5S12',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'MARCOS ANTONIO DOS SANTOS,',
        vehiclePlate: 'PQR5S12',
      });
    });

    it('should not treat "motoristateste" as a driver label', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'motoristateste',
        'TUV6W34',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'motoristateste',
        vehiclePlate: 'TUV6W34',
      });
    });

    it('should extract name with CPF appended as full string', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'Marcos Pereira Lima CPF: 111.222.333-44',
        'WXY7Z56',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'Marcos Pereira Lima CPF: 111.222.333-44',
        vehiclePlate: 'WXY7Z56',
      });
    });

    it('should extract plate-concatenated name as full string', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'TUV6W34Fernando Mendes Oliveira',
        'TUV6W34',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'TUV6W34Fernando Mendes Oliveira',
        vehiclePlate: 'TUV6W34',
      });
    });

    it('should extract MTR number as driverName when plate is identified', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        '224133585',
        'JKL8M90',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: '224133585',
        vehiclePlate: 'JKL8M90',
      });
    });

    it('should fallback to first value line when only driver label present and findNameLine fails', () => {
      const section = [
        'Nome do Motorista',
        'Marcos Pereira Lima CPF: 111.222.333-44',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'Marcos Pereira Lima CPF: 111.222.333-44',
      });
    });

    it('should not treat short ambiguous word as driverName when it is the only value', () => {
      const section = ['Nome do Motorista', 'Placa do Veiculo', 'SEM'].join(
        '\n',
      );

      expect(extractDriverAndVehicle(section)).toEqual({});
    });

    it('should extract long single name when both labels present', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'PEDRO ALMEIDA',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'PEDRO ALMEIDA',
        isVehiclePlateBlank: true,
      });
    });

    it('should ignore single-char placeholder as driverName', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        '-',
        '00000',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({});
    });

    it('should extract numeric value as driverName when boilerplate is filtered', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'assinatura do responsavel',
        '411022658160',
        'NOP9Q12',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: '411022658160',
        vehiclePlate: 'NOP9Q12',
      });
    });

    it('should drop a 6-character near-plate candidate so downstream marks the plate as low-confidence', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'PEDRO ALMEIDA',
        'BC1D23',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'PEDRO ALMEIDA',
      });
    });

    it('should still accept a full-length plate that follows the driver-name line', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'PEDRO ALMEIDA',
        'XYZ1D23',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'PEDRO ALMEIDA',
        vehiclePlate: 'XYZ1D23',
      });
    });
  });

  describe('plate ambiguity', () => {
    it('should keep the first plate and flag it as ambiguous when the plate area holds two distinct plates', () => {
      const section = [
        'Placa do Veiculo',
        'Nome do Motorista',
        'PEDRO ALMEIDA',
        'XYZ1D23',
        'ABC 4567',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'PEDRO ALMEIDA',
        isVehiclePlateAmbiguous: true,
        vehiclePlate: 'XYZ1D23',
      });
    });

    it('should not flag the same plate written twice with different formatting', () => {
      const section = [
        'Nome do Motorista',
        'Placa do Veiculo',
        'PEDRO ALMEIDA',
        'ABC-4567',
        'abc 4567',
      ].join('\n');

      expect(extractDriverAndVehicle(section)).toEqual({
        driverName: 'PEDRO ALMEIDA',
        vehiclePlate: 'ABC-4567',
      });
    });
  });

  describe('MTR_DEFAULT_PATTERNS.issueDate', () => {
    it.each([
      'Data da emissao: 08/07/2024',
      'Data da emissao:\n08/07/2024',
      'Data da emissao: | 08/07/2024',
      'Data de Emissao ____ 08/07/2024',
    ])('should read the issue date from %j', (text) => {
      expect(MTR_DEFAULT_PATTERNS.issueDate.exec(text)?.[1]).toBe('08/07/2024');
    });

    it.each([
      'Data da emissao: assinatura do responsavel 08/07/2024',
      'Data da emissao: 123 08/07/2024',
    ])('should not read a date separated from the label by %j', (text) => {
      expect(MTR_DEFAULT_PATTERNS.issueDate.exec(text)).toBeNull();
    });
  });

  describe('extractMtrEntityWithAddress', () => {
    const sectionPatterns = {
      generator: /^\s*(?:Identificacao\s+do\s+)?(?:Gerador|Origem)\s*$/i,
      hauler: /^\s*(?:Identificacao\s+do\s+)?(?:Transportador)\s*$/i,
      receiver:
        /^\s*(?:Identificacao\s+do\s+)?(?:Destinatario|Destinador|Receptor)\s*$/i,
    };
    const allSectionPatterns = Object.values(sectionPatterns);
    const brazilianTaxIdPattern = MTR_DEFAULT_PATTERNS.brazilianTaxId;

    it('should extract entity with address and strip registration number', () => {
      const text = [
        'Gerador',
        'EMPRESA GERADORA LTDA 262960',
        'CNPJ: 12.345.678/0001-90',
        'Endereco: Rua Test, 100',
        'Municipio: Cidade Interior',
        'UF: RS',
        '',
        'Transportador',
      ].join('\n');

      const result = extractMtrEntityWithAddress(
        text,
        sectionPatterns.generator,
        allSectionPatterns,
        brazilianTaxIdPattern,
      );

      expect(result.name.parsed).toBe('EMPRESA GERADORA LTDA');
      expect(result.name.confidence).toBe('high');
      expect(result.taxId.parsed).toBe('12.345.678/0001-90');
      expect(result.address.parsed).toBe('Rua Test, 100');
      expect(result.city.parsed).toBe('Cidade Interior');
      expect(result.state.parsed).toBe('RS');
    });

    it('should return low confidence when entity is not found', () => {
      const result = extractMtrEntityWithAddress(
        'Random text without sections',
        sectionPatterns.generator,
        allSectionPatterns,
        brazilianTaxIdPattern,
      );

      expect(result.name.confidence).toBe('low');
      expect(result.taxId.confidence).toBe('low');
      expect(result.address.confidence).toBe('low');
    });

    it('should keep the name and address when the CNPJ label has no number', () => {
      const text = [
        'Identificacao do Gerador',
        'Razao Social: EMPRESA GERADORA LTDA 12345',
        'CPF/CNPJ:',
        'Endereco: Rua Test, 100',
        'Municipio: Cidade Interior',
        'Estado: MG',
        'Identificacao do Transportador',
      ].join('\n');

      const result = extractMtrEntityWithAddress(
        text,
        sectionPatterns.generator,
        allSectionPatterns,
        brazilianTaxIdPattern,
      );

      expect(result).toMatchObject({
        address: { confidence: 'high', parsed: 'Rua Test, 100' },
        city: { confidence: 'high', parsed: 'Cidade Interior' },
        name: { confidence: 'high', parsed: 'EMPRESA GERADORA LTDA' },
        state: { confidence: 'high', parsed: 'MG' },
        taxId: { confidence: 'low', parsed: '' },
      });
    });

    it('should not read an entity from a section without a CNPJ label', () => {
      const text = [
        'Gerador',
        'Nome e assinatura do responsavel',
        'Endereco: Rua Test, 100',
        'Municipio: Cidade Interior',
        'Transportador',
      ].join('\n');

      const result = extractMtrEntityWithAddress(
        text,
        sectionPatterns.generator,
        allSectionPatterns,
        brazilianTaxIdPattern,
      );

      for (const field of Object.values(result)) {
        expect(field).toMatchObject({ confidence: 'low', parsed: '' });
      }
    });

    it('should normalize CNPJ with OCR-inserted spaces', () => {
      const text = [
        'Gerador',
        'EMPRESA GERADORA LTDA',
        'CNPJ: 10.111. 222/0002-55',
        'Endereco: Rua Test, 100',
        'Municipio: Cidade Interior',
        'UF: RS',
        '',
        'Transportador',
      ].join('\n');

      const result = extractMtrEntityWithAddress(
        text,
        sectionPatterns.generator,
        allSectionPatterns,
        brazilianTaxIdPattern,
      );

      expect(result.taxId.parsed).toBe('10.111.222/0002-55');
      expect(result.taxId.confidence).toBe('high');
      expect(result.name.parsed).toBe('EMPRESA GERADORA LTDA');
    });

    it.each([
      { line: 'CNPJ: 10,111,222/0002-55', scenario: 'comma separators' },
      { line: 'CNPJ:: 10.111.222/0002-55', scenario: 'a doubled colon' },
      { line: 'CNPJ/ 10.111.222/0002-55', scenario: 'a stray slash' },
      { line: 'CPF/CNPJ: : 10,111.222/0002-55', scenario: 'mixed noise' },
    ])('should read the tax ID with $scenario', ({ line }) => {
      const text = ['Gerador', 'EMPRESA GERADORA LTDA', line, 'Transportador'];

      const result = extractMtrEntityWithAddress(
        text.join('\n'),
        sectionPatterns.generator,
        allSectionPatterns,
        brazilianTaxIdPattern,
      );

      expect(result.taxId).toMatchObject({
        confidence: 'high',
        parsed: '10.111.222/0002-55',
      });
    });

    it.each(['CNPJ: 10;111;222/0002-55', 'CNPJ - 10.111.222/0002-55'])(
      'should not read a tax ID from %j',
      (line) => {
        const text = [
          'Gerador',
          'EMPRESA GERADORA LTDA',
          line,
          'Transportador',
        ];

        const result = extractMtrEntityWithAddress(
          text.join('\n'),
          sectionPatterns.generator,
          allSectionPatterns,
          brazilianTaxIdPattern,
        );

        expect(result.taxId.confidence).toBe('low');
      },
    );

    it('should return low confidence address when entity has no address', () => {
      const text = [
        'Gerador',
        'EMPRESA GERADORA LTDA',
        'CNPJ: 12.345.678/0001-90',
        '',
        'Transportador',
      ].join('\n');

      const result = extractMtrEntityWithAddress(
        text,
        sectionPatterns.generator,
        allSectionPatterns,
        brazilianTaxIdPattern,
      );

      expect(result.name.parsed).toBe('EMPRESA GERADORA LTDA');
      expect(result.name.confidence).toBe('high');
      expect(result.address.parsed).toBe('');
      expect(result.address.confidence).toBe('low');
    });
  });

  describe('finalizeMtrExtraction', () => {
    it('should recompute confidence using the same fields as the initial parse', () => {
      const { data } = finalizeMtrExtraction(
        {
          documentNumber: createHighConfidenceField('MTR-1'),
          vehiclePlate: createLowConfidenceField(''),
        },
        1,
        'test',
      );

      expect(data.extractionConfidence).toBe('high');
      expect(getMtrExtractionConfidence(data)).toBe(data.extractionConfidence);
      expect(
        getMtrExtractionConfidence({
          ...data,
          documentNumber: createLowConfidenceField(''),
        }),
      ).toBe('low');
    });

    it('should return extraction output with review required for low match score', () => {
      const result = finalizeMtrExtraction(
        {
          documentType: 'transportManifest',
          rawText: 'test' as never,
        },
        0.4,
        'test',
      );

      expect(result.data.documentType).toBe('transportManifest');
      expect(result.reviewRequired).toBe(true);
      expect(
        result.reviewReasons.some((r) => r.code === 'LOW_LAYOUT_MATCH_SCORE'),
      ).toBe(true);
    });
  });
});
