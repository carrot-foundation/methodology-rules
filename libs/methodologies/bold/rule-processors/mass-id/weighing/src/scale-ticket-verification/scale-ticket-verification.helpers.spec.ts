import type { AdditionalVerification } from '@carrot-fndn/shared/types';

import {
  readScaleTicketWeights,
  ScaleTicketLayout1Parser,
  ScaleTicketToledoGuardianParser,
} from '@carrot-fndn/shared/document-extractor-scale-ticket';
import * as scaleTicketReaders from '@carrot-fndn/shared/document-extractor-scale-ticket';
import {
  stubTextExtractionResult,
  textExtractor,
} from '@carrot-fndn/shared/text-extractor';

import {
  buildScaleTicketVerificationContext,
  verifyScaleTicketNetWeight,
} from './scale-ticket-verification.helpers';

const replay = (lines: string[], confidence?: number) => ({
  blocks: [
    { blockType: 'PAGE', id: 'page' },
    ...lines.map((text, index) => ({
      blockType: 'LINE',
      ...(confidence === undefined ? {} : { confidence }),
      id: String(index),
      text,
    })),
  ],
  rawText: lines.join('\n'),
});
const verify = (layoutIds: string[], expectedNetWeight = 100) =>
  verifyScaleTicketNetWeight({
    config: { 'Layout IDs': layoutIds, 'Verification Type': 'Scale Ticket' },
    expectedNetWeight,
    textExtractorInput: { filePath: 'dummy-path' },
  });

describe('scale-ticket-verification', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should pass when extracted net weight matches the event value', async () => {
    const textExtractorInput = { filePath: 'dummy-path' };
    const expectedNetWeight = 200.25;

    vi.spyOn(textExtractor, 'extractText').mockResolvedValue({
      blocks: [],
      rawText: '',
    } as never);

    vi.spyOn(ScaleTicketLayout1Parser.prototype, 'parse').mockReturnValue({
      data: {
        documentType: 'scaleTicket',
        extractionConfidence: 'high',
        lowConfidenceFields: [],
        netWeight: {
          confidence: 'high',
          parsed: { unit: 'kg', value: expectedNetWeight },
        },
        rawText: '',
      },
      reviewReasons: [],
      reviewRequired: false,
    } as never);

    const result = await verifyScaleTicketNetWeight({
      config: {
        'Layout IDs': ['layout-1'],
        'Verification Type': 'Scale Ticket',
      },
      expectedNetWeight,
      textExtractorInput,
    });

    expect(result.errors).toHaveLength(0);
  });

  it('should return no errors when config verificationType is not scaleTicket', async () => {
    const result = await verifyScaleTicketNetWeight({
      config: {
        'Verification Type': 'otherType',
      } as AdditionalVerification,
      expectedNetWeight: 100,
      textExtractorInput: undefined,
    });

    expect(result.errors).toHaveLength(0);
  });

  it('should return no errors when verificationType is not scaleTicket', async () => {
    const result = await verifyScaleTicketNetWeight({
      config: {
        'Layout IDs': ['layout-1'],
        'Verification Type': 'otherType',
      } as AdditionalVerification,
      expectedNetWeight: 100,
      textExtractorInput: { filePath: 'dummy-path' },
    });

    expect(result.errors).toHaveLength(0);
  });

  it('should return no errors when expected net weight is zero and matches the ticket net weight', async () => {
    const baseConfig: AdditionalVerification = {
      'Layout IDs': ['layout-1'],
      'Verification Type': 'Scale Ticket',
    };

    vi.spyOn(textExtractor, 'extractText').mockResolvedValue({
      blocks: [],
      rawText: '',
    } as never);

    vi.spyOn(ScaleTicketLayout1Parser.prototype, 'parse').mockReturnValue({
      data: {
        documentType: 'scaleTicket',
        extractionConfidence: 'high',
        lowConfidenceFields: [],
        netWeight: { confidence: 'high', parsed: { unit: 'kg', value: 0 } },
        rawText: '',
      },
      reviewReasons: [],
      reviewRequired: false,
    } as never);

    const zeroResult = await verifyScaleTicketNetWeight({
      config: baseConfig,
      expectedNetWeight: 0,
      textExtractorInput: { filePath: 'dummy-path' },
    });

    expect(zeroResult.errors).toHaveLength(0);
  });

  it('should return an error when textract input is missing but config is provided', async () => {
    const result = await verifyScaleTicketNetWeight({
      config: {
        'Layout IDs': ['layout-1'],
        'Verification Type': 'Scale Ticket',
      },
      expectedNetWeight: 100,
      textExtractorInput: undefined,
    });

    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]?.finding).toEqual({
      code: 'weighing.INVALID.SCALE_TICKET_MISSING_SOURCE',
      defaultOwner: 'TO_CONFIRM',
    });
  });

  it('should return an error when layoutIds is missing or empty', async () => {
    const result = await verifyScaleTicketNetWeight({
      config: {
        'Verification Type': 'Scale Ticket',
      } as unknown as {
        'Layout IDs': ['layout-1'];
        'Verification Type': 'Scale Ticket';
      },
      expectedNetWeight: 100,
      textExtractorInput: { filePath: 'dummy-path' },
    });

    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]?.message).toContain('is not supported');
    expect(result.errors[0]?.finding).toEqual({
      code: 'weighing.INVALID.SCALE_TICKET_UNSUPPORTED_LAYOUT',
      defaultOwner: 'CARROT',
    });
  });

  it('should return a mismatch error when ticket net weight differs from event value', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue({
      blocks: [],
      rawText: '',
    } as never);

    vi.spyOn(ScaleTicketLayout1Parser.prototype, 'parse').mockReturnValue({
      data: {
        documentType: 'scaleTicket',
        extractionConfidence: 'high',
        lowConfidenceFields: [],
        netWeight: { confidence: 'high', parsed: { unit: 'kg', value: 50 } },
        rawText: '',
      },
      reviewReasons: [],
      reviewRequired: false,
    } as never);

    const result = await verifyScaleTicketNetWeight({
      config: {
        'Layout IDs': ['layout-1'],
        'Verification Type': 'Scale Ticket',
      },
      expectedNetWeight: 100,
      textExtractorInput: { filePath: 'dummy-path' },
    });

    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]?.message).toContain(
      'does not match the "Event Value"',
    );
    expect(result.errors[0]?.finding).toEqual({
      code: 'weighing.INVALID.SCALE_TICKET_NET_WEIGHT_MISMATCH',
      defaultOwner: 'INTEGRATOR',
    });
  });

  describe('with the layout-1 parser reading the extracted text', () => {
    const scaleTicketConfig: AdditionalVerification = {
      'Layout IDs': ['layout-1'],
      'Verification Type': 'Scale Ticket',
    };

    const legibleLayout1Text = `
      Ticket de pesagem   12345
      Placa Veículo ABC1234
      Pesagem Inicial: 1.000,50 kg
      Pesagem Final: 800,25 kg
      Peso Líquido: 200,25 kg
    `;

    it.each([
      { errorCodes: [], expectedNetWeight: 200.25 },
      {
        errorCodes: ['weighing.INVALID.SCALE_TICKET_NET_WEIGHT_MISMATCH'],
        expectedNetWeight: 150,
      },
    ])(
      'should compare the net weight of a legible ticket against $expectedNetWeight',
      async ({ errorCodes, expectedNetWeight }) => {
        vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
          stubTextExtractionResult(legibleLayout1Text),
        );

        const result = await verifyScaleTicketNetWeight({
          config: scaleTicketConfig,
          expectedNetWeight,
          textExtractorInput: { filePath: 'dummy-path' },
        });

        expect(result.errors.map((error) => error.finding.code)).toEqual(
          errorCodes,
        );
      },
    );

    it.each([
      { crossValidation: undefined, expectedNetWeight: 200.25 },
      {
        crossValidation: { netWeight: { event: 150, extracted: 200.25 } },
        expectedNetWeight: 150,
      },
    ])(
      'should report the compared net weights only on a mismatch against $expectedNetWeight',
      async ({ crossValidation, expectedNetWeight }) => {
        vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
          stubTextExtractionResult(legibleLayout1Text),
        );

        const result = await verifyScaleTicketNetWeight({
          config: scaleTicketConfig,
          expectedNetWeight,
          textExtractorInput: { filePath: 'dummy-path' },
        });

        expect(result.crossValidation).toEqual(crossValidation);
      },
    );

    it('should return a layout not recognized error when no net weight can be read', async () => {
      vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
        stubTextExtractionResult(`
          Controle de entrada
          Material: residuo organico
          Quantidade: 3 cacambas
        `),
      );

      const result = await verifyScaleTicketNetWeight({
        config: scaleTicketConfig,
        expectedNetWeight: 100,
        textExtractorInput: { filePath: 'dummy-path' },
      });

      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]?.message).toContain(
        'does not match a supported layout',
      );
      expect(result.errors[0]?.finding).toEqual({
        code: 'weighing.INVALID.SCALE_TICKET_LAYOUT_NOT_RECOGNIZED',
        defaultOwner: 'INTEGRATOR',
      });
    });
  });

  describe('with several layouts enabled', () => {
    const multiLayoutConfig: AdditionalVerification = {
      'Layout IDs': ['layout-1', 'pesagem-manual', 'toledo-guardian'],
      'Verification Type': 'Scale Ticket',
    };

    it('should compare the net weight of a ticket matching one of the layouts', async () => {
      vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
        stubTextExtractionResult(`
          Ticket de pesagem   12345
          Placa Veículo ABC1234
          Pesagem Inicial: 1.000,50 kg
          Pesagem Final: 800,25 kg
          Peso Líquido: 200,25 kg
        `),
      );

      const result = await verifyScaleTicketNetWeight({
        config: multiLayoutConfig,
        expectedNetWeight: 200.25,
        textExtractorInput: { filePath: 'dummy-path' },
      });

      expect(result.errors).toHaveLength(0);
    });

    it('should return a layout not recognized error when the ticket matches none of the layouts', async () => {
      vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
        stubTextExtractionResult(`
          Controle de entrada
          Material: residuo organico
          Quantidade: 3 cacambas
        `),
      );

      const result = await verifyScaleTicketNetWeight({
        config: multiLayoutConfig,
        expectedNetWeight: 100,
        textExtractorInput: { filePath: 'dummy-path' },
      });

      expect(result.errors.map((error) => error.finding)).toEqual([
        {
          code: 'weighing.INVALID.SCALE_TICKET_LAYOUT_NOT_RECOGNIZED',
          defaultOwner: 'INTEGRATOR',
        },
      ]);
    });

    it('should return an extraction failed error when none of the layouts is supported', async () => {
      vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
        stubTextExtractionResult('Controle de entrada'),
      );

      const result = await verifyScaleTicketNetWeight({
        config: {
          'Layout IDs': ['layout-unsupported', 'layout-unsupported-2'],
          'Verification Type': 'Scale Ticket',
        },
        expectedNetWeight: 100,
        textExtractorInput: { filePath: 'dummy-path' },
      });

      expect(result.errors.map((error) => error.finding)).toEqual([
        {
          code: 'weighing.INVALID.SCALE_TICKET_EXTRACTION_FAILED',
          defaultOwner: 'CARROT',
        },
      ]);
    });
  });

  it('should return an extraction failed error when text extractor throws', async () => {
    vi.spyOn(textExtractor, 'extractText').mockRejectedValue(new Error('boom'));

    const result = await verifyScaleTicketNetWeight({
      config: {
        'Layout IDs': ['layout-1'],
        'Verification Type': 'Scale Ticket',
      },
      expectedNetWeight: 100,
      textExtractorInput: { filePath: 'dummy-path' },
    });

    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]?.message).toContain('could not be processed');
    expect(result.errors[0]?.finding).toEqual({
      code: 'weighing.INVALID.SCALE_TICKET_EXTRACTION_FAILED',
      defaultOwner: 'CARROT',
    });
  });

  it('reports an independently read diagnostic weight without passing an unknown ticket', async () => {
    const lines = [
      'CONTROLE DE RECEBIMENTO',
      'Bruto: 1500 kg',
      'Tara: 500 kg',
      'Líquido: 1000 kg',
    ];
    const extract = vi.spyOn(textExtractor, 'extractText').mockResolvedValue({
      blocks: [
        { blockType: 'PAGE', id: 'page' },
        ...lines.map((text, index) => ({
          blockType: 'LINE',
          confidence: 99,
          id: String(index),
          text,
        })),
      ],
      rawText: lines.join('\n'),
    });

    const result = await verifyScaleTicketNetWeight({
      config: {
        'Layout IDs': ['layout-1'],
        'Verification Type': 'Scale Ticket',
      },
      expectedNetWeight: 1000,
      textExtractorInput: { filePath: 'dummy-path' },
    });

    expect(result.errors.map(({ finding }) => finding.code)).toEqual([
      'weighing.INVALID.SCALE_TICKET_LAYOUT_NOT_RECOGNIZED',
    ]);
    expect(result).toMatchObject({
      scaleTicketRead: {
        candidates: expect.arrayContaining([
          {
            association: 'inline',
            confidence: 99,
            kg: 1000,
            page: 1,
            role: 'net',
            unit: 'kg',
          },
        ]),
        reasonCodes: expect.arrayContaining(['NET_NOT_READ_BY_LAYOUT']),
        state: 'read',
        wouldAccept: true,
      },
    });
    expect(extract).toHaveBeenCalledTimes(1);
  });

  it('preserves a matching low-confidence legacy acceptance and only reports its diagnostic reasons', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
      stubTextExtractionResult('Pré-Entrada\nPeso Liquido\n600 kg'),
    );

    const result = await verifyScaleTicketNetWeight({
      config: {
        'Layout IDs': ['toledo-guardian'],
        'Verification Type': 'Scale Ticket',
      },
      expectedNetWeight: 600,
      textExtractorInput: { filePath: 'dummy-path' },
    });

    expect(result.errors).toEqual([]);
    expect(result).toMatchObject({
      scaleTicketRead: {
        layoutId: 'toledo-guardian',
        reasonCodes: expect.arrayContaining(['LEGACY_NET_READ_UNCERTAIN']),
        wouldReview: true,
      },
    });
    expect(result).not.toHaveProperty('scaleTicketRead.candidates');
  });

  it('keeps the original failure when the sections profile qualifies a net with its declared unit', async () => {
    const ticket = replay(
      [
        'Entrada',
        'Peso (kg): 120',
        'Saída',
        'Peso (kg): 220',
        'Peso líquido: 100',
      ],
      98,
    );
    const extract = vi.spyOn(textExtractor, 'extractText').mockResolvedValue({
      ...ticket,
      blocks: ticket.blocks.map((block, index) => ({
        ...block,
        boundingBox: { height: 0.02, left: 0.1, top: index * 0.1, width: 0.2 },
      })),
    });

    const result = await verify(['layout-1']);

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.finding.code).toBe(
      'weighing.INVALID.SCALE_TICKET_LAYOUT_NOT_RECOGNIZED',
    );
    expect(result.scaleTicketRead?.profiles).toEqual([
      expect.objectContaining({
        candidates: [
          expect.objectContaining({
            kg: 100,
            role: 'net',
            unitSource: 'profile',
          }),
        ],
        layoutId: 'scale-ticket-entry-exit-sections',
        matchesEvent: true,
        wouldAccept: true,
      }),
    ]);
    expect(extract).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      layoutIds: ['scale-ticket-entry-exit-columns'],
      passes: false,
      reason: 'NO_REGISTERED_LAYOUT',
    },
    {
      layoutIds: ['scale-ticket-entry-exit-columns', 'layout-1'],
      passes: true,
      reason: 'LAYOUT_ID_IGNORED',
    },
    {
      layoutIds: ['layout-1', 'scale-ticket-entry-exit-columns'],
      passes: true,
      reason: 'LAYOUT_ID_IGNORED',
    },
  ])(
    'treats experimental IDs as unregistered in $layoutIds',
    async ({ layoutIds, passes, reason }) => {
      vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
        replay(
          [
            'Ticket de pesagem 123',
            'Peso Líquido: 100 kg',
            'Entrada balança',
            'Saída balança',
            'Peso manual',
          ],
          96,
        ),
      );

      const result = await verify(layoutIds);

      expect(result.errors).toHaveLength(passes ? 0 : 1);
      expect(result.scaleTicketRead?.reasonCodes).toContain(reason);
      expect(result.scaleTicketRead?.profiles).toEqual([
        expect.objectContaining({
          layoutId: 'scale-ticket-entry-exit-columns',
          wouldAccept: false,
        }),
      ]);
    },
  );

  it('returns the original success when the independent diagnostic throws', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
      replay(['Ticket de pesagem 123', 'Peso Líquido: 100 kg'], 96),
    );
    vi.spyOn(ScaleTicketLayout1Parser.prototype, 'getMatchScore')
      .mockReturnValueOnce(1)
      .mockImplementation(() => {
        throw new Error('test diagnostic error');
      });

    expect(await verify(['layout-1'])).toEqual({
      errors: [],
      scaleTicketRead: { reasonCodes: ['DIAGNOSTIC_FAILED'] },
    });
  });

  it('reports the legacy score tie without changing the configured selection', async () => {
    vi.spyOn(
      ScaleTicketLayout1Parser.prototype,
      'getMatchScore',
    ).mockReturnValue(1);
    vi.spyOn(
      ScaleTicketToledoGuardianParser.prototype,
      'getMatchScore',
    ).mockReturnValue(1);
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
      replay(['Ticket de pesagem 123', 'Peso Líquido: 100 kg'], 96),
    );

    const result = await verify(['layout-1', 'toledo-guardian']);

    expect(result.errors).toEqual([]);
    expect(result.scaleTicketRead).toMatchObject({
      layoutId: 'layout-1',
      reasonCodes: ['LEGACY_LAYOUT_TIE'],
      wouldReview: true,
    });
  });

  it('publishes neither nonfinite net values nor event comparisons for unusable numbers', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
      replay(
        ['Bruto: 250 kg', 'Tara: 50 kg', 'Líquido: 200 kg'],
        Number.POSITIVE_INFINITY,
      ),
    );
    const result = await verify(['layout-1'], Number.NaN);

    const net = result.scaleTicketRead?.candidates?.find(
      ({ role }) => role === 'net',
    );

    expect(net).toMatchObject({ kg: 200, unit: 'kg' });
    expect(net).not.toHaveProperty('confidence');
    expect(result.scaleTicketRead?.candidates).not.toContainEqual(
      expect.objectContaining({
        confidence: expect.any(Number),
      }),
    );
    expect(result.scaleTicketRead).not.toHaveProperty('matchesEvent');
    const serialized = JSON.stringify(result.scaleTicketRead);

    expect(JSON.parse(serialized)).toStrictEqual(result.scaleTicketRead);
  });

  it('preserves a high-confidence net from an existing layout other than layout-1', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
      stubTextExtractionResult(
        'Pesagem Inicial\n200 kg\n100 kg\nPeso Liquido\n100 kg',
      ),
    );

    expect(await verify(['toledo-guardian'])).toMatchObject({
      errors: [],
      scaleTicketRead: {
        reasonCodes: ['LOW_LAYOUT_MATCH_SCORE'],
        wouldReview: true,
      },
    });
  });

  it('reports all matching experimental profiles without choosing between them', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
      replay(
        [
          'Ticket de pesagem 123',
          'Entrada',
          'Saída',
          'Peso Líquido',
          'Peso Líquido: 100 kg',
          'Entrada balança',
          'Saída balança',
          'Peso manual',
        ],
        96,
      ),
    );

    const result = await verify(['layout-1']);

    expect(result.errors).toEqual([]);
    expect(result.scaleTicketRead?.profiles).toHaveLength(2);
    expect(result.scaleTicketRead?.reasonCodes).toContain(
      'EXPERIMENTAL_LAYOUT_TIE',
    );
  });

  it('flags a legacy acceptance whose matching OCR line has no confidence', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
      replay(['Ticket de pesagem 123', 'Peso Líquido: 100 kg']),
    );

    const result = await verify(['layout-1']);

    expect(result.errors).toEqual([]);
    expect(result.scaleTicketRead?.reasonCodes).toContain(
      'LEGACY_NET_READ_UNCERTAIN',
    );
  });

  it('retains the configured pass and surfaces conflicting weights', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
      replay(
        [
          'Ticket de pesagem 100',
          'Bruto: 300 kg',
          'Tara: 50 kg',
          'Peso Líquido: 100 kg',
        ],
        96,
      ),
    );

    const result = await verify(['layout-1']);

    expect(result.errors).toEqual([]);
    expect(result.scaleTicketRead).toMatchObject({
      reasonCodes: ['WEIGHTS_NOT_RECONCILED'],
      wouldReview: true,
    });
  });

  it.each([
    [300, 50, true],
    [150, 50, false],
    [50, 150, false],
  ])(
    'checks the layout-1 weighing pair %i and %i separately from the legacy pass',
    async (initial, final, wouldReview) => {
      vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
        replay(
          [
            'Ticket de pesagem 100',
            `Pesagem Inicial: ${initial} kg`,
            'Data / Hora: 01/01/2025 09:00',
            `Pesagem Final: ${final} kg`,
            'Peso Líquido: 100 kg',
          ],
          96,
        ),
      );

      const result = await verify(['layout-1']);

      expect(result.errors).toEqual([]);
      expect(result.scaleTicketRead).toMatchObject({
        reasonCodes: wouldReview ? ['WEIGHTS_NOT_RECONCILED'] : [],
        wouldReview,
      });
    },
  );

  it('distinguishes no matching parser from a failed OCR call in a mixed configuration', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
      replay(['Documento de exemplo'], 96),
    );

    const result = await verify(['layout-1', 'unregistered-example']);

    expect(result.errors.map(({ finding }) => finding.code)).toEqual([
      'weighing.INVALID.SCALE_TICKET_EXTRACTION_FAILED',
    ]);
    expect(result.scaleTicketRead?.reasonCodes).toContain(
      'NO_CONFIGURED_LAYOUT_MATCH',
    );
    expect(result.scaleTicketRead?.reasonCodes).not.toContain(
      'EXTRACTION_FAILED',
    );
  });

  it.each([
    { event: 100.1, matchesEvent: true },
    { event: 100, matchesEvent: false },
  ])(
    'reports event comparison at decimal precision for $event without affecting the finding',
    async ({ event, matchesEvent }) => {
      vi.spyOn(textExtractor, 'extractText').mockResolvedValue(
        replay(['Bruto: 150,2 kg', 'Tara: 50 kg', 'Líquido: 100,2 kg'], 96),
      );

      const result = await verify(['layout-1'], event);

      expect(result.errors.map(({ finding }) => finding.code)).toEqual([
        'weighing.INVALID.SCALE_TICKET_LAYOUT_NOT_RECOGNIZED',
      ]);
      expect(result.scaleTicketRead).toMatchObject({
        matchesEvent,
        wouldAccept: true,
      });
    },
  );

  it('rejects private reader extras and non-JSON values before callback serialization', async () => {
    const text = replay(
      ['Bruto: 150 kg', 'Tara: 50 kg', 'Líquido: 100 kg'],
      96,
    );

    vi.spyOn(textExtractor, 'extractText').mockResolvedValue(text);
    const malformed = {
      ...readScaleTicketWeights(text),
      extra: 1n,
      rawText: 'synthetic-only',
    };

    vi.spyOn(scaleTicketReaders, 'readScaleTicketWeights').mockReturnValue(
      malformed,
    );

    const result = await verify(['layout-1']);

    expect(result.errors.map(({ finding }) => finding.code)).toEqual([
      'weighing.INVALID.SCALE_TICKET_LAYOUT_NOT_RECOGNIZED',
    ]);
    expect(result.scaleTicketRead).toEqual({
      reasonCodes: ['DIAGNOSTIC_FAILED'],
    });
    expect(() => JSON.stringify(result)).not.toThrow();
  });

  it('should build a scale ticket verification context', () => {
    const config: AdditionalVerification = {
      'Layout IDs': ['layout-1'],
      'Verification Type': 'Scale Ticket',
    };

    const context = buildScaleTicketVerificationContext({
      config,
      expectedNetWeight: 123,
    });

    expect(context).toEqual({
      config,
      expectedNetWeight: 123,
    });
  });

  it('should build an unsupported layout error message', async () => {
    vi.spyOn(textExtractor, 'extractText').mockResolvedValue({
      blocks: [],
      rawText: '',
    } as never);

    const result = await verifyScaleTicketNetWeight({
      config: {
        'Layout IDs': ['layout-unsupported'],
        'Verification Type': 'Scale Ticket',
      },
      expectedNetWeight: 100,
      textExtractorInput: { filePath: 'dummy-path' },
    });

    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]?.message).toContain('could not be processed');
    expect(result.errors[0]?.finding).toEqual({
      code: 'weighing.INVALID.SCALE_TICKET_EXTRACTION_FAILED',
      defaultOwner: 'CARROT',
    });
  });
});
