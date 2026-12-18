import { seedDocument } from '@carrot-fndn/shared/document/seeds';
import { AuditApiService } from '@carrot-fndn/shared/methodologies/audit-api';
import {
  BoldStubsBuilder,
  stubBoldMassIDDropOffEvent,
  stubBoldMassIDPickUpEvent,
  stubDocument,
  stubDocumentEvent,
  stubDocumentEventWithMetadataAttributes,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
  BoldVehicleType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import {
  type InboundDocument,
  type LicensePlate,
  type NonEmptyString,
} from '@carrot-fndn/shared/types';

import {
  type EventsData,
  fetchSimilarMassIDDocuments,
} from './waste-mass-is-unique.helpers';

vi.setConfig({ hookTimeout: 60_000, testTimeout: 60_000 });

const { ACTOR } = BoldDocumentEventName;
const { RECYCLER, WASTE_GENERATOR } = BoldDocumentEventLabel;
const { DROP_OFF, MOVE, PICK_UP } = BoldDocumentEventName;
const { VEHICLE_LICENSE_PLATE, VEHICLE_TYPE } = BoldAttributeName;

describe('Waste Mass Is Unique Helpers E2E', () => {
  let auditApiService: AuditApiService;
  let v2DocumentId: NonEmptyString;
  let v2DocumentStub: InboundDocument;

  const vehicleLicensePlate = 'ABC1D23' as LicensePlate;
  const eventsData: EventsData = {
    dropOffEvent: stubBoldMassIDDropOffEvent(),
    pickUpEvent: stubBoldMassIDPickUpEvent({
      metadataAttributes: [
        {
          name: VEHICLE_LICENSE_PLATE,
          value: vehicleLicensePlate,
        },
      ],
    }),
    recyclerEvent: stubDocumentEvent({
      label: RECYCLER,
      name: ACTOR,
    }),
    vehicleLicensePlate,
    wasteGeneratorEvent: stubDocumentEvent({
      label: WASTE_GENERATOR,
      name: ACTOR,
    }),
  };

  beforeAll(async () => {
    auditApiService = new AuditApiService();

    const { massIDDocument } = new BoldStubsBuilder()
      .createMassIDDocuments({
        externalEventsMap: {
          [`${ACTOR}-${RECYCLER}`]: eventsData.recyclerEvent,
          [`${ACTOR}-${WASTE_GENERATOR}`]: eventsData.wasteGeneratorEvent,
          [DROP_OFF]: eventsData.dropOffEvent,
          [PICK_UP]: eventsData.pickUpEvent,
        },
      })
      .build();

    v2DocumentStub = massIDDocument;

    v2DocumentId = await seedDocument({
      partialDocument: v2DocumentStub,
    });
  });

  describe('fetchSimilarMassIDDocuments', () => {
    it('should return an empty array when no similar documents are found', async () => {
      const { massIDDocument } = new BoldStubsBuilder()
        .createMassIDDocuments()
        .build();

      const result = await fetchSimilarMassIDDocuments({
        auditApiService,
        document: massIDDocument,
        eventsData: {
          dropOffEvent: stubBoldMassIDDropOffEvent(),
          pickUpEvent: stubBoldMassIDPickUpEvent(),
          recyclerEvent: stubDocumentEvent({
            label: RECYCLER,
            name: ACTOR,
          }),
          vehicleLicensePlate: 'DEF2G45' as LicensePlate,
          wasteGeneratorEvent: stubDocumentEvent({
            label: WASTE_GENERATOR,
            name: ACTOR,
          }),
        },
      });

      expect(result).toEqual([]);
    });

    it('should return a list of similar documents when similar documents are found', async () => {
      const duplicatedDocumentId = await seedDocument({
        partialDocument: v2DocumentStub,
      });

      const result = await fetchSimilarMassIDDocuments({
        auditApiService,
        document: v2DocumentStub,
        eventsData,
      });

      expect(result).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: duplicatedDocumentId,
            status: expect.any(String),
          }),
          expect.objectContaining({
            id: v2DocumentId,
            status: expect.any(String),
          }),
        ]),
      );
    });

    it('should find a similar v1 document with a padded license plate', async () => {
      const v1DocumentStub = stubDocument({
        category: 'Mass',
        currentValue: v2DocumentStub.currentValue,
        dataSetName: v2DocumentStub.dataSetName,
        externalEvents: [
          stubDocumentEventWithMetadataAttributes(
            {
              ...eventsData.pickUpEvent,
              name: 'OPEN',
            },
            [
              [
                'vehicle-license-plate' as BoldAttributeName,
                ' \u00A0abc-1d23\t ',
              ],
            ],
          ),
          stubDocumentEventWithMetadataAttributes(
            {
              ...eventsData.dropOffEvent,
              name: MOVE,
            },
            [['move-type' as BoldAttributeName, 'Drop-off']],
          ),
          stubDocumentEventWithMetadataAttributes(
            {
              ...eventsData.recyclerEvent,
              name: ACTOR,
            },
            [['actor-type' as BoldAttributeName, 'RECYCLER']],
          ),
          stubDocumentEventWithMetadataAttributes(
            {
              ...eventsData.wasteGeneratorEvent,
              name: ACTOR,
            },
            [['actor-type' as BoldAttributeName, 'SOURCE']],
          ),
        ],
        subtype: v2DocumentStub.subtype,
        type: v2DocumentStub.type,
      });

      const v1DocumentId = await seedDocument({
        partialDocument: v1DocumentStub,
      });

      const result = await fetchSimilarMassIDDocuments({
        auditApiService,
        document: v2DocumentStub,
        eventsData,
      });

      expect(result).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: v1DocumentId }),
          expect.objectContaining({ id: v2DocumentId }),
        ]),
      );
    });

    it('finds another active MassID for a plate-exempt pickup and excludes the audited MassID', async () => {
      const pickUpEvent = stubBoldMassIDPickUpEvent({
        metadataAttributes: [
          [VEHICLE_LICENSE_PLATE, undefined],
          [VEHICLE_TYPE, BoldVehicleType.BICYCLE],
        ],
      });
      const plateExemptDocument = {
        ...v2DocumentStub,
        externalEvents: v2DocumentStub.externalEvents?.map((event) =>
          event.name === (PICK_UP as string) ? pickUpEvent : event,
        ),
      };
      const [subjectID, candidateID] = await Promise.all([
        seedDocument({ partialDocument: plateExemptDocument }),
        seedDocument({ partialDocument: plateExemptDocument }),
      ]);

      const result = await fetchSimilarMassIDDocuments({
        auditApiService,
        document: { ...plateExemptDocument, id: subjectID },
        eventsData: {
          ...eventsData,
          pickUpEvent,
          vehicleLicensePlate: undefined,
        },
      });

      expect(result).toEqual([{ id: candidateID, status: 'OPEN' }]);
    });
  });
});
