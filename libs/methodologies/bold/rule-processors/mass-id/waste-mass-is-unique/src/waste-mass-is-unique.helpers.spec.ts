import type { AuditApiService } from '@carrot-fndn/shared/methodologies/audit-api';

import {
  BoldStubsBuilder,
  stubBoldMassIDDropOffEvent,
  stubBoldMassIDPickUpEvent,
  stubDocumentEvent,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  BoldDocumentCategory,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { DocumentStatus, type NonEmptyString } from '@carrot-fndn/shared/types';

import * as helpers from './waste-mass-is-unique.helpers';

const { MASS_ID } = BoldDocumentCategory;
const { LOCAL_WASTE_CLASSIFICATION_ID } = BoldAttributeName;

const mockCheckDuplicateDocuments = vi.fn();
const mockAuditApiService = {
  checkDuplicateDocuments: mockCheckDuplicateDocuments,
};

vi.mock('./waste-mass-is-unique.helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./waste-mass-is-unique.helpers')>()),
  createAuditApiService: () => mockAuditApiService,
}));

describe('waste-mass-is-unique.helpers', () => {
  afterEach(() => {
    vi.clearAllMocks();
    mockCheckDuplicateDocuments.mockReset();
  });

  describe('mapMassIDV2Query', () => {
    it('should create a valid query object with proper structure', () => {
      const { massIDDocument } = new BoldStubsBuilder()
        .createMassIDDocuments()
        .build();

      const eventsData: helpers.EventsData = {
        dropOffEvent: stubBoldMassIDDropOffEvent(),
        pickUpEvent: stubBoldMassIDPickUpEvent(),
        recyclerEvent: stubDocumentEvent(),
        vehicleLicensePlate: 'ABC123',
        wasteGeneratorEvent: stubDocumentEvent(),
      };

      const query = helpers.mapMassIDV2Query(massIDDocument, eventsData);

      expect(query).toHaveProperty('match.$and');
      expect(query.match.$and).toBeInstanceOf(Array);
      expect(query.match.$and).toHaveLength(4);
      expect(query.match).toHaveProperty('category', MASS_ID);
      expect(query.match).toHaveProperty('type', massIDDocument.type);
      expect(query.match).toHaveProperty('subtype', massIDDocument.subtype);
    });
  });

  describe('createOldFormatQuery', () => {
    it('should create a valid query object with proper structure', () => {
      const { massIDDocument } = new BoldStubsBuilder()
        .createMassIDDocuments()
        .build();

      const eventsData: helpers.EventsData = {
        dropOffEvent: stubBoldMassIDDropOffEvent(),
        pickUpEvent: stubBoldMassIDPickUpEvent(),
        recyclerEvent: stubDocumentEvent(),
        vehicleLicensePlate: 'ABC123',
        wasteGeneratorEvent: stubDocumentEvent(),
      };

      const query = helpers.mapMassIDV1Query(massIDDocument, eventsData);

      expect(query).toHaveProperty('match.$and');
      expect(query.match.category).toBe('Mass');
      expect(query.match.$and).toBeInstanceOf(Array);
      expect(query.match.$and).toHaveLength(4);
    });
  });

  describe.each([
    { format: 'current', mapQuery: helpers.mapMassIDV2Query },
    { format: 'legacy', mapQuery: helpers.mapMassIDV1Query },
  ])('$format waste code matching', ({ mapQuery }) => {
    const getPickUpMatch = (wasteCode: string | undefined) => {
      const { massIDDocument } = new BoldStubsBuilder()
        .createMassIDDocuments()
        .build();
      const eventsData: helpers.EventsData = {
        dropOffEvent: stubBoldMassIDDropOffEvent(),
        pickUpEvent: stubBoldMassIDPickUpEvent({
          metadataAttributes: [[LOCAL_WASTE_CLASSIFICATION_ID, wasteCode]],
        }),
        recyclerEvent: stubDocumentEvent(),
        vehicleLicensePlate: 'ABC123',
        wasteGeneratorEvent: stubDocumentEvent(),
      };

      return mapQuery(massIDDocument, eventsData).match.$and[0]?.externalEvents
        .$elemMatch;
    };

    it('keeps only matching or absent waste codes on the matched pickup', () => {
      expect(getPickUpMatch('12 34 56')).toHaveProperty('$or', [
        {
          'metadata.attributes': {
            $elemMatch: {
              name: LOCAL_WASTE_CLASSIFICATION_ID,
              value: {
                $not: { $type: 'array' },
                $regex: expect.any(String),
              },
            },
          },
        },
        {
          'metadata.attributes': {
            $not: {
              $elemMatch: {
                name: LOCAL_WASTE_CLASSIFICATION_ID,
                value: { $not: { $type: 'array' }, $regex: expect.any(String) },
              },
            },
          },
        },
      ]);
    });

    it.each([
      { candidate: '12 34 57', equal: false, present: true },
      { candidate: '123456', equal: true, present: true },
      { candidate: '12\u00A034 56', equal: true, present: true },
      { candidate: '\u00A0', equal: false, present: false },
      {
        candidate: '12\u00003456',
        equal: true,
        present: true,
        subject: '12\u000034 56',
      },
    ])(
      'compares candidate code $candidate',
      ({ candidate, equal, present, subject }) => {
        const pickUpMatch = getPickUpMatch(subject ?? '12 34 56');
        const codePredicates =
          pickUpMatch && '$or' in pickUpMatch ? pickUpMatch.$or : undefined;
        const [sameCode, missingCode] = codePredicates ?? [];
        const equalPattern =
          sameCode?.['metadata.attributes'].$elemMatch?.value.$regex;
        const presentPattern =
          missingCode?.['metadata.attributes'].$not?.$elemMatch.value.$regex;

        expect(equalPattern).toBeTypeOf('string');
        expect(equalPattern).not.toContain('\u0000');
        expect(presentPattern).toBeTypeOf('string');
        // These regex strings come from the query builder.
        // eslint-disable-next-line security/detect-non-literal-regexp
        expect(new RegExp(equalPattern ?? '').test(candidate)).toBe(equal);
        // eslint-disable-next-line security/detect-non-literal-regexp
        expect(new RegExp(presentPattern ?? '').test(candidate)).toBe(present);
      },
    );

    it.each([undefined, '', '  ', '\u00A0'])(
      'omits the waste code filter when the subject code is %j',
      (wasteCode) => {
        expect(getPickUpMatch(wasteCode)).not.toHaveProperty('$or');
      },
    );
  });

  it.each([
    {
      collectionEvent: BoldDocumentEventName.PICK_UP,
      deliveryEvent: BoldDocumentEventName.DROP_OFF,
      format: 'current',
      generator: { label: BoldDocumentEventLabel.WASTE_GENERATOR },
      mapQuery: helpers.mapMassIDV2Query,
      recycler: { label: BoldDocumentEventLabel.RECYCLER },
    },
    {
      collectionEvent: 'OPEN',
      deliveryEvent: BoldDocumentEventName.MOVE,
      format: 'legacy',
      generator: {
        'metadata.attributes': {
          $elemMatch: { name: 'actor-type', value: 'SOURCE' },
        },
      },
      mapQuery: helpers.mapMassIDV1Query,
      recycler: {
        'metadata.attributes': {
          $elemMatch: { name: 'actor-type', value: 'RECYCLER' },
        },
      },
    },
  ])(
    'limits $format plate-exempt candidates to the matching occurrence details',
    ({ collectionEvent, deliveryEvent, generator, mapQuery, recycler }) => {
      const { massIDDocument } = new BoldStubsBuilder()
        .createMassIDDocuments()
        .build();
      const pickUpEvent = stubBoldMassIDPickUpEvent({
        metadataAttributes: [[LOCAL_WASTE_CLASSIFICATION_ID, '12 34 56']],
      });
      const dropOffEvent = stubBoldMassIDDropOffEvent();
      const recyclerEvent = stubDocumentEvent();
      const wasteGeneratorEvent = stubDocumentEvent();

      const { match } = mapQuery(massIDDocument, {
        dropOffEvent,
        pickUpEvent,
        recyclerEvent,
        vehicleLicensePlate: undefined,
        wasteGeneratorEvent,
      });

      expect(match).toMatchObject({
        $and: [
          {
            externalEvents: {
              $elemMatch: {
                $or: expect.any(Array),
                'address.id': pickUpEvent.address.id,
                externalCreatedAt: pickUpEvent.externalCreatedAt,
                name: collectionEvent,
              },
            },
          },
          {
            externalEvents: {
              $elemMatch: {
                'address.id': dropOffEvent.address.id,
                externalCreatedAt: dropOffEvent.externalCreatedAt,
                name: deliveryEvent,
              },
            },
          },
          {
            externalEvents: {
              $elemMatch: {
                ...generator,
                name: BoldDocumentEventName.ACTOR,
                'participant.id': wasteGeneratorEvent.participant.id,
              },
            },
          },
          {
            externalEvents: {
              $elemMatch: {
                ...recycler,
                name: BoldDocumentEventName.ACTOR,
                'participant.id': recyclerEvent.participant.id,
              },
            },
          },
        ],
        currentValue: massIDDocument.currentValue,
        dataSetName: massIDDocument.dataSetName,
        id: { $ne: massIDDocument.id },
        status: { $ne: DocumentStatus.CANCELLED },
        subtype: massIDDocument.subtype,
        type: massIDDocument.type,
      });
      expect(match.$and[0]?.externalEvents.$elemMatch).not.toHaveProperty([
        'metadata.attributes',
      ]);
    },
  );

  describe('fetchSimilarMassIDDocuments', () => {
    it('should call API with both new and old format queries and combine results', async () => {
      const { massIDDocument } = new BoldStubsBuilder()
        .createMassIDDocuments()
        .build();

      const newFormatDuplicates = [
        { id: 'new1', metadata: {}, status: 'OPEN' },
        { id: 'new2', metadata: {}, status: 'CANCELLED' },
      ];
      const oldFormatDuplicates = [
        { id: 'old1', metadata: {}, status: 'OPEN' },
      ];

      mockCheckDuplicateDocuments
        .mockResolvedValueOnce(newFormatDuplicates)
        .mockResolvedValueOnce(oldFormatDuplicates);

      const eventsData: helpers.EventsData = {
        dropOffEvent: stubBoldMassIDDropOffEvent(),
        pickUpEvent: stubBoldMassIDPickUpEvent(),
        recyclerEvent: stubDocumentEvent(),
        vehicleLicensePlate: 'ABC123',
        wasteGeneratorEvent: stubDocumentEvent(),
      };

      const result = await helpers.fetchSimilarMassIDDocuments({
        auditApiService: mockAuditApiService as unknown as AuditApiService,
        document: massIDDocument,
        eventsData,
      });

      expect(result).toEqual([...newFormatDuplicates, ...oldFormatDuplicates]);

      expect(mockCheckDuplicateDocuments).toHaveBeenCalledTimes(2);

      const { calls } = mockCheckDuplicateDocuments.mock;

      expect(calls.length).toBeGreaterThanOrEqual(2);

      expect(calls[0]![0].match.category).toBe(MASS_ID);

      expect(calls[1]![0].match.category).toBe('Mass');
    });
  });

  describe('createLicensePlateRegex', () => {
    it('should create a regex that matches the exact license plate value', () => {
      const licensePlate = 'ABC1234';
      const regex = helpers.createLicensePlateRegex(
        licensePlate as NonEmptyString,
      );

      const pattern = new RegExp(regex, 'i');

      expect(pattern.test('ABC1234')).toBe(true);
      expect(pattern.test('A-BC1234')).toBe(true);
      expect(pattern.test('ABC-1234')).toBe(true);
      expect(pattern.test('A B C 1 2 3 4')).toBe(true);
      expect(pattern.test(' \u00A0aBc-1234\t ')).toBe(true);
      expect(pattern.test('-ABC1234-')).toBe(true);
      expect(pattern.test(' ABC1234 extra ')).toBe(false);
      expect(pattern.test('ABC12')).toBe(false);
      expect(pattern.test('ABCD1234')).toBe(false);
    });

    it('should remove whitespace from the license plate value', () => {
      const licensePlate = ' A BC 123 4';
      const regex = helpers.createLicensePlateRegex(
        licensePlate as NonEmptyString,
      );

      const pattern = new RegExp(regex, 'i');

      expect(pattern.test('ABC1234')).toBe(true);
      expect(pattern.test('ABC-1234')).toBe(true);
      expect(pattern.test('ABC 1234')).toBe(true);
      expect(pattern.test('A-B-C-1-2-3-4')).toBe(true);
      expect(pattern.test('A B C 1 2 3 4')).toBe(true);
    });

    it('should escape special regex characters in the license plate', () => {
      const licensePlate = 'A.B*C(1)2?3';
      const regex = helpers.createLicensePlateRegex(
        licensePlate as NonEmptyString,
      );

      const pattern = new RegExp(regex, 'i');

      expect(pattern.test('A.B*C(1)2?3')).toBe(true);
      expect(pattern.test('A.B*C-(1)2-?3')).toBe(true);
      expect(pattern.test('ABC123')).toBe(false);
      expect(pattern.test('A.BDC(1)2?3')).toBe(false);
      expect(pattern.test('A,B*C(1)2?3')).toBe(false);
    });

    it('should match license plates ignoring hyphens and spaces', () => {
      const plateWithHyphen = 'ABC-123';
      const regexWithHyphen = helpers.createLicensePlateRegex(
        plateWithHyphen as NonEmptyString,
      );

      const patternWithHyphen = new RegExp(regexWithHyphen, 'i');

      expect(patternWithHyphen.test('ABC123')).toBe(true);
      expect(patternWithHyphen.test('A-BC-123')).toBe(true);
      expect(patternWithHyphen.test('A B C 1 2 3')).toBe(true);

      const plateNoHyphen = 'ABC123';
      const regexNoHyphen = helpers.createLicensePlateRegex(
        plateNoHyphen as NonEmptyString,
      );

      const patternNoHyphen = new RegExp(regexNoHyphen, 'i');

      expect(patternNoHyphen.test('ABC-123')).toBe(true);
      expect(patternNoHyphen.test('A-B-C-1-2-3')).toBe(true);
    });

    it('should be case-insensitive when using the i flag', () => {
      const licensePlate = 'ABC-123';
      const regex = helpers.createLicensePlateRegex(
        licensePlate as NonEmptyString,
      );

      const pattern = new RegExp(regex, 'i');

      expect(pattern.test('abc123')).toBe(true);
      expect(pattern.test('AbC123')).toBe(true);
      expect(pattern.test('ABC123')).toBe(true);
    });
  });
});
