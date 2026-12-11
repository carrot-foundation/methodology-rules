import {
  type MetadataAttributeParameter,
  stubAddress,
  stubBoldAccreditationDocument,
  stubBoldAccreditationResultEvent,
  stubBoldMassIDAuditDocument,
  stubBoldMassIDPickUpEvent,
  stubDocumentEvent,
  stubParticipant,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldApprovedExceptionType,
  BoldAttributeName,
  BoldDocumentCategory,
  BoldDocumentEventName,
  MassIDActorType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { stubArray } from '@carrot-fndn/shared/testing';
import { faker } from '@faker-js/faker';

import {
  buildAddressComparisonString,
  evaluateAddressSimilarityResult,
  getAccreditedAddressByParticipantIdAndActorType,
  getEventGpsGeolocation,
  getGpsExceptionsFromRecyclerAccreditation,
  hasSameCountryAndState,
  hasVerificationDocument,
} from './geolocation-and-address-precision.helpers';

const { ACCREDITATION_RESULT, FACILITY_ADDRESS } = BoldDocumentEventName;
const { APPROVED_EXCEPTIONS, CAPTURED_GPS_LATITUDE, CAPTURED_GPS_LONGITUDE } =
  BoldAttributeName;

const createGpsException = (
  eventName:
    | typeof BoldDocumentEventName.DROP_OFF
    | typeof BoldDocumentEventName.PICK_UP,
  attributeName:
    | typeof BoldAttributeName.CAPTURED_GPS_LATITUDE
    | typeof BoldAttributeName.CAPTURED_GPS_LONGITUDE,
  reason: string,
  exceptionType: string = BoldApprovedExceptionType.MANDATORY_ATTRIBUTE,
) => ({
  'Attribute Location': {
    Asset: {
      Category: BoldDocumentCategory.MASS_ID,
    },
    Event: eventName.toString(),
  },
  'Attribute Name': attributeName.toString(),
  'Exception Type': exceptionType,
  Reason: reason,
});

const createGpsExceptions = (
  eventName:
    | typeof BoldDocumentEventName.DROP_OFF
    | typeof BoldDocumentEventName.PICK_UP,
  includeLatitude = true,
  includeLongitude = true,
  exceptionType?: string,
) => {
  const exceptions = [];

  if (includeLatitude) {
    exceptions.push(
      createGpsException(
        eventName,
        CAPTURED_GPS_LATITUDE,
        `GPS latitude exception for ${eventName}`,
        exceptionType,
      ),
    );
  }

  if (includeLongitude) {
    exceptions.push(
      createGpsException(
        eventName,
        CAPTURED_GPS_LONGITUDE,
        `GPS longitude exception for ${eventName}`,
        exceptionType,
      ),
    );
  }

  return exceptions;
};

const createDocumentWithExceptions = (
  exceptions: Array<ReturnType<typeof createGpsException>>,
) =>
  stubBoldAccreditationDocument({
    externalEventsMap: new Map([
      [
        ACCREDITATION_RESULT,
        stubBoldAccreditationResultEvent({
          metadataAttributes: [
            [APPROVED_EXCEPTIONS, exceptions],
          ] as MetadataAttributeParameter[],
        }),
      ],
    ]),
  });

const createMassIDAuditDocumentWithActor = (
  actorType: MassIDActorType,
  participantId: string,
  relatedDocumentId?: string,
  options?: {
    createWithUndefinedRelatedDocument?: boolean;
    relatedDocument?: { documentId: string };
  },
) => {
  const shouldCreateActor =
    relatedDocumentId !== undefined ||
    options?.createWithUndefinedRelatedDocument === true ||
    options?.relatedDocument !== undefined;

  let relatedDocument: undefined | { documentId: string };

  if (options?.createWithUndefinedRelatedDocument === true) {
    relatedDocument = undefined;
  } else if (options?.relatedDocument) {
    relatedDocument = options.relatedDocument;
  } else if (relatedDocumentId) {
    relatedDocument = { documentId: relatedDocumentId };
  } else {
    relatedDocument = undefined;
  }

  return stubBoldMassIDAuditDocument({
    externalEventsMap: new Map(
      shouldCreateActor
        ? [
            [
              'ACTOR',
              stubDocumentEvent({
                label: actorType,
                name: BoldDocumentEventName.ACTOR,
                participant: stubParticipant({ id: participantId }),
                relatedDocument,
              }),
            ],
          ]
        : [],
    ),
  });
};

describe('GeolocationAndAddressPrecisionHelpers', () => {
  describe('getAccreditedAddressByParticipantIdAndActorType', () => {
    it('should return the accredited address by participant id and actor type', () => {
      const participantId = faker.string.uuid();
      const actorType = MassIDActorType.RECYCLER;
      const addressId = faker.string.uuid();

      const accreditationDocument = stubBoldAccreditationDocument({
        externalEventsMap: new Map([
          [
            FACILITY_ADDRESS,
            stubDocumentEvent({
              address: stubAddress({ id: addressId }),
              name: FACILITY_ADDRESS,
            }),
          ],
        ]),
      });

      const massIDAuditDocument = createMassIDAuditDocumentWithActor(
        actorType,
        participantId,
        accreditationDocument.id,
      );

      const result = getAccreditedAddressByParticipantIdAndActorType(
        massIDAuditDocument,
        participantId,
        actorType,
        [
          accreditationDocument,
          ...stubArray(() => stubBoldAccreditationDocument()),
        ],
      );

      expect(result?.id).toBe(addressId);
    });

    it('should return undefined when actor event is not found', () => {
      const participantId = faker.string.uuid();
      const actorType = MassIDActorType.HAULER;

      const accreditationDocument = stubBoldAccreditationDocument();

      const massIDAuditDocument = createMassIDAuditDocumentWithActor(
        actorType,
        participantId,
      );

      const result = getAccreditedAddressByParticipantIdAndActorType(
        massIDAuditDocument,
        participantId,
        actorType,
        [accreditationDocument],
      );

      expect(result).toBeUndefined();
    });

    it('should return undefined when accreditation document id is missing in actor event', () => {
      const participantId = faker.string.uuid();
      const actorType = MassIDActorType.PROCESSOR;

      const accreditationDocument = stubBoldAccreditationDocument();

      const massIDAuditDocument = createMassIDAuditDocumentWithActor(
        actorType,
        participantId,
        undefined,
        { createWithUndefinedRelatedDocument: true },
      );

      const result = getAccreditedAddressByParticipantIdAndActorType(
        massIDAuditDocument,
        participantId,
        actorType,
        [accreditationDocument],
      );

      expect(result).toBeUndefined();
    });

    it('should return undefined when accreditation document is not found', () => {
      const participantId = faker.string.uuid();
      const actorType = MassIDActorType.WASTE_GENERATOR;

      const unrelatedAccreditationDocument = stubBoldAccreditationDocument();

      const massIDAuditDocument = createMassIDAuditDocumentWithActor(
        actorType,
        participantId,
        faker.string.uuid(),
      );

      const result = getAccreditedAddressByParticipantIdAndActorType(
        massIDAuditDocument,
        participantId,
        actorType,
        [unrelatedAccreditationDocument],
      );

      expect(result).toBeUndefined();
    });

    it('should return undefined when facility address event is not found in accreditation document', () => {
      const participantId = faker.string.uuid();
      const actorType = MassIDActorType.INTEGRATOR;

      const accreditationDocument = stubBoldAccreditationDocument({
        externalEventsMap: new Map(),
      });

      const massIDAuditDocument = createMassIDAuditDocumentWithActor(
        actorType,
        participantId,
        accreditationDocument.id,
      );

      const result = getAccreditedAddressByParticipantIdAndActorType(
        massIDAuditDocument,
        participantId,
        actorType,
        [accreditationDocument],
      );

      expect(result).toBeUndefined();
    });
  });

  describe('getEventGpsGeolocation', () => {
    it('should return the gps geolocation of the event', () => {
      const latitude = faker.location.latitude();
      const longitude = faker.location.longitude();
      const event = stubBoldMassIDPickUpEvent({
        metadataAttributes: [
          [CAPTURED_GPS_LATITUDE, latitude],
          [CAPTURED_GPS_LONGITUDE, longitude],
        ],
      });

      const result = getEventGpsGeolocation(event);

      expect(result?.latitude).toBe(latitude);
      expect(result?.longitude).toBe(longitude);
    });

    it('should return undefined if the event has no gps geolocation metadata', () => {
      const event = stubBoldMassIDPickUpEvent({
        metadataAttributes: [
          [CAPTURED_GPS_LATITUDE, undefined],
          [CAPTURED_GPS_LONGITUDE, undefined],
        ],
      });

      const result = getEventGpsGeolocation(event);

      expect(result).toBeUndefined();
    });

    it('should return undefined if the latitude and longitude are not valid', () => {
      const event = stubBoldMassIDPickUpEvent({
        metadataAttributes: [
          [CAPTURED_GPS_LATITUDE, 'invalid'],
          [CAPTURED_GPS_LONGITUDE, 'invalid'],
        ],
      });

      const result = getEventGpsGeolocation(event);

      expect(result).toBeUndefined();
    });
  });

  describe('hasSameCountryAndState', () => {
    const accreditedAddress = stubAddress({
      countryCode: 'BR',
      countryState: 'RS',
    });

    it('returns true when the states are two spellings of one state', () => {
      expect(
        hasSameCountryAndState(
          stubAddress({ countryCode: 'BR', countryState: 'Rio Grande do Sul' }),
          accreditedAddress,
        ),
      ).toBe(true);
    });

    it('returns false when the states differ', () => {
      expect(
        hasSameCountryAndState(
          stubAddress({ countryCode: 'BR', countryState: 'Santa Catarina' }),
          accreditedAddress,
        ),
      ).toBe(false);
    });

    it('returns false when the country codes differ', () => {
      expect(
        hasSameCountryAndState(
          stubAddress({ countryCode: 'XX', countryState: 'RS' }),
          accreditedAddress,
        ),
      ).toBe(false);
    });
  });

  describe('hasVerificationDocument', () => {
    it('should return true when verification document exists', () => {
      const participantId = faker.string.uuid();
      const actorType = MassIDActorType.WASTE_GENERATOR;

      const accreditationDocument = stubBoldAccreditationDocument();

      const massIDAuditDocument = createMassIDAuditDocumentWithActor(
        actorType,
        participantId,
        accreditationDocument.id,
      );

      const result = hasVerificationDocument(
        massIDAuditDocument,
        participantId,
        actorType,
        [accreditationDocument],
      );

      expect(result).toBe(true);
    });

    it('should return false when actor event is not found', () => {
      const participantId = faker.string.uuid();
      const actorType = MassIDActorType.RECYCLER;

      const accreditationDocument = stubBoldAccreditationDocument();

      const massIDAuditDocument = stubBoldMassIDAuditDocument({
        externalEventsMap: new Map(),
      });

      const result = hasVerificationDocument(
        massIDAuditDocument,
        participantId,
        actorType,
        [accreditationDocument],
      );

      expect(result).toBe(false);
    });

    it('should return false when accreditation document id is missing in actor event', () => {
      const participantId = faker.string.uuid();
      const actorType = MassIDActorType.PROCESSOR;

      const accreditationDocument = stubBoldAccreditationDocument();

      const massIDAuditDocument = createMassIDAuditDocumentWithActor(
        actorType,
        participantId,
        undefined,
        { createWithUndefinedRelatedDocument: true },
      );

      const result = hasVerificationDocument(
        massIDAuditDocument,
        participantId,
        actorType,
        [accreditationDocument],
      );

      expect(result).toBe(false);
    });

    it('should return false when accreditation document is not found', () => {
      const participantId = faker.string.uuid();
      const actorType = MassIDActorType.HAULER;

      const unrelatedAccreditationDocument = stubBoldAccreditationDocument();

      const massIDAuditDocument = createMassIDAuditDocumentWithActor(
        actorType,
        participantId,
        faker.string.uuid(),
      );

      const result = hasVerificationDocument(
        massIDAuditDocument,
        participantId,
        actorType,
        [unrelatedAccreditationDocument],
      );

      expect(result).toBe(false);
    });
  });

  describe('getGpsExceptionsFromRecyclerAccreditation', () => {
    it('should return undefined exceptions when recyclerAccreditationDocument is undefined', () => {
      const result = getGpsExceptionsFromRecyclerAccreditation(
        undefined,
        BoldDocumentEventName.DROP_OFF,
      );

      expect(result.latitudeException).toBeUndefined();
      expect(result.longitudeException).toBeUndefined();
    });

    it('should return undefined exceptions when document has no ACCREDITATION_RESULT event', () => {
      const document = stubBoldAccreditationDocument({
        externalEventsMap: new Map(),
      });

      const result = getGpsExceptionsFromRecyclerAccreditation(
        document,
        BoldDocumentEventName.DROP_OFF,
      );

      expect(result.latitudeException).toBeUndefined();
      expect(result.longitudeException).toBeUndefined();
    });

    it('should return undefined exceptions when document has no approved exceptions', () => {
      const document = stubBoldAccreditationDocument({
        externalEventsMap: new Map([
          [
            ACCREDITATION_RESULT,
            stubBoldAccreditationResultEvent({
              metadataAttributes: [],
            }),
          ],
        ]),
      });

      const result = getGpsExceptionsFromRecyclerAccreditation(
        document,
        BoldDocumentEventName.DROP_OFF,
      );

      expect(result.latitudeException).toBeUndefined();
      expect(result.longitudeException).toBeUndefined();
    });

    it('should return valid GPS exceptions when document has valid latitude and longitude exceptions for DROP_OFF', () => {
      const exceptions = createGpsExceptions(BoldDocumentEventName.DROP_OFF);
      const document = createDocumentWithExceptions(exceptions);

      const result = getGpsExceptionsFromRecyclerAccreditation(
        document,
        BoldDocumentEventName.DROP_OFF,
      );

      expect(result.latitudeException).toBeDefined();
      expect(result.latitudeException?.['Attribute Name']).toBe(
        CAPTURED_GPS_LATITUDE.toString(),
      );
      expect(result.longitudeException).toBeDefined();
      expect(result.longitudeException?.['Attribute Name']).toBe(
        CAPTURED_GPS_LONGITUDE.toString(),
      );
    });

    it('should return valid GPS exceptions when document has valid latitude and longitude exceptions for PICK_UP', () => {
      const exceptions = createGpsExceptions(BoldDocumentEventName.PICK_UP);
      const document = createDocumentWithExceptions(exceptions);

      const result = getGpsExceptionsFromRecyclerAccreditation(
        document,
        BoldDocumentEventName.PICK_UP,
      );

      expect(result.latitudeException).toBeDefined();
      expect(result.latitudeException?.['Attribute Name']).toBe(
        CAPTURED_GPS_LATITUDE.toString(),
      );
      expect(result.longitudeException).toBeDefined();
      expect(result.longitudeException?.['Attribute Name']).toBe(
        CAPTURED_GPS_LONGITUDE.toString(),
      );
    });

    it('should return undefined for exceptions that do not match the event name', () => {
      const exceptions = createGpsExceptions(BoldDocumentEventName.PICK_UP);
      const document = createDocumentWithExceptions(exceptions);

      const result = getGpsExceptionsFromRecyclerAccreditation(
        document,
        BoldDocumentEventName.DROP_OFF,
      );

      expect(result.latitudeException).toBeUndefined();
      expect(result.longitudeException).toBeUndefined();
    });

    it('should return undefined for exceptions that do not match the GPS attribute names', () => {
      const exceptions = [
        {
          'Attribute Location': {
            Asset: {
              Category: BoldDocumentCategory.MASS_ID,
            },
            Event: BoldDocumentEventName.DROP_OFF.toString(),
          },
          'Attribute Name': BoldAttributeName.TARE.toString(),
          'Exception Type': BoldApprovedExceptionType.MANDATORY_ATTRIBUTE,
          Reason: 'Tare exception (not GPS)',
        },
      ];
      const document = createDocumentWithExceptions(exceptions);

      const result = getGpsExceptionsFromRecyclerAccreditation(
        document,
        BoldDocumentEventName.DROP_OFF,
      );

      expect(result.latitudeException).toBeUndefined();
      expect(result.longitudeException).toBeUndefined();
    });

    it('should return undefined for latitude when exception does not pass type guard', () => {
      const exceptions = [
        createGpsException(
          BoldDocumentEventName.DROP_OFF,
          CAPTURED_GPS_LATITUDE,
          'Invalid exception type',
          'INVALID_TYPE',
        ),
        createGpsException(
          BoldDocumentEventName.DROP_OFF,
          CAPTURED_GPS_LONGITUDE,
          'GPS longitude exception for DROP_OFF',
        ),
      ];
      const document = createDocumentWithExceptions(exceptions);

      const result = getGpsExceptionsFromRecyclerAccreditation(
        document,
        BoldDocumentEventName.DROP_OFF,
      );

      expect(result.latitudeException).toBeUndefined();
      expect(result.longitudeException).toBeDefined();
    });
  });

  describe('buildAddressComparisonString', () => {
    const address = stubAddress({
      city: 'Vila Inventada',
      street: 'Rua Inventada',
    });

    it.each(['0', '000'])('omits an all-zero street number (%j)', (number) => {
      expect(buildAddressComparisonString({ ...address, number })).toBe(
        'Rua Inventada, Vila Inventada',
      );
    });

    it.each(['105', '05', 'S/N'])(
      'keeps a street number that is not all zeros (%j)',
      (number) => {
        expect(buildAddressComparisonString({ ...address, number })).toBe(
          `Rua Inventada, ${number}, Vila Inventada`,
        );
      },
    );
  });

  describe('evaluateAddressSimilarityResult', () => {
    const templates = {
      failed: (percent: number) => ({ resultComment: `failed ${percent}` }),
      matched: (percent: number) => ({
        resultComment: `matched ${percent}`,
        resultStatus: 'PASSED' as const,
      }),
    } as unknown as Parameters<typeof evaluateAddressSimilarityResult>[2];

    it('passes an accredited highway address that differs from the event only in format', () => {
      const event = stubAddress({
        city: 'Vila Inventada',
        number: 'S/N',
        street: 'BR 123, Km 45,6',
      });
      const accredited = stubAddress({
        city: 'Vila Inventada',
        number: '0',
        street: 'Rodovia BR-123',
      });

      expect(
        evaluateAddressSimilarityResult(event, accredited, templates)
          .resultStatus,
      ).toBe('PASSED');
    });

    it('treats an accredited zero street number as no number', () => {
      const event = stubAddress({
        city: 'Vila Inventada',
        number: '105',
        street: 'Rua Inventada',
      });
      const accredited = stubAddress({
        city: 'Vila Inventada',
        number: '0',
        street: 'Rua Inventada',
      });

      expect(
        evaluateAddressSimilarityResult(event, accredited, templates)
          .resultStatus,
      ).toBe('PASSED');
    });

    it('fails when the accredited address has a different non-zero street number', () => {
      const event = stubAddress({
        city: 'Vila Inventada',
        number: '10',
        street: 'BR 123, Km 45,6',
      });
      const accredited = stubAddress({
        city: 'Vila Inventada',
        number: '20',
        street: 'Rodovia BR-123',
      });

      expect(
        evaluateAddressSimilarityResult(event, accredited, templates)
          .resultStatus,
      ).toBe('FAILED');
    });
  });
});
