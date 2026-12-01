import type { TextExtractionResult } from '@carrot-fndn/shared/text-extractor';

import {
  createDocumentExtractor,
  registerParser,
} from '@carrot-fndn/shared/document-extractor';

import { readScaleTicketWeights } from './scale-ticket-diagnostic';
import {
  createScaleTicketProfileParser,
  diagnosticScaleTicketProfiles,
} from './scale-ticket-profiles';

const line = (text: string, top = 0.1, left = 0.1, confidence = 98) => ({
  blockType: 'LINE',
  boundingBox: { height: 0.02, left, top, width: 0.08 },
  confidence,
  id: `${top}-${left}-${text}`,
  text,
});

const page = (id: string) => ({ blockType: 'PAGE', id });

const extraction = (blocks: TextExtractionResult['blocks']) => ({
  blocks,
  rawText: blocks.map(({ text }) => text).join('\n'),
});

const read = (blocks: TextExtractionResult['blocks']) =>
  readScaleTicketWeights(extraction(blocks));

describe('scale-ticket diagnostic reader', () => {
  it('uses the printed unit and rejects unrelated labels', () => {
    const result = read([
      page('one'),
      line('Peso bruto: 1.500,50 kg', 0.1),
      line('Tara: 500,50 kg', 0.2),
      line('Peso líquido: 1,000 t', 0.3),
      line('Peso líquido corrigido: 900 kg', 0.4),
    ]);

    expect(result).toMatchObject({
      state: 'read',
      wouldAccept: true,
    });
    expect(result.candidates.filter(({ role }) => role === 'net')).toEqual([
      {
        association: 'inline',
        confidence: 98,
        kg: 1000,
        page: 1,
        role: 'net',
        unit: 't',
      },
    ]);
  });

  it('keeps plausible alternatives and abstains when the net label is duplicated', () => {
    const result = read([
      page('one'),
      line('Bruto: 4500 kg', 0.1),
      line('Tara: 1500 kg', 0.2),
      line('Líquido: 3000 kg', 0.3),
      line('Líquido: 3500 kg', 0.4),
    ]);

    expect(result.state).toBe('ambiguous');
    expect(result.wouldAccept).toBe(false);
    expect(result.reasonCodes).toContain('AMBIGUOUS_WEIGHT');
    expect(
      result.candidates
        .filter(({ role }) => role === 'net')
        .map(({ kg }) => kg),
    ).toEqual([3000, 3500]);
  });

  it('does not associate a label and numeric block across pages', () => {
    const result = read([
      page('one'),
      line('Líquido', 0.2),
      page('two'),
      line('900 kg', 0.2, 0.22),
    ]);

    expect(result.state).toBe('unobserved');
    expect(result.candidates).toEqual([]);
  });

  it.each([
    ['Peso líquido: 1.50 kg', 'INVALID_WEIGHT'],
    ['Peso líquido: 1500', 'UNIT_MISSING'],
    ['Peso líquido (t): 1500 kg', 'UNIT_CONFLICT'],
    ['Peso líquido: 999999999999999999999999999 kg', 'INVALID_WEIGHT'],
  ])('abstains from publishing an invalid weight in %s', (text, reason) => {
    const result = read([page('one'), line(text)]);

    expect(result.candidates).toEqual([]);
    expect(result.wouldAccept).toBe(false);
    expect(result.reasonCodes).toContain(reason);
  });

  it('uses both label and value confidence for a paired candidate', () => {
    const result = read([
      page('one'),
      line('Bruto: 1500 kg', 0.1),
      line('Tara: 500 kg', 0.2),
      line('Líquido', 0.3),
      line('1000 kg', 0.3, 0.22, 72),
    ]);

    expect(result.candidates).toContainEqual({
      association: 'right',
      confidence: 72,
      kg: 1000,
      page: 1,
      role: 'net',
      unit: 'kg',
    });
    expect(result.reasonCodes).toContain('LOW_OCR_CONFIDENCE');
    expect(result.wouldAccept).toBe(false);
  });

  it('does not qualify weights from multiple pages even if they reconcile', () => {
    const result = read([
      page('one'),
      line('Líquido: 1000 kg'),
      page('two'),
      line('Bruto: 1500 kg', 0.1),
      line('Tara: 500 kg', 0.2),
    ]);

    expect(result.wouldAccept).toBe(false);
    expect(result.reasonCodes).toContain('WEIGHTS_ON_DIFFERENT_PAGES');
  });

  it('does not use reconciliation to choose an ambiguous decimal convention', () => {
    const result = read([
      page('one'),
      line('Bruto: 1.500 kg', 0.1),
      line('Tara: 1.000 kg', 0.2),
      line('Líquido: 0.500 kg', 0.3),
    ]);

    expect(result.reasonCodes).toContain('AMBIGUOUS_NUMBER');
    expect(result.candidates).toEqual([]);
    expect(result.wouldAccept).toBe(false);
  });

  it('associates the value below its header and requires all three weights to reconcile', () => {
    const result = read([
      page('one'),
      line('Bruto: 1500 kg', 0.1),
      line('Tara: 500 kg', 0.2),
      line('Líquido (kg)', 0.3),
      line('800', 0.34),
    ]);

    expect(result.candidates).toContainEqual({
      association: 'below',
      confidence: 98,
      kg: 800,
      page: 1,
      role: 'net',
      unit: 'kg',
    });
    expect(result.reasonCodes).toContain('WEIGHTS_NOT_RECONCILED');
  });

  it('keeps bounded alternatives and treats repeated labels as ambiguous', () => {
    const result = read([
      page('one'),
      line('Líquido: 1000 kg', 0.2),
      line('Líquido: 1100 kg', 0.3),
      line('Líquido: 1200 kg', 0.4),
      line('Líquido: 1300 kg', 0.5),
    ]);

    expect(result.candidates).toHaveLength(3);
    expect(result.reasonCodes).toContain('CANDIDATE_LIMIT');
    expect(result.state).toBe('ambiguous');
  });

  it('distinguishes a visible blank from an unobserved net', () => {
    const result = read([
      page('one'),
      line('Líquido', 0.2),
      line('Observações', 0.24),
    ]);

    expect(result.state).toBe('blank');
    expect(result.reasonCodes).toContain('NET_WEIGHT_BLANK');
  });

  it('contains no fabricated confidence or page on old OCR output', () => {
    const result = read([
      { blockType: 'LINE', id: 'net', text: 'Líquido: 950 kg' },
      line('Tara', 0.4),
    ]);

    expect(result.candidates).toEqual([
      { association: 'inline', kg: 950, role: 'net', unit: 'kg' },
    ]);
    expect(result.reasonCodes).toContain('PAGE_UNVERIFIED');
    expect(result.reasonCodes).toContain('LOW_OCR_CONFIDENCE');
    expect(result.wouldAccept).toBe(false);
  });

  it('does not use a value to the right of a second label', () => {
    const result = read([
      page('one'),
      line('Bruto (kg)', 0.2, 0.1),
      line('Tara (kg)', 0.2, 0.2),
      line('0', 0.2, 0.3),
      line('Líquido: 100 kg', 0.4),
    ]);

    expect(result.candidates.map(({ role }) => role)).toEqual(['net', 'tare']);
  });

  it('cannot associate tall rotated text or accept a non-positive net', () => {
    const result = read([
      page('one'),
      line('Bruto: 100 kg'),
      line('Líquido: 0 kg', 0.4),
      {
        ...line('Tara', 0.6),
        boundingBox: { height: 0.08, left: 0.1, top: 0.6, width: 0.02 },
      },
      line('20 kg', 0.6, 0.25),
    ]);

    expect(result.candidates.map(({ role }) => role)).toEqual(['gross']);
    expect(result.reasonCodes).toContain('INVALID_WEIGHT');
    expect(result.reasonCodes).toContain('WEIGHINGS_MISSING');
  });
});

describe('experimental scale ticket profiles', () => {
  const sectionProfile = diagnosticScaleTicketProfiles.find(
    ({ layoutId }) => layoutId === 'scale-ticket-entry-exit-sections',
  )!;
  const sectionLines = [
    line('Entrada', 0.1),
    line('Peso (kg)', 0.15),
    line('2.200', 0.15, 0.29),
    line('Saída', 0.22),
    line('Peso (kg)', 0.26),
    line('1.200', 0.26, 0.29),
    line('Peso líquido', 0.34),
    line('1.000 kg', 0.34, 0.29),
    line('Entrada', 0.75),
    line('Saída', 0.8),
  ];

  it('scopes repeated heading text to the weighing sections and ignores the footer', () => {
    const document = extraction([page('one'), ...sectionLines]);

    expect(sectionProfile.getMatchScore(document)).toBe(1);
    expect(sectionProfile.diagnose(document)).toMatchObject({
      reasonCodes: [],
      state: 'read',
      wouldAccept: true,
    });
    expect(sectionProfile.parse(document).data.netWeight?.parsed).toEqual({
      unit: 'kg',
      value: 1000,
    });
  });

  it('abstains when required markers are absent or two pages match the profile', () => {
    const missing = extraction([page('one'), ...sectionLines.slice(0, 3)]);
    const duplicated = extraction([
      page('one'),
      ...sectionLines,
      page('two'),
      ...sectionLines,
    ]);

    expect(sectionProfile.getMatchScore(missing)).toBe(0);
    expect(sectionProfile.parse(missing).data.netWeight).toBeUndefined();
    expect(sectionProfile.diagnose(duplicated)).toMatchObject({
      reasonCodes: ['AMBIGUOUS_WEIGHT'],
      state: 'ambiguous',
      wouldAccept: false,
    });
  });

  it('abstains when a section cannot be uniquely bounded', () => {
    const noisy = extraction([
      page('one'),
      ...sectionLines,
      line('Entrada', 0.12),
      line('Peso líquido', 0.42),
    ]);

    expect(sectionProfile.parse(noisy).data.netWeight).toBeUndefined();
    expect(sectionProfile.diagnose(noisy).reasonCodes).toContain(
      'AMBIGUOUS_WEIGHT',
    );
  });

  it('does not recognise an unboxed or duplicated section heading as a unique boundary', () => {
    const input = extraction([
      page('one'),
      ...sectionLines,
      line('Entrada', 0.12),
      { blockType: 'LINE', id: 'unboxed', text: 'Saída' },
    ]);

    expect(sectionProfile.diagnose(input).reasonCodes).toContain(
      'WEIGHINGS_MISSING',
    );
  });

  it('respects a profile that accepts only spatially distinct values', () => {
    const Profile = createScaleTicketProfileParser({
      associations: ['right'],
      fields: [{ aliases: ['liquido'], role: 'net' }],
      id: 'synthetic-right-only',
      markers: ['comprovante de balanca'],
    });
    const profile = new Profile();
    const input = extraction([
      page('one'),
      line('Comprovante de balança:'),
      line('Líquido: 50 kg', 0.3),
    ]);

    expect(profile.getMatchScore(input)).toBe(1);
    expect(profile.diagnose(input).candidates).toEqual([]);
  });

  it('does not assume units for a row of entry, exit and net columns', () => {
    const profile = diagnosticScaleTicketProfiles.find(
      ({ layoutId }) => layoutId === 'scale-ticket-entry-exit-columns',
    )!;
    const input = extraction([
      page('one'),
      line('Entrada balança:', 0.1),
      line('Saída balança:', 0.1, 0.5),
      line('Peso manual', 0.2),
      line('Entrada', 0.3),
      line('5.000', 0.3, 0.2),
      line('Saída', 0.3, 0.35),
      line('2.000', 0.3, 0.45),
      line('Líquido', 0.3, 0.55),
      line('3.000', 0.3, 0.7),
    ]);

    expect(profile.getMatchScore(input)).toBe(1);
    expect(profile.diagnose(input)).toMatchObject({
      candidates: [],
      wouldAccept: false,
    });
    expect(profile.diagnose(input).reasonCodes).toContain('UNIT_MISSING');
  });

  it('can register a new definition as an ordinary parser without changing the engine', async () => {
    const layoutId = 'synthetic-registered-ticket';
    const Parser = createScaleTicketProfileParser({
      associations: ['inline'],
      fields: [
        { aliases: ['peso carregado'], role: 'gross' },
        { aliases: ['peso vazio'], role: 'tare' },
        { aliases: ['resultado'], role: 'net' },
      ],
      id: layoutId,
      markers: ['comprovante de balanca'],
    });

    registerParser('scaleTicket', layoutId, Parser);
    const input = extraction([
      page('one'),
      line('Comprovante de balança'),
      line('Peso carregado: 125 kg', 0.2),
      line('Peso vazio: 25 kg', 0.3),
      line('Resultado: 100 kg', 0.4),
    ]);
    const extractor = createDocumentExtractor({
      extractText: () => Promise.resolve(input),
    });
    const result = await extractor.extract(
      { filePath: 'synthetic.jpg' },
      { documentType: 'scaleTicket', layouts: [layoutId] },
    );

    expect(result.data).toMatchObject({
      netWeight: { parsed: { unit: 'kg', value: 100 } },
    });
  });
});
