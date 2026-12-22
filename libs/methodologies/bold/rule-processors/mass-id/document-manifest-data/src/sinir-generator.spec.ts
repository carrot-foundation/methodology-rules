import { CdfSinirParser } from '@carrot-fndn/shared/document-extractor-recycling-manifest';
import { MtrSinirParser } from '@carrot-fndn/shared/document-extractor-transport-manifest';
import { stubTextExtractionResult } from '@carrot-fndn/shared/text-extractor';

describe.each([
  {
    name: 'Transportador Sintetico Gerador',
    parser: new CdfSinirParser(),
    preamble:
      'Nome Recicladora Sintetica, CPF/CNPJ 44555666000188 certifica que recebeu',
    sectionEnd: 'Identificacao dos Residuos',
  },
  {
    name: 'Consumo Responsavel Sintetico',
    parser: new MtrSinirParser(),
    preamble: 'Manifesto de Transporte de Residuos',
    sectionEnd: 'Transportador',
  },
])('$parser.layoutId generator', ({ name, parser, preamble, sectionEnd }) => {
  const parseGenerator = (field: string) => {
    const text = [
      preamble,
      'Identificacao do Gerador',
      'Razao Social:',
      name,
      field,
      'Endereco: Rua Sintetica',
      'Municipio: Cidade Modelo',
      'UF: SP',
      sectionEnd,
      'Razao Social: Transportador Sintetico',
      'CPF/CNPJ: 99888777000166',
      'Destinatario',
      'Destino Sintetico',
      'CNPJ: 88777666000155',
    ].join('\n');

    return parser.parse(stubTextExtractionResult(text)).data.generator;
  };

  it.each([
    ['CNPJ/CPF: 01234567890', '01234567890'],
    ['CPF/CNPJ\n012.345.678-90', '012.345.678-90'],
    ['CNPJ/CPF: 01234567000189', '01234567000189'],
    ['CPF/\nCNPJ: 01.234.567/0001-89', '01.234.567/0001-89'],
    ['CNPJ\n/CPF: 01234567890', '01234567890'],
    ['CPF / CNPJ: 01.234.567/0001-89', '01.234.567/0001-89'],
    ['CNPJ: 01.234.567/0001-89', '01.234.567/0001-89'],
  ])(
    'should preserve generator identity and address for %s',
    (field, taxId) => {
      expect(parseGenerator(field)).toMatchObject({
        address: { confidence: 'high', parsed: 'Rua Sintetica' },
        name: { confidence: 'high', parsed: name },
        taxId: { confidence: 'high', parsed: taxId },
      });
    },
  );

  it.each([
    '',
    'CNPJ/CPF:',
    'CNPJ/CPF:\nResponsavel\nNome: Pessoa Sintetica\nCPF/CNPJ: 01234567890',
    'Responsavel\nCPF/CNPJ: 01234567890',
    'CNPJ/CPF:\nResponsavel Tecnico\nNome: Pessoa Sintetica\nCPF/\nCNPJ: 01234567890',
    'Responsavel Tecnico\nCPF/CNPJ: 01234567890',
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
});
