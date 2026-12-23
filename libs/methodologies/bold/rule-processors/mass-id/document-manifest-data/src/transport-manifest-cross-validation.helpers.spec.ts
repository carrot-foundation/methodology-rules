import type {
  BaseExtractedData,
  ExtractionOutput,
} from '@carrot-fndn/shared/document-extractor';
import type { MtrExtractedData } from '@carrot-fndn/shared/document-extractor-transport-manifest';
import type { BoldDocumentEvent } from '@carrot-fndn/shared/methodologies/bold/types';

import { createExtractedEntityWithAddress } from '@carrot-fndn/shared/document-extractor';
import { createExtractedWasteTypeEntry } from '@carrot-fndn/shared/document-extractor-transport-manifest';
import { stubDocumentEvent } from '@carrot-fndn/shared/methodologies/bold/testing';

import type { MtrCrossValidation } from './document-manifest-data.result-content.types';

import { matchWasteTypeEntry, normalizeQuantityToKg } from './cross-validation';
import {
  stubMtrEntity as stubEntity,
  stubMtrEntityWithHighAddress as stubEntityWithHighAddress,
} from './cross-validation/cross-validation.stubs';
import {
  type MtrCrossValidationEventData,
  validateMtrExtractedData,
} from './transport-manifest-cross-validation.helpers';

const baseMtrData = {
  documentNumber: {
    confidence: 'high' as const,
    parsed: '12345',
    rawMatch: '12345',
  },
  documentType: 'transportManifest' as const,
  generator: stubEntity('Generator Co', '11.111.111/0001-11'),
  hauler: stubEntity('Hauler Co', '22.222.222/0001-22'),
  issueDate: {
    confidence: 'high' as const,
    parsed: '2024-01-01',
    rawMatch: '01/01/2024',
  },
  receiver: stubEntity('Receiver Co', '33.333.333/0001-33'),
  vehiclePlate: {
    confidence: 'high' as const,
    parsed: 'ABC1234',
    rawMatch: 'ABC1234',
  },
  wasteTypes: [
    createExtractedWasteTypeEntry({
      code: '190812',
      description: 'Lodos de tratamento',
    }),
  ],
};

const createExtractionResult = (
  data: Partial<MtrExtractedData>,
): ExtractionOutput<BaseExtractedData> =>
  ({
    data: {
      ...baseMtrData,
      extractionConfidence: 'high',
      ...data,
    },
    reviewReasons: [],
    reviewRequired: false,
  }) as unknown as ExtractionOutput<BaseExtractedData>;

const makeWeighingEvent = (value: number): BoldDocumentEvent =>
  ({ value }) as unknown as BoldDocumentEvent;

const STUB_BR_ADDRESS = { countryCode: 'BR', countryState: 'SP' };

const makePickUpEventWithClassification = (
  code?: string,
  description?: string,
): BoldDocumentEvent =>
  ({
    address: STUB_BR_ADDRESS,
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

describe('transport-manifest-cross-validation.helpers', () => {
  describe('validateMtrExtractedData', () => {
    const baseEventData: MtrCrossValidationEventData = {
      attachment: undefined,
      documentNumber: '12345',
      documentType: 'MTR',
      dropOffEvent: undefined,
      eventAddressId: 'addr-1',
      eventValue: 100,
      exemptionJustification: undefined,
      hasWrongLabelAttachment: false,
      haulerEvent: undefined,
      issueDateAttribute: undefined,
      manifestType: 'mtr',
      pickUpEvent: undefined,
      recyclerCountryCode: 'BR',
      recyclerEvent: undefined,
      wasteGeneratorEvent: undefined,
      weighingEvents: [],
    };

    it.each([
      ['AC', '2024-01-02T03:30:00Z'],
      ['BR-AC', '2024-01-02T03:30:00Z'],
      ['AC', '2024-01-02T03:00:00.000001Z'],
    ])(
      'matches the issue date near midnight in %s for %s',
      (countryState, value) => {
        const result = validateMtrExtractedData(createExtractionResult({}), {
          ...baseEventData,
          issueDateAttribute: {
            isPublic: false,
            name: 'Issue Date',
            value,
          },
          recyclerEvent: stubDocumentEvent({
            address: { countryCode: 'BR', countryState },
          }),
        });

        expect(
          (result.crossValidation as MtrCrossValidation).issueDate.isMatch,
        ).toBe(true);
      },
    );

    it.each([
      '2024-01-02T03:00:00Z',
      '2024-01-02T03:00:00.000Z',
      '2024-01-02T03:00:00.000000Z',
      '2024-01-01T22:00:00-05:00',
      '2024-01-02T00:00-03:00',
      '2024-01-02T03:00:00z',
      '2024-01-02',
      '2024-01-02 00:00:00',
    ])('preserves the declared date %s for a recycler in Acre', (value) => {
      const result = validateMtrExtractedData(
        createExtractionResult({
          issueDate: {
            confidence: 'high',
            parsed: '2024-01-02',
            rawMatch: '02/01/2024',
          },
        }),
        {
          ...baseEventData,
          issueDateAttribute: { isPublic: false, name: 'Issue Date', value },
          recyclerEvent: stubDocumentEvent({
            address: { countryCode: 'BR', countryState: 'AC' },
          }),
        },
      );

      expect(
        (result.crossValidation as MtrCrossValidation).issueDate,
      ).toMatchObject({
        event: value,
        eventLocalDate: '2024-01-02',
        isMatch: true,
      });
    });

    it('should skip cross-validation when no field was read with high confidence', () => {
      const lowField = { confidence: 'low' as const, parsed: '' as never };
      const extractionResult = createExtractionResult({
        documentNumber: lowField,
        extractionConfidence: 'low' as never,
        generator: createExtractedEntityWithAddress(undefined),
        hauler: createExtractedEntityWithAddress(undefined),
        issueDate: lowField,
        receiver: createExtractedEntityWithAddress(undefined),
        vehiclePlate: lowField,
        wasteTypes: [],
      });

      const result = validateMtrExtractedData(extractionResult, baseEventData);

      expect(result.reviewRequired).toBe(true);
      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewReasons).toHaveLength(1);
      expect(result.reviewReasons?.[0]?.code).toBe(
        'DOCUMENT_EXTRACTION_CONFIDENCE_LOW',
      );
      expect(result.reviewReasons?.[0]?.description).toContain('low');
    });

    it('should cross-validate the other fields when one key field has low confidence', () => {
      const extractionResult = createExtractionResult({
        documentNumber: {
          confidence: 'high',
          parsed: '99999' as never,
          rawMatch: '99999',
        },
        extractionConfidence: 'low' as never,
        generator: {
          ...stubEntity('Generator Co', '11.111.111/0001-11'),
          taxId: {
            confidence: 'low',
            parsed: '00.000.000/0000-00',
            rawMatch: '00.000.000/0000-00',
          },
        },
      });

      const result = validateMtrExtractedData(extractionResult, {
        ...baseEventData,
        wasteGeneratorEvent: {
          participant: { name: 'Generator Co', taxId: '11111111000111' },
        } as unknown as BoldDocumentEvent,
      });

      expect(result.failReasons?.map((reason) => reason.code)).toEqual([
        'DOCUMENT_NUMBER_MISMATCH',
      ]);
      expect(result.reviewReasons ?? []).toHaveLength(0);
    });

    it('should set reviewRequired when vehicle plate does not match with high confidence', () => {
      const extractionResult = createExtractionResult({
        vehiclePlate: {
          confidence: 'high',
          parsed: 'ABC1234',
          rawMatch: 'ABC1234',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          metadata: {
            attributes: [
              {
                isPublic: true,
                name: 'Vehicle License Plate',
                value: 'XYZ9876',
              },
            ],
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons).toBeDefined();
      expect(result.reviewReasons?.[0]?.description).toContain('vehicle plate');
      expect(result.reviewReasons?.[0]?.description).not.toContain('ABC1234');
      expect(result.reviewReasons?.[0]?.description).not.toContain('XYZ9876');
      expect(result.reviewReasons?.[0]?.comparedFields).toEqual([
        expect.objectContaining({
          event: 'XYZ9876',
          extracted: 'ABC1234',
          field: 'value',
        }),
      ]);
    });

    it('should skip vehicle plate validation when extracted plate has low confidence and a parsed value', () => {
      const extractionResult = createExtractionResult({
        vehiclePlate: {
          confidence: 'low',
          parsed: 'ABC1234',
          rawMatch: 'ABC1234',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          metadata: {
            attributes: [
              {
                isPublic: true,
                name: 'Vehicle License Plate',
                value: 'XYZ9876',
              },
            ],
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });

    it('should skip vehicle plate validation when extracted plate has low confidence', () => {
      const extractionResult = createExtractionResult({
        vehiclePlate: {
          confidence: 'low',
          parsed: '',
          rawMatch: '',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          metadata: {
            attributes: [
              {
                isPublic: true,
                name: 'Vehicle License Plate',
                value: 'XYZ9876',
              },
            ],
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });

    it('should skip vehicle plate validation when pickUpEvent is missing', () => {
      const extractionResult = createExtractionResult({
        vehiclePlate: {
          confidence: 'high',
          parsed: 'ABC1234',
          rawMatch: 'ABC1234',
        },
      });

      const result = validateMtrExtractedData(extractionResult, baseEventData);

      expect(result.failMessages).toHaveLength(0);
    });

    it('should not produce review reason when receiver name does not match (informational only)', () => {
      const extractionResult = createExtractionResult({
        receiver: {
          address: { confidence: 'low', parsed: '' as never },
          city: { confidence: 'low', parsed: '' as never },
          name: {
            confidence: 'high',
            parsed: 'COMPLETELY DIFFERENT COMPANY' as never,
            rawMatch: 'some raw text',
          },
          state: { confidence: 'low', parsed: '' as never },
          taxId: {
            confidence: 'high',
            parsed: '12.345.678/0001-90' as never,
            rawMatch: 'some raw text',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerEvent: {
          participant: {
            name: 'Original Recycler Corp',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(
        result.reviewReasons?.some((r) =>
          r.description.includes('receiver name'),
        ),
      ).toBeFalsy();
      const mtrResult = result.crossValidation as
        | MtrCrossValidation
        | undefined;

      expect(mtrResult?.receiver?.nameSimilarity).toBeDefined();
      expect(result.failMessages).toHaveLength(0);
    });

    it('should not produce review reason when generator name does not match (informational only)', () => {
      const extractionResult = createExtractionResult({
        generator: {
          address: { confidence: 'low', parsed: '' as never },
          city: { confidence: 'low', parsed: '' as never },
          name: {
            confidence: 'high',
            parsed: 'COMPLETELY DIFFERENT GENERATOR' as never,
            rawMatch: 'some raw text',
          },
          state: { confidence: 'low', parsed: '' as never },
          taxId: {
            confidence: 'high',
            parsed: '12.345.678/0001-90' as never,
            rawMatch: 'some raw text',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        wasteGeneratorEvent: {
          participant: {
            name: 'Original Generator Corp',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(
        result.reviewReasons?.some((r) =>
          r.description.includes('generator name'),
        ),
      ).toBeFalsy();
      const mtrResult = result.crossValidation as
        | MtrCrossValidation
        | undefined;

      expect(mtrResult?.generator?.nameSimilarity).toBeDefined();
      expect(result.failMessages).toHaveLength(0);
    });

    it('should not produce review reason when hauler name does not match (informational only)', () => {
      const extractionResult = createExtractionResult({
        hauler: {
          address: { confidence: 'low', parsed: '' as never },
          city: { confidence: 'low', parsed: '' as never },
          name: {
            confidence: 'high',
            parsed: 'COMPLETELY DIFFERENT HAULER' as never,
            rawMatch: 'some raw text',
          },
          state: { confidence: 'low', parsed: '' as never },
          taxId: {
            confidence: 'high',
            parsed: '12.345.678/0001-90' as never,
            rawMatch: 'some raw text',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        haulerEvent: {
          participant: {
            name: 'Original Hauler Corp',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(
        result.reviewReasons?.some((r) =>
          r.description.includes('hauler name'),
        ),
      ).toBeFalsy();
      const mtrResult = result.crossValidation as
        | MtrCrossValidation
        | undefined;

      expect(mtrResult?.hauler?.nameSimilarity).toBeDefined();
      expect(result.failMessages).toHaveLength(0);
    });

    it('should fail when hauler tax ID does not match with high confidence', () => {
      const extractionResult = createExtractionResult({
        hauler: {
          address: { confidence: 'low', parsed: '' as never },
          city: { confidence: 'low', parsed: '' as never },
          name: {
            confidence: 'high',
            parsed: 'Hauler Co' as never,
            rawMatch: 'some raw text',
          },
          state: { confidence: 'low', parsed: '' as never },
          taxId: {
            confidence: 'high',
            parsed: '99.999.999/0001-99' as never,
            rawMatch: 'some raw text',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        haulerEvent: {
          participant: {
            name: 'Hauler Co',
            taxId: '22.222.222/0001-22',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(1);
      expect(result.failMessages[0]).toContain('hauler tax ID');
      expect(result.failReasons?.[0]?.comparedFields).toEqual([
        expect.objectContaining({
          event: '22.222.222/0001-22',
          extracted: '99.999.999/0001-99',
          field: 'taxId',
        }),
      ]);
    });

    it('should fail when receiver tax ID does not match with high confidence', () => {
      const extractionResult = createExtractionResult({
        receiver: {
          address: { confidence: 'low', parsed: '' as never },
          city: { confidence: 'low', parsed: '' as never },
          name: {
            confidence: 'high',
            parsed: 'Receiver Co' as never,
            rawMatch: 'some raw text',
          },
          state: { confidence: 'low', parsed: '' as never },
          taxId: {
            confidence: 'high',
            parsed: '99.999.999/0001-99' as never,
            rawMatch: 'some raw text',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerEvent: {
          participant: {
            name: 'Receiver Co',
            taxId: '11.111.111/0001-11',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(1);
      expect(result.failMessages[0]).toContain('receiver tax ID');
      expect(result.failReasons?.[0]?.comparedFields).toEqual([
        expect.objectContaining({
          event: '11.111.111/0001-11',
          extracted: '99.999.999/0001-99',
          field: 'taxId',
        }),
      ]);
    });

    it('should not fail when tax IDs match after normalization', () => {
      const extractionResult = createExtractionResult({
        receiver: {
          address: { confidence: 'low', parsed: '' as never },
          city: { confidence: 'low', parsed: '' as never },
          name: {
            confidence: 'high',
            parsed: 'Receiver Co' as never,
            rawMatch: 'some raw text',
          },
          state: { confidence: 'low', parsed: '' as never },
          taxId: {
            confidence: 'high',
            parsed: '11111111000111' as never,
            rawMatch: 'some raw text',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerEvent: {
          participant: {
            name: 'Receiver Co',
            taxId: '11.111.111/0001-11',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
    });

    it('should skip tax ID validation when confidence is not high', () => {
      const extractionResult = createExtractionResult({
        receiver: {
          address: { confidence: 'low', parsed: '' as never },
          city: { confidence: 'low', parsed: '' as never },
          name: {
            confidence: 'low',
            parsed: 'Receiver Co' as never,
            rawMatch: 'some raw text',
          },
          state: { confidence: 'low', parsed: '' as never },
          taxId: {
            confidence: 'low',
            parsed: '99.999.999/0001-99' as never,
            rawMatch: 'some raw text',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerEvent: {
          participant: {
            name: 'Receiver Co',
            taxId: '11.111.111/0001-11',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
    });

    it('should skip entity name validation when confidence is not high', () => {
      const extractionResult = createExtractionResult({
        receiver: {
          address: { confidence: 'low', parsed: '' as never },
          city: { confidence: 'low', parsed: '' as never },
          name: {
            confidence: 'low',
            parsed: 'Different Company' as never,
            rawMatch: 'some raw text',
          },
          state: { confidence: 'low', parsed: '' as never },
          taxId: {
            confidence: 'low',
            parsed: '12.345.678/0001-90' as never,
            rawMatch: 'some raw text',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerEvent: {
          participant: {
            name: 'Original Recycler Corp',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.reviewRequired).toBe(false);
      expect(result.failMessages).toHaveLength(0);
    });

    it('should not flag when entity names match', () => {
      const extractionResult = createExtractionResult({
        receiver: {
          address: { confidence: 'low', parsed: '' as never },
          city: { confidence: 'low', parsed: '' as never },
          name: {
            confidence: 'high',
            parsed: 'Recycler Corp' as never,
            rawMatch: 'some raw text',
          },
          state: { confidence: 'low', parsed: '' as never },
          taxId: {
            confidence: 'high',
            parsed: '12.345.678/0001-90' as never,
            rawMatch: 'some raw text',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerEvent: {
          participant: {
            name: 'Recycler Corp',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.reviewRequired).toBe(false);
      expect(result.failMessages).toHaveLength(0);
    });

    it.each([
      { eventDate: '2024-01-08', expected: 'observation', signedDiff: 7 },
      { eventDate: '2024-01-07', expected: 'review', signedDiff: 8 },
      { eventDate: '2023-11-16', expected: 'review', signedDiff: 60 },
      { eventDate: '2024-01-14', expected: 'observation', signedDiff: 1 },
      { eventDate: '2024-01-15', expected: 'none', signedDiff: 0 },
      { eventDate: '2024-01-16', expected: 'observation', signedDiff: -1 },
      { eventDate: '2024-01-22', expected: 'observation', signedDiff: -7 },
      { eventDate: '2024-01-23', expected: 'fail', signedDiff: -8 },
      { eventDate: '2024-03-15', expected: 'fail', signedDiff: -60 },
    ])(
      'should return $expected when the MTR transport date is $signedDiff day(s) from Pick-up',
      ({ eventDate, expected, signedDiff }) => {
        const extractionResult = createExtractionResult({
          transportDate: {
            confidence: 'high',
            parsed: '15/01/2024' as never,
            rawMatch: 'Data de Transporte: 15/01/2024',
          },
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: {
            address: STUB_BR_ADDRESS,
            externalCreatedAt: eventDate,
          } as unknown as BoldDocumentEvent,
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(
          (result.crossValidation as MtrCrossValidation).transportDate.daysDiff,
        ).toBe(Math.abs(signedDiff));
        expect(
          result.failMessages.some((message) =>
            message.includes('transport date'),
          ),
        ).toBe(expected === 'fail');
        expect(result.reviewRequired).toBe(expected === 'review');
        expect(result.observations?.map(({ code }) => code) ?? []).toEqual(
          expected === 'observation' ? ['TRANSPORT_DATE_WITHIN_TOLERANCE'] : [],
        );
      },
    );

    it.each([
      { eventDate: '2024-01-05', expected: 'observation', signedDiff: 10 },
      { eventDate: '2024-01-04', expected: 'review', signedDiff: 11 },
      { eventDate: '2023-11-16', expected: 'review', signedDiff: 60 },
      { eventDate: '2024-01-15', expected: 'none', signedDiff: 0 },
      { eventDate: '2024-01-16', expected: 'observation', signedDiff: -1 },
      { eventDate: '2024-01-17', expected: 'review', signedDiff: -2 },
      { eventDate: '2024-03-15', expected: 'review', signedDiff: -60 },
    ])(
      'should return $expected when the MTR receiving date is $signedDiff day(s) from Drop-off',
      ({ eventDate, expected, signedDiff }) => {
        const extractionResult = createExtractionResult({
          receivingDate: {
            confidence: 'high',
            parsed: '15/01/2024' as never,
            rawMatch: 'Data de Recebimento: 15/01/2024',
          },
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          dropOffEvent: {
            address: STUB_BR_ADDRESS,
            externalCreatedAt: eventDate,
          } as unknown as BoldDocumentEvent,
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(
          (result.crossValidation as MtrCrossValidation).receivingDate.daysDiff,
        ).toBe(Math.abs(signedDiff));
        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewReasons?.map(({ code }) => code) ?? []).toEqual(
          expected === 'review' ? ['RECEIVING_DATE_MISMATCH'] : [],
        );
        expect(result.observations?.map(({ code }) => code) ?? []).toEqual(
          expected === 'observation' ? ['RECEIVING_DATE_WITHIN_TOLERANCE'] : [],
        );
      },
    );

    it.each([
      {
        dropOffEventDate: '2024-01-12',
        expectedObservations: [
          'TRANSPORT_DATE_WITHIN_TOLERANCE',
          'RECEIVING_DATE_WITHIN_TOLERANCE',
        ],
        expectedReviewRequired: false,
        scenario: 'both dates differ inside their windows',
      },
      {
        dropOffEventDate: '2024-01-17',
        expectedObservations: [],
        expectedReviewRequired: true,
        scenario: 'the receiving date needs review',
      },
    ])(
      'should return observations $expectedObservations when $scenario',
      ({ dropOffEventDate, expectedObservations, expectedReviewRequired }) => {
        const extractionResult = createExtractionResult({
          receivingDate: {
            confidence: 'high',
            parsed: '15/01/2024' as never,
            rawMatch: 'Data de Recebimento: 15/01/2024',
          },
          transportDate: {
            confidence: 'high',
            parsed: '15/01/2024' as never,
            rawMatch: 'Data de Transporte: 15/01/2024',
          },
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          dropOffEvent: {
            address: STUB_BR_ADDRESS,
            externalCreatedAt: dropOffEventDate,
          } as unknown as BoldDocumentEvent,
          pickUpEvent: {
            address: STUB_BR_ADDRESS,
            externalCreatedAt: '2024-01-13',
          } as unknown as BoldDocumentEvent,
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(expectedReviewRequired);
        expect(result.observations?.map(({ code }) => code) ?? []).toEqual(
          expectedObservations,
        );
      },
    );

    it('should skip vehicle plate validation when pickUpEvent has no plate attribute', () => {
      const extractionResult = createExtractionResult({
        vehiclePlate: {
          confidence: 'high',
          parsed: 'ABC1234',
          rawMatch: 'ABC1234',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          metadata: {
            attributes: [
              {
                isPublic: true,
                name: 'Some Other Attribute',
                value: 'some-value',
              },
            ],
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
    });

    it('should not fail when vehicle plates match after normalization', () => {
      const extractionResult = createExtractionResult({
        vehiclePlate: {
          confidence: 'high',
          parsed: 'ABC-1D34',
          rawMatch: 'ABC-1D34',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          metadata: {
            attributes: [
              {
                isPublic: true,
                name: 'Vehicle License Plate',
                value: 'ABC1D34',
              },
            ],
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });

    const OCR_SUBSTITUTION_OBSERVATION =
      'Plates differ by 1 character in an OCR-plausible substitution (e.g., letter/digit confusion). Accepted as match.';

    it.each([
      {
        eventPlate: 'XYZ1123',
        extractedPlate: 'XYZ1I23',
        observation: OCR_SUBSTITUTION_OBSERVATION,
        scenario: 'plates differ by single OCR-confusable char',
      },
      {
        eventPlate: 'ABC1I23',
        extractedPlate: 'ABC1/23',
        observation: OCR_SUBSTITUTION_OBSERVATION,
        scenario: 'extractor reads I as slash',
      },
      {
        eventPlate: 'XYZ4J56',
        extractedPlate: 'XYZ 4.156',
        observation: OCR_SUBSTITUTION_OBSERVATION,
        scenario: 'extractor reads a Mercosul J as .1',
      },
      {
        eventPlate: 'XYZ1845',
        extractedPlate: 'XYZ1I45',
        observation:
          'Plates are the old-format and Mercosul forms of the same plate. Accepted as match.',
        scenario: 'an old-format plate is compared with its Mercosul form',
      },
    ])(
      'should pass validation with observation when $scenario',
      ({ eventPlate, extractedPlate, observation }) => {
        const extractionResult = createExtractionResult({
          vehiclePlate: {
            confidence: 'high',
            parsed: extractedPlate,
            rawMatch: extractedPlate,
          },
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: {
            address: STUB_BR_ADDRESS,
            metadata: {
              attributes: [
                {
                  isPublic: true,
                  name: 'Vehicle License Plate',
                  value: eventPlate,
                },
              ],
            },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);

        const crossValidation = result.crossValidation as MtrCrossValidation;

        expect(crossValidation.vehiclePlate.isMatch).toBe(true);
        expect(crossValidation.vehiclePlate.observation).toBe(observation);
      },
    );

    it('should not add observation when plates match exactly after normalization', () => {
      const extractionResult = createExtractionResult({
        vehiclePlate: {
          confidence: 'high',
          parsed: 'ABC-1D34',
          rawMatch: 'ABC-1D34',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          metadata: {
            attributes: [
              {
                isPublic: true,
                name: 'Vehicle License Plate',
                value: 'ABC1D34',
              },
            ],
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);

      const crossValidation = result.crossValidation as MtrCrossValidation;

      expect(crossValidation.vehiclePlate.isMatch).toBe(true);
      expect(crossValidation.vehiclePlate.observation).toBeUndefined();
    });

    it('should still trigger review for non-OCR single char difference', () => {
      const extractionResult = createExtractionResult({
        vehiclePlate: {
          confidence: 'high',
          parsed: 'ABC1D23',
          rawMatch: 'ABC1D23',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          metadata: {
            attributes: [
              {
                isPublic: true,
                name: 'Vehicle License Plate',
                value: 'ABC1D24',
              },
            ],
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.reviewRequired).toBe(true);
    });

    it('should skip date validation when confidence is not high', () => {
      const extractionResult = createExtractionResult({
        transportDate: {
          confidence: 'low',
          parsed: '01/01/2024' as never,
          rawMatch: 'Data de Transporte: 01/01/2024',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          externalCreatedAt: '2024-06-15',
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });

    it('should not flag when dates match exactly', () => {
      const extractionResult = createExtractionResult({
        transportDate: {
          confidence: 'high',
          parsed: '2024-01-15' as never,
          rawMatch: 'Data de Transporte: 15/01/2024',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          externalCreatedAt: '2024-01-15',
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });

    it('should fail when event issueDateAttribute does not match extracted issue date', () => {
      const extractionResult = createExtractionResult({
        issueDate: {
          confidence: 'high' as const,
          parsed: '2024-01-03' as never,
          rawMatch: '03/01/2024',
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        issueDateAttribute: {
          isPublic: false,
          name: 'Issue Date',
          value: '2024-01-01T12:00:00.000Z',
        },
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(1);
      expect(result.failMessages[0]).toContain('2024-01-01T12:00:00.000Z');
      expect(result.failMessages[0]).toContain('2024-01-03');
    });

    it('should add review reason when event has issueDateAttribute but issue date was not extracted', () => {
      const extractionResult = {
        data: {
          ...baseMtrData,
          extractionConfidence: 'high' as const,
          issueDate: undefined,
        },
        reviewReasons: [],
        reviewRequired: false,
      } as unknown as ExtractionOutput<BaseExtractedData>;

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        issueDateAttribute: {
          isPublic: false,
          name: 'Issue Date',
          value: '2024-01-01',
        },
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons?.[0]?.code).toBe('FIELD_NOT_EXTRACTED');
      expect(result.reviewReasons?.[0]?.description).toContain('issue date');
    });

    it('should not fail when event issueDateAttribute matches extracted issue date', () => {
      const extractionResult = createExtractionResult({});

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        issueDateAttribute: {
          isPublic: false,
          name: 'Issue Date',
          value: '2024-01-01T12:00:00.000Z',
        },
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });

    it('should fail when document number does not match', () => {
      const extractionResult = createExtractionResult({
        documentNumber: {
          confidence: 'high',
          parsed: '99999',
          rawMatch: '99999',
        },
      });

      const result = validateMtrExtractedData(extractionResult, baseEventData);

      expect(result.failMessages.length).toBeGreaterThan(0);
      expect(result.failReasons?.[0]?.description).toContain('Document Number');
    });

    it('should return no issues when all data matches', () => {
      const extractionResult = createExtractionResult({
        documentNumber: {
          confidence: 'high',
          parsed: '12345' as never,
          rawMatch: 'MTR 12345',
        },
      });

      const result = validateMtrExtractedData(extractionResult, baseEventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });

    it('should default recyclerCountryCode to BR when undefined', () => {
      const extractionResult = createExtractionResult({});

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerCountryCode: undefined,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
    });

    describe('waste type validation', () => {
      it.each([
        { confidence: 'high', failCount: 1, reviewCount: 0 },
        { confidence: 'low', failCount: 0, reviewCount: 1 },
      ] as const)(
        'should route a differing code read with $confidence confidence',
        ({ confidence, failCount, reviewCount }) => {
          const entry = createExtractedWasteTypeEntry({
            code: '020101',
            description: 'Lodos da lavagem',
          });
          const extractionResult = createExtractionResult({
            wasteTypes: [{ ...entry, code: { ...entry.code, confidence } }],
          });

          const result = validateMtrExtractedData(extractionResult, {
            ...baseEventData,
            pickUpEvent: makePickUpEventWithClassification(
              '19 08 12',
              'Lodos de tratamento',
            ),
          });

          expect(result.failReasons ?? []).toHaveLength(failCount);
          expect(result.reviewReasons ?? []).toHaveLength(reviewCount);
        },
      );

      it.each([
        {
          expected: { failReasons: 0, reviewReasons: 1 },
          scenario: 'another differing code read with low confidence',
          secondRow: { code: '020102', description: 'Outros lodos' },
        },
        {
          expected: { failReasons: 1, reviewReasons: 0 },
          scenario: 'a blank row read with low confidence',
          secondRow: { code: ' ', description: '' },
        },
      ])(
        'should route a differing code next to $scenario',
        ({ expected, secondRow }) => {
          const second = createExtractedWasteTypeEntry(secondRow);
          const extractionResult = createExtractionResult({
            wasteTypes: [
              createExtractedWasteTypeEntry({
                code: '020101',
                description: 'Lodos da lavagem',
              }),
              { ...second, code: { ...second.code, confidence: 'low' } },
            ],
          });

          const result = validateMtrExtractedData(extractionResult, {
            ...baseEventData,
            pickUpEvent: makePickUpEventWithClassification(
              '19 08 12',
              'Lodos de tratamento',
            ),
          });

          expect(result.failReasons ?? []).toHaveLength(expected.failReasons);
          expect(result.reviewReasons ?? []).toHaveLength(
            expected.reviewReasons,
          );
        },
      );

      it('should not report a code confidence when no rows were extracted', () => {
        const result = validateMtrExtractedData(
          createExtractionResult({ wasteTypes: undefined as never }),
          baseEventData,
        );

        expect(
          (result.crossValidation as MtrCrossValidation).wasteType,
        ).not.toHaveProperty('confidence');
      });

      it('should not flag when code and description both match', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should match with description-only when no code on either side', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({ description: 'Plástico' }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(undefined, 'Plástico'),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should match with fuzzy description at ~60% threshold', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              description: 'Lodos de tratamento biológico de águas residuárias',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            undefined,
            'Lodos tratamento biológico águas residuárias',
          ),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should match when at least one of multiple waste types matches', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '020101',
              description: 'Lodos da lavagem',
            }),
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should fail when no waste type matches', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '020101',
              description: 'Lodos da lavagem',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento biológico',
          ),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(false);
        expect(result.failReasons).toBeDefined();
        expect(result.failReasons?.[0]?.description).toContain('waste types');
        expect(result.failReasons?.[0]?.comparedFields).toEqual([
          expect.objectContaining({
            field: 'wasteType',
          }),
        ]);
      });

      it('should skip validation when event has no waste classification', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should set reviewRequired when waste types not extracted but pickUpEvent exists', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: undefined as never,
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste type entries'),
          ),
        ).toBe(true);
      });

      it('should set reviewRequired when all waste type entries have no meaningful code or description', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [createExtractedWasteTypeEntry({ description: '' })],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.code).toBe('FIELD_NOT_EXTRACTED');
      });

      it('should return review reason when code matches but description does not', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Something completely different',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento biológico',
          ),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(result.reviewReasons?.[0]?.description).toContain('waste types');
      });

      it('should normalize waste codes with spaces', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '19 08 12',
              description: 'Lodos de tratamento',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should return review reason with description-only mismatch', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              description: 'Plástico reciclado',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            undefined,
            'Metal ferroso totalmente diferente',
          ),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.description).toContain('waste types');
        expect(result.reviewReasons?.[0]?.description).toContain(
          'Metal ferroso totalmente diferente',
        );
      });

      it('should return review reason when event has only code and no description', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({ description: 'Plástico' }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification('190812'),
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(result.reviewReasons?.[0]?.description).toContain('waste types');
      });

      it('should skip validation when pickUpEvent is missing', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos',
            }),
          ],
        });

        const result = validateMtrExtractedData(
          extractionResult,
          baseEventData,
        );

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });
    });

    describe('waste quantity weight validation', () => {
      it('should set reviewRequired when no wasteTypes in extracted data but pickUpEvent exists', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: undefined as never,
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste type entries'),
          ),
        ).toBe(true);
      });

      it('should fail when extracted and event waste types differ', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '020101',
              description: 'Lodos da lavagem',
              quantity: 500,
              unit: 'kg',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failReasons).toEqual([
          expect.objectContaining({ code: 'WASTE_TYPE_MISMATCH' }),
        ]);
      });

      it('should review missing waste quantity even when another code covers the weighing', () => {
        const result = validateMtrExtractedData(
          createExtractionResult({
            wasteTypes: [
              createExtractedWasteTypeEntry({
                code: '190812',
                description: 'Lodos de tratamento',
              }),
              createExtractedWasteTypeEntry({
                code: '020101',
                description: 'Lodos da lavagem',
                quantity: 1,
                unit: 't',
              }),
            ],
          }),
          {
            ...baseEventData,
            pickUpEvent: makePickUpEventWithClassification(
              '190812',
              'Lodos de tratamento',
            ),
            weighingEvents: [makeWeighingEvent(1000)],
          },
        );

        expect(result.crossValidation).toMatchObject({
          wasteQuantityWeight: { extracted: null, isMatch: null },
          wasteType: { isMatch: true },
        });
        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toContainEqual(
          expect.objectContaining({
            description: expect.stringContaining('waste quantity'),
          }),
        );
      });

      it('should set reviewRequired when matched entry has no quantity and weighing exists', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(true);
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste quantity'),
          ),
        ).toBe(true);
      });

      it('should set reviewRequired when unit is volumetric (m³) and weighing exists', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
              quantity: 5,
              unit: 'm³',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(true);
        expect(
          result.reviewReasons?.some((r) =>
            r.description.includes('waste quantity'),
          ),
        ).toBe(true);
      });

      it('should return no issues when no weighing events', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
              quantity: 500,
              unit: 'kg',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should return no issues when extracted weight >= weighing weight', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
              quantity: 1200,
              unit: 'kg',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should return review reason when extracted weight is less than weighing weight', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
              quantity: 500,
              unit: 'kg',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons).toBeDefined();
        expect(result.reviewReasons?.[0]?.description).toContain(
          'waste quantity',
        );
        expect(result.reviewReasons?.[0]?.description).toContain('500');
        expect(result.reviewReasons?.[0]?.description).toContain('1000');
        expect(result.reviewReasons?.[0]?.comparedFields).toEqual([
          expect.objectContaining({
            event: '1000 kg',
            field: 'wasteQuantity',
          }),
        ]);
      });

      it('should correctly normalize ton units to kg', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
              quantity: 2,
              unit: 'ton',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(2000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should correctly normalize "t" unit to kg', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
              quantity: 5,
              unit: 't',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(6000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.description).toContain(
          'waste quantity',
        );
      });

      it('should use first weighing event with valid value', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
              quantity: 1000,
              unit: 'kg',
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [
            { value: 0 } as unknown as BoldDocumentEvent,
            makeWeighingEvent(1000),
            makeWeighingEvent(2000),
          ],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });

      it('should show "kg" in review reason when unit is undefined and discrepancy exceeds threshold', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
              quantity: 500,
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.reviewRequired).toBe(true);
        expect(result.reviewReasons?.[0]?.description).toContain('500 kg');
      });

      it('should treat undefined unit as kg', () => {
        const extractionResult = createExtractionResult({
          wasteTypes: [
            createExtractedWasteTypeEntry({
              code: '190812',
              description: 'Lodos de tratamento',
              quantity: 1000,
            }),
          ],
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          pickUpEvent: makePickUpEventWithClassification(
            '190812',
            'Lodos de tratamento',
          ),
          weighingEvents: [makeWeighingEvent(1000)],
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(result.failMessages).toHaveLength(0);
        expect(result.reviewRequired).toBe(false);
      });
    });
  });

  describe('normalizeQuantityToKg', () => {
    it('should return quantity as-is when unit is undefined', () => {
      expect(normalizeQuantityToKg(100, undefined)).toBe(100);
    });

    it('should return quantity as-is when unit is kg', () => {
      expect(normalizeQuantityToKg(100, 'kg')).toBe(100);
    });

    it('should return quantity as-is when unit is KG (case-insensitive)', () => {
      expect(normalizeQuantityToKg(100, 'KG')).toBe(100);
    });

    it('should multiply by 1000 when unit is ton', () => {
      expect(normalizeQuantityToKg(2, 'ton')).toBe(2000);
    });

    it('should multiply by 1000 when unit is t', () => {
      expect(normalizeQuantityToKg(3, 't')).toBe(3000);
    });

    it('should multiply by 1000 when unit is TON (case-insensitive)', () => {
      expect(normalizeQuantityToKg(1.5, 'TON')).toBe(1500);
    });

    it('should return undefined for m³', () => {
      expect(normalizeQuantityToKg(5, 'm³')).toBeUndefined();
    });

    it('should return undefined for unknown units', () => {
      expect(normalizeQuantityToKg(5, 'liters')).toBeUndefined();
    });
  });

  describe('address validation in validateMtrExtractedData', () => {
    const baseEventData: MtrCrossValidationEventData = {
      attachment: undefined,
      documentNumber: '12345',
      documentType: 'MTR',
      dropOffEvent: undefined,
      eventAddressId: 'addr-1',
      eventValue: 100,
      exemptionJustification: undefined,
      hasWrongLabelAttachment: false,
      haulerEvent: undefined,
      issueDateAttribute: undefined,
      manifestType: 'mtr',
      pickUpEvent: undefined,
      recyclerCountryCode: 'BR',
      recyclerEvent: undefined,
      wasteGeneratorEvent: undefined,
      weighingEvents: [],
    };

    it('should set reviewRequired when receiver address does not match', () => {
      const extractionResult = createExtractionResult({
        receiver: stubEntityWithHighAddress(
          'Receiver Co',
          '33.333.333/0001-33',
          'Rua Completamente Diferente 999',
          'Rio de Janeiro',
          'RJ',
        ),
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerEvent: {
          address: {
            city: 'Curitiba',
            countryCode: 'BR',
            countryState: 'PR',
            number: '100',
            street: 'Av Brasil',
          },
          participant: {
            name: 'Receiver Co',
            taxId: '33.333.333/0001-33',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons).toBeDefined();

      const addressReason = result.reviewReasons?.find((r) =>
        r.description.includes('receiver address'),
      );

      expect(addressReason).toBeDefined();
    });

    it('should review conflicting UFs despite a matching long street and city', () => {
      const street = 'Avenida das Palmeiras do Vale Inventado';
      const city = 'Vila Ficticia';
      const generator = stubEntityWithHighAddress(
        'Fictional Co',
        '11.111.111/0001-11',
        `${street}, 10`,
        city,
        'SC',
      );

      const result = validateMtrExtractedData(
        createExtractionResult({ generator }),
        {
          ...baseEventData,
          wasteGeneratorEvent: stubDocumentEvent({
            address: {
              city,
              countryCode: 'BR',
              countryState: 'SP',
              number: '10',
              street,
            },
            participant: {
              name: generator.name.parsed,
              taxId: generator.taxId.parsed,
            },
          }),
        },
      );

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons).toContainEqual(
        expect.objectContaining({
          code: 'GENERATOR_ADDRESS_MISMATCH',
          comparedFields: [expect.objectContaining({ field: 'address' })],
        }),
      );
    });

    it('should set reviewRequired when generator address does not match', () => {
      const extractionResult = createExtractionResult({
        generator: stubEntityWithHighAddress(
          'Generator Co',
          '11.111.111/0001-11',
          'Rua Totalmente Diferente 888',
          'Porto Alegre',
          'RS',
        ),
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        wasteGeneratorEvent: {
          address: {
            city: 'Belo Horizonte',
            countryCode: 'BR',
            countryState: 'MG',
            number: '200',
            street: 'Av Amazonas',
          },
          participant: {
            name: 'Generator Co',
            taxId: '11.111.111/0001-11',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons).toBeDefined();

      const addressReason = result.reviewReasons?.find((r) =>
        r.description.includes('generator address'),
      );

      expect(addressReason).toBeDefined();
    });

    it.each([
      {
        entity: 'generator' as const,
        eventKey: 'wasteGeneratorEvent' as const,
        taxId: '11.111.111/0001-11',
      },
      {
        entity: 'receiver' as const,
        eventKey: 'recyclerEvent' as const,
        taxId: '33.333.333/0001-33',
      },
    ])(
      'should not review the $entity address when the event writes the state name the document prints as a code',
      ({ entity, eventKey, taxId }) => {
        const extractionResult = createExtractionResult({
          [entity]: stubEntityWithHighAddress(
            'Fictional Co',
            taxId,
            'Rua Ipe, 10, Centro',
            'Ita',
            'RS',
          ),
        });

        const eventData: MtrCrossValidationEventData = {
          ...baseEventData,
          [eventKey]: {
            address: {
              city: 'Ita',
              countryCode: 'BR',
              countryState: 'Rio Grande do Sul',
              number: '10',
              street: 'Rua Ipe',
            },
            participant: { name: 'Fictional Co', taxId },
          } as unknown as BoldDocumentEvent,
        };

        const result = validateMtrExtractedData(extractionResult, eventData);

        expect(
          result.reviewReasons?.find((r) =>
            r.description.includes(`${entity} address`),
          ),
        ).toBeUndefined();
      },
    );

    it('should not set reviewRequired when hauler address does not match', () => {
      const extractionResult = createExtractionResult({
        hauler: stubEntityWithHighAddress(
          'Hauler Co',
          '22.222.222/0001-22',
          'Rua Outra Endereco 777',
          'Salvador',
          'BA',
        ),
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        haulerEvent: {
          address: {
            city: 'Recife',
            countryState: 'PE',
            number: '300',
            street: 'Av Boa Viagem',
          },
          participant: {
            name: 'Hauler Co',
            taxId: '22.222.222/0001-22',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewReasons ?? []).toHaveLength(0);
    });

    it('should skip address validation when address confidence is low', () => {
      const extractionResult = createExtractionResult({
        receiver: {
          address: { confidence: 'low', parsed: 'Different Address' as never },
          city: { confidence: 'low', parsed: 'Different City' as never },
          name: {
            confidence: 'high',
            parsed: 'Receiver Co' as never,
            rawMatch: 'Receiver Co',
          },
          state: { confidence: 'low', parsed: 'XX' as never },
          taxId: {
            confidence: 'high',
            parsed: '33.333.333/0001-33' as never,
            rawMatch: '33.333.333/0001-33',
          },
        },
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerEvent: {
          address: {
            city: 'Curitiba',
            countryCode: 'BR',
            countryState: 'PR',
            number: '100',
            street: 'Av Brasil',
          },
          participant: {
            name: 'Receiver Co',
            taxId: '33.333.333/0001-33',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });
  });

  describe('not-extracted field detection', () => {
    const baseEventData: MtrCrossValidationEventData = {
      attachment: undefined,
      documentNumber: '12345',
      documentType: 'MTR',
      dropOffEvent: undefined,
      eventAddressId: 'addr-1',
      eventValue: 100,
      exemptionJustification: undefined,
      hasWrongLabelAttachment: false,
      haulerEvent: undefined,
      issueDateAttribute: undefined,
      manifestType: 'mtr',
      pickUpEvent: undefined,
      recyclerCountryCode: 'BR',
      recyclerEvent: undefined,
      wasteGeneratorEvent: undefined,
      weighingEvents: [],
    };

    it('should set reviewRequired when receiver is not extracted but recyclerEvent exists', () => {
      const extractionResult = createExtractionResult({
        receiver: undefined as never,
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        recyclerEvent: {
          participant: {
            name: 'Recycler Corp',
            taxId: '33.333.333/0001-33',
          },
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons).toBeDefined();
      expect(
        result.reviewReasons?.some((r) =>
          r.description.includes('receiver name'),
        ),
      ).toBe(true);
      expect(
        result.reviewReasons?.some((r) =>
          r.description.includes('receiver tax ID'),
        ),
      ).toBe(true);
    });

    it('should set reviewRequired when transport date is not extracted but pickUpEvent has date', () => {
      const extractionResult = createExtractionResult({
        transportDate: undefined as never,
      });

      const eventData: MtrCrossValidationEventData = {
        ...baseEventData,
        pickUpEvent: {
          address: STUB_BR_ADDRESS,
          externalCreatedAt: '2024-01-15',
        } as unknown as BoldDocumentEvent,
      };

      const result = validateMtrExtractedData(extractionResult, eventData);

      expect(result.reviewRequired).toBe(true);
      expect(result.reviewReasons).toBeDefined();
      expect(
        result.reviewReasons?.some((r) =>
          r.description.includes('transport date'),
        ),
      ).toBe(true);
    });

    it('should not flag not-extracted when both extracted and event data are undefined', () => {
      const extractionResult = createExtractionResult({
        receiver: undefined as never,
        vehiclePlate: undefined as never,
        wasteTypes: undefined as never,
      });

      const result = validateMtrExtractedData(extractionResult, baseEventData);

      expect(result.failMessages).toHaveLength(0);
      expect(result.reviewRequired).toBe(false);
    });
  });

  describe('re-exported helpers', () => {
    it('should re-export matchWasteTypeEntry from shared helpers', () => {
      const result = matchWasteTypeEntry(
        { code: '01 01 01', description: 'Waste', quantity: 100 },
        '01 01 01',
        'Waste',
      );

      expect(result.isMatch).toBe(true);
    });
  });
});
