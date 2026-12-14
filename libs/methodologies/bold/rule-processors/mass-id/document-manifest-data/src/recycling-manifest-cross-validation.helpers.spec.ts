import type {
  BaseExtractedData,
  ExtractionOutput,
} from '@carrot-fndn/shared/document-extractor';
import type { BoldDocumentEvent } from '@carrot-fndn/shared/methodologies/bold/types';

import { createExtractedEntityWithAddress } from '@carrot-fndn/shared/document-extractor';
import {
  CdfCustom1Parser,
  type CdfExtractedData,
  CdfSinfatParser,
  CdfSinirParser,
} from '@carrot-fndn/shared/document-extractor-recycling-manifest';
import { stubDocumentEvent } from '@carrot-fndn/shared/methodologies/bold/testing';
import { stubTextExtractionResult } from '@carrot-fndn/shared/text-extractor';
import { ApprovedExceptionSchema } from '@carrot-fndn/shared/types';

import type { CdfCrossValidation } from './document-manifest-data.result-content.types';

import {
  stubEntity,
  stubEntityWithAddress,
} from './cross-validation/cross-validation.stubs';
import {
  type CdfCrossValidationEventData,
  collectMtrDocumentNumbers,
  validateCdfExtractedData,
} from './recycling-manifest-cross-validation.helpers';

const baseCdfData = {
  documentNumber: {
    confidence: 'high' as const,
    parsed: 'CDF-001',
    rawMatch: 'CDF-001',
  },
  documentType: 'recyclingManifest' as const,
  generator: stubEntityWithAddress(
    'Generator Co',
    '11.111.111/0001-11',
    'Rua das Flores 123',
    'Sao Paulo',
    'SP',
  ),
  issueDate: {
    confidence: 'high' as const,
    parsed: '2024-01-01',
    rawMatch: '01/01/2024',
  },
  recycler: stubEntity('Recycler Corp', '33.333.333/0001-33'),
  wasteEntries: {
    confidence: 'high' as const,
    parsed: [{ code: '190812', description: 'Lodos de tratamento' }],
    rawMatch: '190812 - Lodos de tratamento',
  },
};

const STUB_BR_ADDRESS = { countryCode: 'BR', countryState: 'SP' };

const createExtractionResult = (
  data: Omit<Partial<CdfExtractedData>, 'issueDate'> & {
    issueDate?: CdfExtractedData['issueDate'];
  },
  layoutId?: string,
): ExtractionOutput<BaseExtractedData> =>
  ({
    data: {
      ...baseCdfData,
      extractionConfidence: 'high',
      ...data,
    },
    layoutId,
    reviewReasons: [],
    reviewRequired: false,
  }) as unknown as ExtractionOutput<BaseExtractedData>;

const makeWeighingEvent = (value: number): BoldDocumentEvent =>
  ({ value }) as unknown as BoldDocumentEvent;

const makeEventWithClassification = (
  code?: string,
  description?: string,
  externalCreatedAt?: string,
): BoldDocumentEvent =>
  ({
    address: STUB_BR_ADDRESS,
    externalCreatedAt,
    metadata: {
      attributes: [
        ...(code === undefined
          ? []
          : [
              {
                isPublic: true,
                name: 'Local Waste Classification ID',
                value: code,
              },
            ]),
        ...(description === undefined
          ? []
          : [
              {
                isPublic: true,
                name: 'Local Waste Classification Description',
                value: description,
              },
            ]),
      ],
    },
  }) as unknown as BoldDocumentEvent;

describe('recycling-manifest-cross-validation.helpers', () => {
  describe('validateCdfExtractedData', () => {
    const baseEventData: CdfCrossValidationEventData = {
      attachment: undefined,
      documentNumber: 'CDF-001',
      documentType: 'CDF',
      dropOffEvent: undefined,
      eventAddressId: 'addr-1',
      eventValue: 100,
      exemptionJustification: undefined,
      hasWrongLabelAttachment: false,
      issueDateAttribute: undefined,
      manifestType: 'cdf',
      mtrDocumentNumbers: [],
      pickUpEvent: undefined,
      recyclerCountryCode: 'BR',
      recyclerEvent: undefined,
      wasteGeneratorEvent: undefined,
      weighingEvents: [],
    };

    it.each([
      {
        event: 'CDF-001',
        extracted: 'CDF-001/2024',
        match: true,
        scenario: 'the suffix is the extracted issue year',
      },
      {
        event: 'CDF-001',
        extracted: 'CDF-001/ABCD',
        match: false,
        scenario: 'the suffix is not a year',
      },
      {
        event: 'CDF-001',
        extracted: 'CDF-001/2025',
        match: false,
        scenario: 'the suffix matches only the declared issue year',
      },
      {
        event: 'CDF-001',
        extracted: 'CDF-001/24',
        match: false,
        scenario: 'the suffix has two digits',
      },
      {
        event: 'CDF-001/2024',
        extracted: 'CDF-001',
        match: false,
        scenario: 'only the declared number has the year',
      },
      {
        event: 'CDF-001',
        extracted: 'CDF-002/2024',
        match: false,
        scenario: 'the document number has different digits',
      },
    ])(
      'should compare CDF numbers when $scenario',
      ({ event, extracted, match }) => {
        const result = validateCdfExtractedData(
          createExtractionResult({
            documentNumber: {
              confidence: 'high',
              parsed: extracted,
              rawMatch: extracted,
            },
            issueDate: {
              confidence: 'high',
              parsed: '01/01/2024',
              rawMatch: '01/01/2024',
            },
          }),
          {
            ...baseEventData,
            documentNumber: event,
            issueDateAttribute: {
              isPublic: false,
              name: 'Issue Date',
              value: '2025-01-01T12:00:00.000Z',
            },
          },
        );

        expect(
          (result.crossValidation as CdfCrossValidation).documentNumber.isMatch,
        ).toBe(match);
        expect(
          result.failReasons?.some(
            (reason) => reason.code === 'DOCUMENT_NUMBER_MISMATCH',
          ) ?? false,
        ).toBe(!match);
        expect(result.failReasons?.map(({ code }) => code)).toContain(
          'ISSUE_DATE_MISMATCH',
        );
      },
    );

    describe.each([
      {
        alterationDate: '07/01/2025',
        issueDateLine: 'Cidade Modelo, 01/01/2024',
        layout: 'SINIR',
        otherDateLine: 'Período: 20/12/2023 a 31/12/2023',
        parser: new CdfSinirParser(),
      },
      {
        alterationDate: '07/01/2025',
        issueDateLine: 'Cidade Modelo, 01/01/2024',
        layout: 'SINFAT',
        otherDateLine: 'Período: 20/12/2023 até 31/12/2023',
        parser: new CdfSinfatParser(),
      },
      {
        alterationDate: '07 de Janeiro de 2025',
        issueDateLine: 'Cidade Modelo, 01 de Janeiro de 2024',
        layout: 'custom CDF',
        otherDateLine: 'Cadastro na Cetesb em 20 de Dezembro de 2023',
        parser: new CdfCustom1Parser(),
      },
    ])(
      '$layout alteration dates',
      ({ alterationDate, issueDateLine, otherDateLine, parser }) => {
        const alterationLine = `CDF Alterado em: ${alterationDate}`;

        it.each([
          {
            lines: [alterationLine, issueDateLine],
            scenario: 'alteration first',
          },
          { lines: [issueDateLine, alterationLine], scenario: 'issue first' },
          {
            lines: [alterationLine, otherDateLine, issueDateLine],
            scenario: 'another date between alteration and issue',
          },
        ])('should use the printed issue date with $scenario', ({ lines }) => {
          const extraction = parser.parse(
            stubTextExtractionResult(
              ['CDF 54321/2024', 'Declaração', ...lines].join('\n'),
            ),
          );
          const result = validateCdfExtractedData(extraction, {
            ...baseEventData,
            documentNumber: '54321',
            issueDateAttribute: {
              isPublic: false,
              name: 'Issue Date',
              value: '2024-01-01T12:00:00.000Z',
            },
          });

          expect(extraction.data.issueDate?.parsed).toBe('01/01/2024');
          expect(
            (result.crossValidation as CdfCrossValidation).documentNumber
              .isMatch,
          ).toBe(true);
          expect(result.failReasons ?? []).toHaveLength(0);
        });

        it('should report a real issue date mismatch when the event matches the alteration date', () => {
          const extraction = parser.parse(
            stubTextExtractionResult(
              [
                'CDF 54321/2024',
                'Declaração',
                alterationLine,
                issueDateLine,
              ].join('\n'),
            ),
          );
          const result = validateCdfExtractedData(extraction, {
            ...baseEventData,
            documentNumber: '54321/2024',
            issueDateAttribute: {
              isPublic: false,
              name: 'Issue Date',
              value: '2025-01-07T12:00:00.000Z',
            },
          });

          expect(result.failReasons?.map(({ code }) => code) ?? []).toContain(
            'ISSUE_DATE_MISMATCH',
          );
        });

        it.each([
          {
            date: '2025-01-07',
            lines: [alterationLine],
            scenario: 'only the alteration date',
          },
          {
            date: '2023-12-20',
            lines: [alterationLine, otherDateLine],
            scenario: 'an alteration date and an unrelated date',
          },
        ])('should require review with $scenario', ({ date, lines }) => {
          const extraction = parser.parse(
            stubTextExtractionResult(
              [`CDF 54321/${date.slice(0, 4)}`, 'Declaração', ...lines].join(
                '\n',
              ),
            ),
          );
          const result = validateCdfExtractedData(extraction, {
            ...baseEventData,
            documentNumber: '54321',
            issueDateAttribute: {
              isPublic: false,
              name: 'Issue Date',
              value: `${date}T12:00:00.000Z`,
            },
          });

          expect(extraction.data.issueDate).toBeUndefined();
          expect(
            (result.crossValidation as CdfCrossValidation).issueDate.extracted,
          ).toBeNull();
          expect(result.reviewReasons?.map(({ code }) => code)).toContain(
            'FIELD_NOT_EXTRACTED',
          );
          expect(result.failReasons?.map(({ code }) => code) ?? []).toContain(
            'DOCUMENT_NUMBER_MISMATCH',
          );
        });
      },
    );

    describe.each([
      {
        layout: 'SINIR',
        parser: new CdfSinirParser(),
        printedDate: 'Declaração\n01/01/2024',
      },
      {
        layout: 'SINFAT',
        parser: new CdfSinfatParser(),
        printedDate: 'Declaração\n01/01/2024',
      },
      {
        layout: 'custom CDF',
        parser: new CdfCustom1Parser(),
        printedDate: 'Cidade Modelo, 01 de Janeiro de 2024',
      },
    ])('$layout extraction', ({ parser, printedDate }) => {
      it.each([
        {
          appendToDate: '',
          event: '73101',
          printedNumber: '73101/20247',
          scenario: 'the printed number has a continuation',
        },
        {
          appendToDate: '',
          event: '73101',
          printedNumber: '73101/2024 /7',
          scenario: 'the printed number has a spaced slash continuation',
        },
        {
          appendToDate: '',
          event: '73101',
          printedNumber: '73101/2024\u00A0/7',
          scenario:
            'the printed number has a nonbreaking space before the slash',
        },
        {
          appendToDate: '',
          event: '73101',
          printedNumber: '73101/2024\n/7',
          scenario: 'the printed number has a wrapped slash continuation',
        },
        {
          appendToDate: '',
          event: '73101',
          printedNumber: '73101/2024.\n/7',
          scenario: 'punctuation precedes the wrapped slash continuation',
        },
        {
          appendToDate: '',
          event: '73101/20247',
          printedNumber: '73101/20247',
          scenario: 'the declared number has the continuation',
        },
        {
          appendToDate: '7',
          event: '73101',
          printedNumber: '73101/2024',
          scenario: 'the printed issue year has a fifth digit',
        },
      ])(
        'should report the number mismatch when $scenario',
        ({ appendToDate, event, printedNumber }) => {
          const extraction = parser.parse(
            stubTextExtractionResult(
              `CDF ${printedNumber}\n${printedDate}${appendToDate}`,
            ),
          );
          const result = validateCdfExtractedData(extraction, {
            ...baseEventData,
            documentNumber: event,
          });

          expect(
            result.failReasons?.find(
              ({ code }) => code === 'DOCUMENT_NUMBER_MISMATCH',
            )?.comparedFields,
          ).toEqual([{ event, extracted: '73101/2024', field: 'value' }]);
        },
      );

      it.each([
        '+01',
        '-01',
        '−01',
        '101',
        '99/01',
        '99//01',
        '99/\n01',
        'ID01',
        'ID-01',
        '31.01',
        '31..01',
        '31:01',
      ])(
        'should report the mismatch when the printed issue day is %s',
        (printedDay) => {
          const extraction = parser.parse(
            stubTextExtractionResult(
              `CDF 73101/2024\n${printedDate.replace('01', printedDay)}`,
            ),
          );
          const result = validateCdfExtractedData(extraction, {
            ...baseEventData,
            documentNumber: '73101',
          });

          expect(result.failReasons?.map(({ code }) => code)).toContain(
            'DOCUMENT_NUMBER_MISMATCH',
          );
        },
      );

      it.each([
        { closer: ').', documentNumber: '73101', opener: '(' },
        { closer: ').', documentNumber: '73101/2024', opener: '(' },
        { closer: '”', documentNumber: '73101', opener: '“' },
      ])(
        'should match declared $documentNumber when $closer follows the printed number',
        ({ closer, documentNumber, opener }) => {
          const punctuatedDate = printedDate.replace(
            /01[\s\S]*$/,
            `${opener}$&${closer}`,
          );
          const extraction = parser.parse(
            stubTextExtractionResult(
              `${opener}CDF 73101/2024${closer}\n${punctuatedDate}`,
            ),
          );
          const result = validateCdfExtractedData(extraction, {
            ...baseEventData,
            documentNumber,
          });

          expect(result.failReasons ?? []).toHaveLength(0);
        },
      );
    });

    it('should find the custom CDF number after an unrelated address number', () => {
      const extraction = new CdfCustom1Parser().parse(
        stubTextExtractionResult('Rua Modelo Nº 90/A\nCDF 73101/2024'),
      );
      const result = validateCdfExtractedData(extraction, {
        ...baseEventData,
        documentNumber: '73101/2024',
      });

      expect(extraction.data.documentNumber?.parsed).toBe('73101/2024');
      expect(result.failReasons ?? []).toHaveLength(0);
    });

    it.each([
      { issueDate: undefined, scenario: 'missing' },
      {
        issueDate: { ...baseCdfData.issueDate, confidence: 'low' as const },
        scenario: 'low confidence',
      },
      {
        issueDate: { confidence: 'high' as const, parsed: '31/02/2024' },
        scenario: 'invalid',
      },
    ])(
      'should report the number mismatch when the extracted issue date is $scenario',
      ({ issueDate }) => {
        const result = validateCdfExtractedData(
          createExtractionResult({
            documentNumber: {
              confidence: 'high',
              parsed: 'CDF-001/2024',
              rawMatch: 'CDF-001/2024',
            },
            issueDate,
          }),
          baseEventData,
        );

        expect(result.failReasons?.map(({ code }) => code)).toContain(
          'DOCUMENT_NUMBER_MISMATCH',
        );
      },
    );

    it.each([
      {
        enabled: true,
        event: 'CDF-001',
        extracted: 'CDF-001/2025',
        match: true,
      },
      {
        enabled: false,
        event: 'CDF-001',
        extracted: 'CDF-001/2025',
        match: false,
      },
      {
        enabled: true,
        event: 'CDF-001',
        expiry: '2000-01-01',
        extracted: 'CDF-001/2025',
        match: false,
      },
      {
        enabled: true,
        event: 'CDF-001/2025',
        extracted: 'CDF-001/2025',
        match: true,
      },
      {
        enabled: true,
        event: 'CDF-001',
        extracted: 'CDF-001/25',
        match: false,
      },
      {
        enabled: true,
        event: 'CDF-001',
        extracted: 'CDF-001-2025',
        match: false,
      },
      {
        enabled: true,
        event: 'CDF-001',
        extracted: 'CDF-001/2025 ',
        match: false,
      },
      {
        enabled: true,
        event: 'CDF-001',
        extracted: 'CDF-002/2025',
        match: false,
      },
      {
        enabled: true,
        event: 'CDF-001/2025',
        extracted: 'CDF-001',
        match: false,
      },
    ])(
      'should compare $event to $extracted with exception enabled=$enabled expiry=$expiry',
      ({ enabled, event, expiry, extracted, match }) => {
        const exception = ApprovedExceptionSchema.parse({
          'Attribute Location': {
            Asset: { Category: 'MassID' },
            Event: 'Recycling Manifest',
          },
          'Attribute Name': 'Document Number',
          'Exception Type': 'Document Number Without Year Suffix',
          Reason: 'Fictional integration omits the year',
          ...(expiry && { 'Valid Until': expiry }),
        });
        const result = validateCdfExtractedData(
          createExtractionResult({
            documentNumber: {
              confidence: 'high',
              parsed: extracted,
              rawMatch: extracted,
            },
          }),
          {
            ...baseEventData,
            approvedExceptions: enabled ? [exception] : [],
            documentNumber: event,
          },
        );

        expect(
          (result.crossValidation as CdfCrossValidation).documentNumber.isMatch,
        ).toBe(match);
        expect(
          result.failReasons?.some(
            (reason) => reason.code === 'DOCUMENT_NUMBER_MISMATCH',
          ) ?? false,
        ).toBe(!match);
      },
    );

    it('should cross-validate the other fields when one key field has low confidence', () => {
      const extractionResult = createExtractionResult({
        documentNumber: {
          confidence: 'high',
          parsed: 'CDF-999' as never,
          rawMatch: 'CDF-999',
        },
        extractionConfidence: 'low' as never,
        recycler: {
          ...stubEntity('Recycler Corp', '33.333.333/0001-33'),
          taxId: {
            confidence: 'low',
            parsed: '00.000.000/0000-00',
            rawMatch: '00.000.000/0000-00',
          },
        },
      });

      const result = validateCdfExtractedData(extractionResult, {
        ...baseEventData,
        recyclerEvent: {
          participant: { name: 'Recycler Corp', taxId: '33333333000133' },
        } as unknown as BoldDocumentEvent,
      });

      expect(result.failReasons?.map((reason) => reason.code)).toEqual([
        'DOCUMENT_NUMBER_MISMATCH',
      ]);
      expect(result.reviewReasons ?? []).toHaveLength(0);
    });

    it.each(['AC', 'BR-AC'])(
      'matches the issue date near midnight in %s',
      (countryState) => {
        const result = validateCdfExtractedData(createExtractionResult({}), {
          ...baseEventData,
          issueDateAttribute: {
            isPublic: false,
            name: 'Issue Date',
            value: '2024-01-02T03:30:00Z',
          },
          recyclerEvent: stubDocumentEvent({
            address: { countryCode: 'BR', countryState },
          }),
        });

        expect(
          (result.crossValidation as CdfCrossValidation).issueDate.isMatch,
        ).toBe(true);
      },
    );

    it('should skip cross-validation when no field was read with high confidence', () => {
      const lowField = { confidence: 'low' as const, parsed: '' as never };
      const extractionResult = createExtractionResult({
        documentNumber: lowField,
        extractionConfidence: 'low' as never,
        generator: createExtractedEntityWithAddress(undefined),
        issueDate: lowField,
        recycler: createExtractedEntityWithAddress(undefined),
        wasteEntries: { confidence: 'low', parsed: [] },
      });

      const result = validateCdfExtractedData(extractionResult, baseEventData);

      expect(result.reviewRequired).toBe(true);
      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewReasons).toHaveLength(1);
      expect(result.reviewReasons?.[0]?.code).toBe(
        'DOCUMENT_EXTRACTION_CONFIDENCE_LOW',
      );
      expect(result.reviewReasons?.[0]?.description).toContain('low');
    });

    it('should return no issues when all data matches', () => {
      const extractionResult = createExtractionResult({});

      const result = validateCdfExtractedData(extractionResult, baseEventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });

    it.each([false, true])(
      'should fail when issue date does not match with exemption=%s',
      (exempt) => {
        const extractionResult = createExtractionResult({
          issueDate: {
            confidence: 'high',
            parsed: '2024-01-02',
            rawMatch: '02/01/2024',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          approvedExceptions: exempt
            ? [
                ApprovedExceptionSchema.parse({
                  'Attribute Location': {
                    Asset: { Category: 'MassID' },
                    Event: 'Recycling Manifest',
                  },
                  'Attribute Name': 'Issue Date',
                  'Exception Type': 'Exemption for Mandatory Attribute',
                  Reason: 'Fictional issue date exemption',
                }),
              ]
            : [],
          issueDateAttribute: {
            isPublic: false,
            name: 'Issue Date',
            value: '2024-01-01T12:00:00.000Z',
          },
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages.length).toBeGreaterThan(0);
        expect(result.failReasons?.[0]?.description).toContain('Issue Date');
      },
    );

    it('should default recyclerCountryCode to BR when undefined', () => {
      const extractionResult = createExtractionResult({});

      const eventData: CdfCrossValidationEventData = {
        ...baseEventData,
        recyclerCountryCode: undefined,
      };

      const result = validateCdfExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
    });

    describe('recycler validation', () => {
      it('should not produce review reason when recycler name does not match (informational only)', () => {
        const extractionResult = createExtractionResult({
          recycler: stubEntity(
            'COMPLETELY DIFFERENT COMPANY',
            '33.333.333/0001-33',
          ),
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          recyclerEvent: {
            participant: { name: 'Recycler Corp', taxId: '33.333.333/0001-33' },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(false);
        const cdfResult = result.crossValidation as
          | CdfCrossValidation
          | undefined;

        expect(cdfResult?.recycler?.nameSimilarity).toBeDefined();
      });

      it('should fail when recycler tax ID does not match with high confidence', () => {
        const extractionResult = createExtractionResult({
          recycler: stubEntity('Recycler Corp', '99.999.999/0001-99'),
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          recyclerEvent: {
            participant: { name: 'Recycler Corp', taxId: '33.333.333/0001-33' },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(1);
        expect(result.failMessages[0]).toContain('recycler tax ID');
        expect(result.failReasons?.[0]?.comparedFields).toEqual([
          expect.objectContaining({
            event: '33.333.333/0001-33',
            extracted: '99.999.999/0001-99',
            field: 'taxId',
          }),
        ]);
      });
    });

    describe('generator validation', () => {
      it('should not produce review reason when generator name does not match (informational only)', () => {
        const extractionResult = createExtractionResult({
          generator: stubEntityWithAddress(
            'COMPLETELY DIFFERENT GENERATOR',
            '11.111.111/0001-11',
            'Rua das Flores 123',
            'Sao Paulo',
            'SP',
          ),
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          wasteGeneratorEvent: {
            participant: {
              name: 'Generator Co',
              taxId: '11.111.111/0001-11',
            },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(false);

        const cdfResult = result.crossValidation as
          | CdfCrossValidation
          | undefined;

        expect(cdfResult?.generator?.nameSimilarity).toBeDefined();
      });

      it('should fail when generator tax ID does not match', () => {
        const extractionResult = createExtractionResult({
          generator: stubEntityWithAddress(
            'Generator Co',
            '99.999.999/0001-99',
            'Rua das Flores 123',
            'Sao Paulo',
            'SP',
          ),
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          wasteGeneratorEvent: {
            participant: {
              name: 'Generator Co',
              taxId: '11.111.111/0001-11',
            },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(1);
        expect(result.failMessages[0]).toContain('generator tax ID');
      });

      it('should set reviewRequired when generator address does not match', () => {
        const extractionResult = createExtractionResult({
          generator: stubEntityWithAddress(
            'Rua Completamente Diferente 999',
            '11.111.111/0001-11',
            'Rio de Janeiro',
            'RJ',
            'high',
          ),
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          wasteGeneratorEvent: {
            address: {
              city: 'Curitiba',
              countryState: 'PR',
              number: '100',
              street: 'Av Brasil',
            },
            participant: {
              name: 'Generator Co',
              taxId: '11.111.111/0001-11',
            },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();

        const addressReason = result.reviewReasons?.find((r) =>
          r.description.includes('generator address'),
        );

        expect(addressReason).toBeDefined();
      });

      it('should not review the generator address when the event writes the state name the document prints as a code', () => {
        const extractionResult = createExtractionResult({
          generator: stubEntityWithAddress(
            'Fictional Co',
            '11.111.111/0001-11',
            'Rua Ipe, 10, Centro',
            'Ita',
            'RS',
          ),
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          wasteGeneratorEvent: {
            address: {
              city: 'Ita',
              countryCode: 'BR',
              countryState: 'Rio Grande do Sul',
              number: '10',
              street: 'Rua Ipe',
            },
            participant: {
              name: 'Fictional Co',
              taxId: '11.111.111/0001-11',
            },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(
          result.reviewReasons?.find((r) =>
            r.description.includes('generator address'),
          ),
        ).toBeUndefined();
      });
    });

    describe('drop-off date within CDF period', () => {
      it('should return no issues when drop-off date is within period', () => {
        const extractionResult = createExtractionResult({
          processingPeriod: {
            confidence: 'high',
            parsed: '01/01/2024 ate 31/01/2024',
            rawMatch: '01/01/2024 ate 31/01/2024',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          dropOffEvent: {
            address: STUB_BR_ADDRESS,
            externalCreatedAt: '2024-01-15',
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should fail when drop-off date is outside period (high confidence)', () => {
        const extractionResult = createExtractionResult({
          processingPeriod: {
            confidence: 'high',
            parsed: '01/01/2024 ate 31/01/2024',
            rawMatch: '01/01/2024 ate 31/01/2024',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          dropOffEvent: {
            address: STUB_BR_ADDRESS,
            externalCreatedAt: '2024-03-15',
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages.length).toBeGreaterThan(0);
        expect(result.failMessages[0]).toContain('Drop-off event date');
      });

      it('should set reviewRequired when drop-off date is outside period (low confidence)', () => {
        const extractionResult = createExtractionResult({
          processingPeriod: {
            confidence: 'low',
            parsed: '01/01/2024 ate 31/01/2024',
            rawMatch: '01/01/2024 ate 31/01/2024',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          dropOffEvent: {
            address: STUB_BR_ADDRESS,
            externalCreatedAt: '2024-03-15',
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.description).toContain(
          'Drop-off event date',
        );
      });
    });

    describe('MTR number cross-reference', () => {
      it('should return no issues when MTR number is found in CDF transport manifests', () => {
        const extractionResult = createExtractionResult({
          transportManifests: {
            confidence: 'high',
            parsed: ['MTR-001', 'MTR-002'],
            rawMatch: 'MTR-001, MTR-002',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          mtrDocumentNumbers: ['MTR-001'],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should set reviewRequired when MTR number is not found in CDF', () => {
        const extractionResult = createExtractionResult({
          transportManifests: {
            confidence: 'high',
            parsed: ['MTR-999'],
            rawMatch: 'MTR-999',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          mtrDocumentNumbers: ['MTR-001'],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.description).toContain('MTR-001');
        expect(result.reviewReasons?.[0]?.description).toContain('not found');
        expect(result.reviewReasons?.[0]?.comparedFields).toEqual([
          expect.objectContaining({
            event: 'MTR-001',
            extracted: 'MTR-999',
            field: 'mtrNumber',
          }),
        ]);
      });

      it('should skip when no MTR document numbers', () => {
        const extractionResult = createExtractionResult({
          transportManifests: {
            confidence: 'high',
            parsed: ['MTR-001'],
            rawMatch: 'MTR-001',
          },
        });

        const result = validateCdfExtractedData(
          extractionResult,
          baseEventData,
        );

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should skip waste type validation when layout does not support it', () => {
        const extractionResult = createExtractionResult(
          {
            wasteEntries: {
              confidence: 'high',
              parsed: [{ code: '020101', description: 'Lodos da lavagem' }],
              rawMatch: '020101-Lodos da lavagem',
            },
          },
          'cdf-custom-1',
        );

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento biologico',
          ),
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should skip MTR cross-reference when layout does not support transport manifests', () => {
        const extractionResult = createExtractionResult(
          { transportManifests: undefined as never },
          'cdf-custom-1',
        );

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          mtrDocumentNumbers: ['MTR-001'],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should set reviewRequired when no transport manifests extracted but MTR numbers exist', () => {
        const extractionResult = createExtractionResult({
          transportManifests: undefined as never,
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          mtrDocumentNumbers: ['MTR-001'],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('transport manifest numbers'),
          ),
        ).toBe(true);
      });
    });

    describe('waste type validation', () => {
      it('should not flag when waste type matches by code and description', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [{ code: '190812', description: 'Lodos de tratamento' }],
            rawMatch: '190812-Lodos de tratamento',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should match with description-only when no code on either side', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [{ description: 'Plastico' }],
            rawMatch: 'Plastico',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(undefined, 'Plastico'),
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should skip validation when event has no waste classification', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [{ code: '190812', description: 'Lodos' }],
            rawMatch: '190812-Lodos',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(),
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should set reviewRequired when all waste entries have no meaningful code or description and confidence is high', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [{ description: '', quantity: 100, unit: 'kg' }],
            rawMatch: '100kg',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.code).toBe('FIELD_NOT_EXTRACTED');
      });

      it('should set reviewRequired when all waste entries have no meaningful code or description and confidence is low', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'low',
            parsed: [{ description: '', quantity: 100, unit: 'kg' }],
            rawMatch: '100kg',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.code).toBe('FIELD_NOT_EXTRACTED');
      });

      it('should return review reason when a differing code was read with low confidence', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'low',
            parsed: [{ code: '020101', description: 'Lodos da lavagem' }],
            rawMatch: '020101-Lodos da lavagem',
          },
        });

        const result = validateCdfExtractedData(extractionResult, {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento biologico',
          ),
        });

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewReasons?.[0]?.code).toBe(
          'RECYCLING_MANIFEST_WASTE_TYPE_MISMATCH',
        );
      });

      it('should fail when a confidently read waste code differs', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [{ code: '020101', description: 'Lodos da lavagem' }],
            rawMatch: '020101-Lodos da lavagem',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento biologico',
          ),
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(false);
        expect(result.failReasons?.[0]?.code).toBe(
          'RECYCLING_MANIFEST_WASTE_TYPE_MISMATCH',
        );
        expect(result.failReasons?.[0]?.description).toContain('waste types');
        expect(result.failReasons?.[0]?.comparedFields).toEqual([
          expect.objectContaining({
            field: 'wasteType',
          }),
        ]);
      });
    });

    describe('waste quantity validation', () => {
      it('should return no issues when extracted weight >= weighing weight', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              {
                code: '190812',
                description: 'Lodos de tratamento',
                quantity: 1200,
                unit: 'kg',
              },
            ],
            rawMatch: '190812-Lodos de tratamento',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should set reviewRequired when unit is volumetric (m³) and weighing exists', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              {
                code: '190812',
                description: 'Lodos de tratamento',
                quantity: 5,
                unit: 'm³',
              },
            ],
            rawMatch: '190812-Lodos de tratamento',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(true);
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste quantity'),
          ),
        ).toBe(true);
      });

      it('should return no issues when no weighing events with valid value', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              {
                code: '190812',
                description: 'Lodos de tratamento',
                quantity: 500,
                unit: 'kg',
              },
            ],
            rawMatch: '190812-Lodos de tratamento',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should return review reason when exceeding 10% threshold', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              {
                code: '190812',
                description: 'Lodos de tratamento',
                quantity: 500,
                unit: 'kg',
              },
            ],
            rawMatch: '190812-Lodos de tratamento',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.description).toContain(
          'waste quantity',
        );
        expect(result.reviewReasons?.[0]?.description).toContain(
          'recycling manifest',
        );
        expect(result.reviewReasons?.[0]?.comparedFields).toEqual([
          expect.objectContaining({
            event: '1000 kg',
            extracted: '500 kg',
            field: 'wasteQuantity',
          }),
        ]);
      });

      it('should show "kg" in review reason when unit is undefined and discrepancy exceeds threshold', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              {
                code: '190812',
                description: 'Lodos de tratamento',
                quantity: 500,
              },
            ],
            rawMatch: '190812-Lodos de tratamento',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.description).toContain('500 kg');
      });

      it('should return review reason with description-only mismatch for CDF events', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [{ description: 'Plastico reciclado' }],
            rawMatch: 'Plastico reciclado',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            undefined,
            'Metal ferroso totalmente diferente',
          ),
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.description).toContain(
          'Metal ferroso totalmente diferente',
        );
      });
    });

    describe('waste quantity fallback to total weight', () => {
      it('should return no issues when no waste entries and no weighing events', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: undefined as never,
        });

        const result = validateCdfExtractedData(
          extractionResult,
          baseEventData,
        );

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should report no quantity issue when total weight >= weighing weight (fallback path)', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              {
                code: '999999',
                description: 'Non matching waste',
                quantity: 1000,
                unit: 'kg',
              },
            ],
            rawMatch: '999999-Non matching waste',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(800)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failReasons).toEqual([
          expect.objectContaining({
            code: 'RECYCLING_MANIFEST_WASTE_TYPE_MISMATCH',
          }),
        ]);
        expect(result.reviewRequired).toBe(false);
      });

      it('should return review reason when weighing exceeds total weight (fallback path)', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              {
                code: '999999',
                description: 'Non matching waste',
                quantity: 500,
                unit: 'kg',
              },
            ],
            rawMatch: '999999-Non matching waste',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste quantity'),
          ),
        ).toBe(true);
      });

      it('should return review reason when no entries have valid quantities and weighing exists', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [{ description: 'Lodos' }],
            rawMatch: 'Lodos',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste quantity'),
          ),
        ).toBe(true);
      });

      it('should return review reason when all entries have volumetric units and weighing exists', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [{ description: 'Lodos', quantity: 5, unit: 'm³' }],
            rawMatch: 'Lodos',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste quantity'),
          ),
        ).toBe(true);
      });

      it('should correctly sum multiple entries for fallback comparison', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              { description: 'Lodos A', quantity: 1, unit: 't' },
              { description: 'Lodos B', quantity: 500, unit: 'kg' },
            ],
            rawMatch: 'Lodos',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1400)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        // 1 ton = 1000 kg + 500 kg = 1500 kg total; 1400 <= 1500 → no issues
        expect(result.failMessages).toHaveLength(0);
      });

      it('should not flag a weighing far below a CDF quantity that can cover several deliveries', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              {
                code: '190812',
                description: 'Lodos',
                quantity: 1000,
                unit: 'kg',
              },
            ],
            rawMatch: '190812-Lodos',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(200)],
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste quantity'),
          ) ?? false,
        ).toBe(false);
      });
    });

    describe('pass message generation', () => {
      it('should build pass message using extracted total when waste entries have quantities', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: {
            confidence: 'high',
            parsed: [
              {
                code: '190812',
                description: 'Lodos',
                quantity: 1000,
                unit: 'kg',
              },
            ],
            rawMatch: '190812-Lodos',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          documentNumber: undefined,
          documentType: undefined,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(false);
        expect(result.failMessages).toHaveLength(0);
        expect(result.passMessage).toBeDefined();
      });
    });

    describe('full integration', () => {
      it('should combine all validations', () => {
        const extractionResult = createExtractionResult({
          processingPeriod: {
            confidence: 'high',
            parsed: '01/01/2024 ate 31/01/2024',
            rawMatch: '01/01/2024 ate 31/01/2024',
          },
          recycler: stubEntity(
            'COMPLETELY DIFFERENT RECYCLER',
            '99.999.999/0001-99',
          ),
          transportManifests: {
            confidence: 'high',
            parsed: ['MTR-999'],
            rawMatch: 'MTR-999',
          },
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          dropOffEvent: {
            address: STUB_BR_ADDRESS,
            externalCreatedAt: '2024-03-15',
          } as unknown as BoldDocumentEvent,
          mtrDocumentNumbers: ['MTR-001'],
          recyclerEvent: {
            participant: { name: 'Recycler Corp', taxId: '33.333.333/0001-33' },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.failMessages.length).toBeGreaterThan(0);
        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(result.reviewReasons!.length).toBeGreaterThan(0);
      });
    });

    describe('not-extracted field detection', () => {
      it('should set reviewRequired when recycler is not extracted but recyclerEvent exists', () => {
        const extractionResult = createExtractionResult({
          recycler: undefined as never,
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          recyclerEvent: {
            participant: {
              name: 'Recycler Corp',
              taxId: '33.333.333/0001-33',
            },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('recycler name'),
          ),
        ).toBe(true);
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('recycler tax ID'),
          ),
        ).toBe(true);
      });

      it('should set reviewRequired when waste entries not extracted but pickUpEvent exists', () => {
        const extractionResult = createExtractionResult({
          wasteEntries: undefined as never,
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makeEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste type entries'),
          ),
        ).toBe(true);
      });

      it('should set reviewRequired when processing period not extracted but dropOffEvent has date', () => {
        const extractionResult = createExtractionResult({
          processingPeriod: undefined as never,
        });

        const eventData: CdfCrossValidationEventData = {
          ...baseEventData,
          dropOffEvent: {
            address: STUB_BR_ADDRESS,
            externalCreatedAt: '2024-01-15',
          } as unknown as BoldDocumentEvent,
        };

        const result = validateCdfExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('processing period'),
          ),
        ).toBe(true);
      });

      it('should not flag not-extracted when both extracted and event data are undefined', () => {
        const extractionResult = createExtractionResult({
          recycler: undefined as never,
        });

        const result = validateCdfExtractedData(
          extractionResult,
          baseEventData,
        );

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });
    });
  });

  describe('collectMtrDocumentNumbers', () => {
    it('should collect MTR document numbers from events', () => {
      const events = [
        { documentNumber: 'MTR-001', documentType: 'MTR' },
        { documentNumber: 'CDF-001', documentType: 'CDF' },
        { documentNumber: 'MTR-002', documentType: 'MTR' },
      ] as never[];

      const result = collectMtrDocumentNumbers(events);

      expect(result).toEqual(['MTR-001', 'MTR-002']);
    });

    it('should return empty array when no MTR events', () => {
      const events = [
        { documentNumber: 'CDF-001', documentType: 'CDF' },
      ] as never[];

      const result = collectMtrDocumentNumbers(events);

      expect(result).toEqual([]);
    });

    it('should filter out empty document numbers', () => {
      const events = [
        { documentNumber: '', documentType: 'MTR' },
        { documentNumber: undefined, documentType: 'MTR' },
        { documentNumber: 'MTR-003', documentType: 'MTR' },
      ] as never[];

      const result = collectMtrDocumentNumbers(events);

      expect(result).toEqual(['MTR-003']);
    });
  });
});
