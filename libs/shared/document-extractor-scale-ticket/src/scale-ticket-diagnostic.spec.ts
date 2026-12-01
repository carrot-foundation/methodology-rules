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
  it.each([
    ['Bruto', 'gross'],
    ['Tara', 'tare'],
  ])(
    'does not qualify when a later page repeats %s without a value',
    (label, role) => {
      const result = read([
        page('one'),
        line('Bruto: 5000 kg', 0.1),
        line('Tara: 2000 kg', 0.2),
        line('Líquido: 3000 kg', 0.3),
        page('two'),
        line(label),
      ]);

      expect(result.candidates).toContainEqual(
        expect.objectContaining({ role }),
      );
      expect(result.reasonCodes).toContain('AMBIGUOUS_WEIGHT');
      expect(result.wouldAccept).toBe(false);
    },
  );

  it('distinguishes a conflicting value from a visibly blank net field', () => {
    const result = read([
      page('one'),
      line('Líquido: ___', 0.25, 0.1),
      line('102 kg', 0.25, 0.22),
    ]);

    expect(result.state).toBe('ambiguous');
    expect(result.reasonCodes).toContain('AMBIGUOUS_WEIGHT');
    expect(result.reasonCodes).not.toContain('NET_WEIGHT_BLANK');
  });

  it('counts an unsupported-unit net label as competing evidence', () => {
    const result = read([
      page('one'),
      line('Bruto: 5000 kg', 0.1),
      line('Tara: 2000 kg', 0.2),
      line('Líquido: 3000 kg', 0.3),
      line('Líquido (lb): 9999', 0.4),
    ]);

    expect(result.state).toBe('ambiguous');
    expect(result.reasonCodes).toContain('UNIT_CONFLICT');
    expect(result.wouldAccept).toBe(false);
  });

  it('does not pair a number to the right in a nonoverlapping row', () => {
    const number = line('3000', 0.325, 0.22);
    const result = read([
      page('one'),
      line('Bruto: 5000 kg', 0.1),
      line('Tara: 2000 kg', 0.2),
      line('Líquido (kg)', 0.3),
      { ...number, boundingBox: { ...number.boundingBox, height: 0.04 } },
    ]);

    expect(result.candidates.map(({ role }) => role)).toEqual([
      'gross',
      'tare',
    ]);
    expect(result.wouldAccept).toBe(false);
  });

  it.each([
    ['Líquido (kg)', 'Tara: 0 kg', 'ambiguous'],
    ['Tara (kg)', 'Líquido: 4000 kg', 'read'],
  ])(
    'abstains when gross and %s share a value block',
    (otherHeader, otherWeight, state) => {
      const result = read([
        page('one'),
        line('Bruto (kg)', 0.2, 0.1),
        line(otherHeader, 0.2, 0.14),
        line('5000', 0.24, 0.12),
        line(otherWeight, 0.4),
      ]);

      expect(result.state).toBe(state);
      expect(result.reasonCodes).toContain('AMBIGUOUS_WEIGHT');
      expect(result.wouldAccept).toBe(false);
    },
  );

  it('confirms a separate blank marker only when the field is legible and uncontested', () => {
    const header = line('Líquido (kg)', 0.25, 0.1);
    const marker = line('___', 0.25, 0.22);
    const blank = read([page('one'), header, marker]);
    const weak = read([page('one'), header, { ...marker, confidence: 12 }]);
    const competing = read([
      page('one'),
      header,
      marker,
      line('102', 0.25, 0.34),
    ]);

    expect(blank.state).toBe('blank');
    expect(read([line('Líquido: ___')]).state).toBe('blank');
    expect(weak.state).toBe('unobserved');
    expect(weak.reasonCodes).toContain('LOW_OCR_CONFIDENCE');
    expect(competing.state).toBe('ambiguous');
  });

  it('uses the printed unit and rejects unrelated labels', () => {
    const result = read([
      page('one'),
      line('Peso bruto: 1.500,50 kg', 0.1),
      line('Tara: 500,50 kg', 0.2),
      line('Peso líquido: 1,00 t', 0.3),
      line('Peso líquido corrigido: 900 kg', 0.4),
      line('Peso líquido (para faturamento): 900 kg', 0.5),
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

  it('recognizes the printed unit with a space before the colon', () => {
    const result = read([page('one'), line('Líquido (kg) : 100')]);

    expect(result.candidates).toContainEqual(
      expect.objectContaining({ kg: 100, role: 'net', unit: 'kg' }),
    );
  });

  it('does not round distinct printed weights into apparent agreement', () => {
    const result = read([
      page('one'),
      line('Bruto: 8796093022208,001 kg', 0.1),
      line('Tara: 0 kg', 0.2),
      line('Líquido: 8796093022208,002 kg', 0.3),
    ]);

    expect(result.reasonCodes).toContain('INVALID_WEIGHT');
    expect(result.wouldAccept).toBe(false);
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
    expect(result.reasonCodes).not.toContain('NET_WEIGHT_NOT_OBSERVED');
    expect(result.state).toBe('ambiguous');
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

  it('distinguishes an explicit blank marker from an unobserved value', () => {
    const blank = read([page('one'), line('Líquido: ---')]);
    const uncertain = read([
      page('one'),
      line('Líquido', 0.2),
      line('Ilegível', 0.24),
    ]);
    const weakMarker = read([page('one'), line('Líquido: ---', 0.1, 0.1, 20)]);
    const invalidMarker = read([
      page('one'),
      line('Líquido: ---', 0.1, 0.1, Number.POSITIVE_INFINITY),
    ]);

    expect(blank.state).toBe('blank');
    expect(blank.reasonCodes).toContain('NET_WEIGHT_BLANK');
    expect(uncertain.state).toBe('unobserved');
    expect(weakMarker.state).toBe('unobserved');
    expect(invalidMarker.state).toBe('unobserved');
  });

  it.each([
    [
      line('Líquido (kg)', 0.4),
      line('Pedido', 0.4, 0.2),
      line('100', 0.4, 0.32),
    ],
    [
      line('Líquido (kg)', 0.4),
      line('Peso líquido corrigido', 0.43),
      line('100', 0.46),
    ],
  ])(
    'does not cross another printed field to bind its value',
    (...netLines) => {
      const result = read([
        page('one'),
        line('Bruto: 150 kg', 0.2),
        line('Tara: 50 kg', 0.3),
        ...netLines,
      ]);

      expect(result.candidates.map(({ role }) => role)).toEqual([
        'gross',
        'tare',
      ]);
      expect(result.wouldAccept).toBe(false);
    },
  );

  it('does not qualify an unrelated trio just because its arithmetic reconciles', () => {
    const result = read([
      page('one'),
      line('Carga A', 0.1),
      line('Bruto: 150 kg', 0.2),
      line('Carga B', 0.3),
      line('Tara: 50 kg', 0.4),
      line('Líquido: 100 kg', 0.5),
    ]);

    expect(result.reasonCodes).toContain('WEIGHING_GROUP_UNCLEAR');
    expect(result.wouldAccept).toBe(false);
  });

  it.each([
    [page('two'), line('Líquido: ---', 0.6)],
    [line('Líquido: ilegível', 0.6)],
  ])(
    'does not ignore another printed net field without a legible weight',
    (...extraLines) => {
      const result = read([
        page('one'),
        line('Bruto: 150 kg', 0.2),
        line('Tara: 50 kg', 0.3),
        line('Líquido: 100 kg', 0.4),
        ...extraLines,
      ]);

      expect(result.state).toBe('ambiguous');
      expect(result.reasonCodes).toContain('AMBIGUOUS_WEIGHT');
      expect(result.wouldAccept).toBe(false);
    },
  );

  it('abstains from assigning a locale to English weights with ambiguous comma separators', () => {
    const result = read([
      page('one'),
      line('Gross weight: 5,000 kg', 0.2),
      line('Tare weight: 2,000 kg', 0.3),
      line('Net weight: 3,000 kg', 0.4),
    ]);

    expect(result.reasonCodes).toContain('AMBIGUOUS_NUMBER');
    expect(result.wouldAccept).toBe(false);
  });

  it('does not let valid label confidence mask an invalid value confidence', () => {
    const result = read([
      page('one'),
      line('Líquido (kg)', 0.4),
      line('100', 0.4, 0.23, Number.POSITIVE_INFINITY),
    ]);

    expect(result.candidates).toContainEqual({
      association: 'right',
      kg: 100,
      page: 1,
      role: 'net',
      unit: 'kg',
    });
    expect(result.reasonCodes).toContain('LOW_OCR_CONFIDENCE');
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

  it.each([
    ['1.200', '2.200'],
    ['2.200', '1.200'],
    ['0', '1.000'],
  ])(
    'qualifies the section net from %s then %s without asserting gross or tare',
    (entry, exit) => {
      const weights = new Map([
        ['1.000 kg', '1.000'],
        ['1.200', exit],
        ['2.200', entry],
      ]);
      const document = extraction([
        page('one'),
        ...sectionLines.map((block) => ({
          ...block,
          text: weights.get(block.text) ?? block.text,
        })),
      ]);

      expect(sectionProfile.diagnose(document)).toMatchObject({
        candidates: [
          { kg: 1000, role: 'net', unit: 'kg', unitSource: 'profile' },
        ],
        reasonCodes: [],
        state: 'read',
        wouldAccept: true,
      });
    },
  );

  it.each([
    ['1 t', 'UNIT_CONFLICT'],
    ['1.001', 'WEIGHTS_NOT_RECONCILED'],
  ])(
    'abstains from a section net of %s despite a declared unit',
    (net, reason) => {
      const document = extraction([
        page('one'),
        ...sectionLines.map((block) =>
          block.text === '1.000 kg' ? { ...block, text: net } : block,
        ),
      ]);

      expect(sectionProfile.diagnose(document).reasonCodes).toContain(reason);
      expect(sectionProfile.parse(document).data.netWeight).toBeUndefined();
    },
  );

  it('uses the same sections boundaries with an inline net and reports an explicit blank without a weight', () => {
    const body = sectionLines.slice(0, 6);
    const inline = extraction([
      page('one'),
      ...body,
      line('Peso líquido: 1000 kg', 0.34),
    ]);
    const blank = extraction([
      page('one'),
      ...body,
      line('Peso líquido: ---', 0.34),
    ]);

    expect(sectionProfile.getMatchScore(inline)).toBe(1);
    expect(sectionProfile.parse(inline).data.netWeight?.parsed.value).toBe(
      1000,
    );
    expect(sectionProfile.parse(blank).data).toMatchObject({
      blankFields: ['netWeight'],
    });
    expect(sectionProfile.parse(blank).data).not.toHaveProperty('netWeight');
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

  it('does not qualify from unreliable section headings or location-unknown duplicates', () => {
    const lowConfidence = extraction([
      page('one'),
      ...sectionLines.map((entry) =>
        entry.text === 'Saída' ? { ...entry, confidence: 4 } : entry,
      ),
    ]);
    const duplicate = extraction([
      page('one'),
      ...sectionLines,
      { blockType: 'LINE', id: 'unboxed', text: 'Saída' },
    ]);

    expect(sectionProfile.diagnose(lowConfidence).reasonCodes).toContain(
      'LOW_OCR_CONFIDENCE',
    );
    expect(sectionProfile.diagnose(lowConfidence).wouldAccept).toBe(false);
    expect(sectionProfile.diagnose(duplicate).wouldAccept).toBe(false);
  });

  it('requires unique bounded headings and valid confidence for all evidence', () => {
    const duplicate = extraction([
      page('one'),
      ...sectionLines,
      line('Entrada', 0.13),
    ]);
    const missingConfidence = extraction([
      page('one'),
      ...sectionLines.map((entry) =>
        entry.text === 'Saída' || entry.text === '2.200'
          ? { ...entry, confidence: Number.NaN }
          : entry,
      ),
    ]);

    expect(sectionProfile.diagnose(duplicate).reasonCodes).toContain(
      'WEIGHINGS_MISSING',
    );
    expect(sectionProfile.diagnose(missingConfidence).reasonCodes).toContain(
      'LOW_OCR_CONFIDENCE',
    );
    expect(sectionProfile.diagnose(missingConfidence).wouldAccept).toBe(false);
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

  it('qualifies only a complete aligned row under the layout heading', () => {
    const profile = diagnosticScaleTicketProfiles.find(
      ({ layoutId }) => layoutId === 'scale-ticket-entry-exit-columns',
    )!;
    const markers = [
      line('Entrada balança', 0.1),
      line('Saída balança', 0.1, 0.5),
      line('Peso manual', 0.2),
    ];
    const table = extraction([
      page('one'),
      ...markers,
      line('Entrada (kg)', 0.3, 0.1),
      line('5.000', 0.34, 0.1),
      line('Saída (kg)', 0.3, 0.35),
      line('2.000', 0.343, 0.35),
      line('Líquido (kg)', 0.3, 0.6),
      line('3.000', 0.34, 0.6),
    ]);
    const unrelated = extraction([
      page('one'),
      ...markers,
      line('Entrada: 150 kg', 0.45),
      line('Saída: 50 kg', 0.55),
      line('Líquido: 100 kg', 0.65),
    ]);

    expect(profile.diagnose(table)).toMatchObject({
      state: 'read',
      wouldAccept: true,
    });
    const blankTable = extraction(
      table.blocks.map((block) =>
        block.text === '3.000' ? { ...block, text: '---' } : block,
      ),
    );

    expect(profile.diagnose(blankTable)).toMatchObject({
      reasonCodes: ['NET_WEIGHT_BLANK'],
      state: 'blank',
      wouldAccept: false,
    });
    expect(profile.diagnose(unrelated).reasonCodes).toContain(
      'LAYOUT_SECTION_UNVERIFIED',
    );
    expect(profile.diagnose(unrelated).wouldAccept).toBe(false);
    const duplicateTitle = extraction([
      ...table.blocks,
      line('Peso manual', 0.22, 0.2),
    ]);

    expect(profile.diagnose(duplicateTitle).reasonCodes).toContain(
      'LAYOUT_SECTION_UNVERIFIED',
    );
    const weakMarkers = extraction(
      table.blocks.map((block) =>
        block.text === 'Entrada balança' || block.text === 'Saída balança'
          ? { ...block, confidence: 4 }
          : block,
      ),
    );

    expect(profile.getMatchScore(weakMarkers)).toBe(1);
    expect(profile.diagnose(weakMarkers)).toMatchObject({
      candidates: [],
      wouldAccept: false,
    });
    expect(profile.diagnose(weakMarkers).reasonCodes).toContain(
      'LOW_OCR_CONFIDENCE',
    );
  });

  it.each([
    ['values from different rows', [0.325, 0.35, 0.375], []],
    [
      'a later section',
      [0.34, 0.34, 0.34],
      [line('Resumo de outro carregamento', 0.25)],
    ],
    [
      'a section between the label and value rows',
      [0.34, 0.34, 0.34],
      [line('2. Resumo de outro carregamento', 0.325, 0.75)],
    ],
    [
      'an unlocated repeated title',
      [0.34, 0.34, 0.34],
      [{ blockType: 'LINE', id: 'unboxed-title', text: 'Peso manual' }],
    ],
    [
      'an unlocated duplicate label',
      [0.34, 0.34, 0.34],
      [{ blockType: 'LINE', id: 'unboxed-label', text: 'Líquido' }],
    ],
  ] as const)('abstains from a table with %s', (_case, offsets, extra) => {
    const profile = diagnosticScaleTicketProfiles.find(
      ({ layoutId }) => layoutId === 'scale-ticket-entry-exit-columns',
    )!;
    const input = extraction([
      page('one'),
      line('Entrada balança', 0.1),
      line('Saída balança', 0.1, 0.5),
      line('Peso manual', 0.2),
      ...extra,
      line('Entrada (kg)', 0.3, 0.1),
      line('150', offsets[0], 0.1),
      line('Saída (kg)', 0.3, 0.35),
      line('50', offsets[1], 0.35),
      line('Líquido (kg)', 0.3, 0.6),
      line('100', offsets[2], 0.6),
    ]);

    const reading = profile.diagnose(input);

    expect(reading).toMatchObject({
      candidates: [],
      state: 'unobserved',
      wouldAccept: false,
    });
    expect(reading.reasonCodes).toContain('LAYOUT_SECTION_UNVERIFIED');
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
