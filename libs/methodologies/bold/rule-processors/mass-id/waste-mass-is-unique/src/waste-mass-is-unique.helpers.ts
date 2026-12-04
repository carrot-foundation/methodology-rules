import {
  getNonEmptyString,
  normalizeString,
} from '@carrot-fndn/shared/helpers';
import {
  type ApiDocumentCheckDuplicatesResponse,
  AuditApiService,
} from '@carrot-fndn/shared/methodologies/audit-api';
import { getEventAttributeValue } from '@carrot-fndn/shared/methodologies/bold/getters';
import {
  BoldAttributeName,
  type BoldDocument,
  type BoldDocumentEvent,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { type NonEmptyString } from '@carrot-fndn/shared/types';

const { LOCAL_WASTE_CLASSIFICATION_ID, VEHICLE_LICENSE_PLATE } =
  BoldAttributeName;
const { ACTOR, DROP_OFF, MOVE, PICK_UP } = BoldDocumentEventName;
const { RECYCLER, WASTE_GENERATOR } = BoldDocumentEventLabel;
// Keep MongoDB's regex whitespace aligned with JavaScript's normalizeString.
const WASTE_CODE_WHITESPACE =
  '\t-\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF';

export type EventsData = {
  dropOffEvent: BoldDocumentEvent;
  pickUpEvent: BoldDocumentEvent;
  recyclerEvent: BoldDocumentEvent;
  vehicleLicensePlate: NonEmptyString;
  wasteGeneratorEvent: BoldDocumentEvent;
};

export const createLicensePlateRegex = (
  licensePlate: NonEmptyString,
): string => {
  const normalizedValue = licensePlate
    .replaceAll(/\s+/g, '')
    .replaceAll('-', '');

  let escapedPattern = '';

  for (const char of normalizedValue) {
    const escapedChar = char.replaceAll(
      /[$()*+./?[\\\]^{|}-]/g,
      String.raw`\$&`,
    );

    escapedPattern += `${escapedChar}[-\\s]*`;
  }

  return `^${escapedPattern.slice(0, -6)}$`;
};

/* v8 ignore next */
export const createAuditApiService = (): AuditApiService =>
  new AuditApiService();

const matchWasteCode = (pickUpEvent: BoldDocumentEvent) => {
  const wasteCode = getNonEmptyString(
    getEventAttributeValue(pickUpEvent, LOCAL_WASTE_CLASSIFICATION_ID),
  );

  if (wasteCode === undefined) {
    return {};
  }

  const escapedCharacters = [...normalizeString(wasteCode)].map((character) =>
    character
      .replace(/[$()*+.?[\\\]^{|}]/, String.raw`\$&`)
      // MongoDB rejects literal null bytes in regex patterns.
      .replace('\u0000', String.raw`\x00`),
  );
  const optionalWhitespace = `[${WASTE_CODE_WHITESPACE}]*`;
  const spacedCode = escapedCharacters.join(optionalWhitespace);
  const codePattern = `^${optionalWhitespace}${spacedCode}${optionalWhitespace}$`;

  const wasteCodeAttribute = ($regex: string) => ({
    name: LOCAL_WASTE_CLASSIFICATION_ID,
    value: { $not: { $type: 'array' }, $regex },
  });

  // Keep the existing match for candidates without a usable code.
  return {
    $or: [
      {
        'metadata.attributes': {
          $elemMatch: wasteCodeAttribute(codePattern),
        },
      },
      {
        'metadata.attributes': {
          $not: {
            $elemMatch: wasteCodeAttribute(`[^${WASTE_CODE_WHITESPACE}]`),
          },
        },
      },
    ],
  };
};

export const mapMassIDV2Query = (
  document: BoldDocument,
  requiredData: EventsData,
) => {
  const {
    dropOffEvent,
    pickUpEvent,
    recyclerEvent,
    vehicleLicensePlate,
    wasteGeneratorEvent,
  } = requiredData;

  const licensePlateRegex = createLicensePlateRegex(vehicleLicensePlate);

  return {
    match: {
      $and: [
        {
          externalEvents: {
            $elemMatch: {
              'address.id': pickUpEvent.address.id,
              externalCreatedAt: pickUpEvent.externalCreatedAt,
              'metadata.attributes': {
                $elemMatch: {
                  name: VEHICLE_LICENSE_PLATE,
                  value: { $options: 'i', $regex: licensePlateRegex },
                },
              },
              ...matchWasteCode(pickUpEvent),
              name: PICK_UP,
            },
          },
        },
        {
          externalEvents: {
            $elemMatch: {
              'address.id': dropOffEvent.address.id,
              externalCreatedAt: dropOffEvent.externalCreatedAt,
              name: DROP_OFF,
            },
          },
        },
        {
          externalEvents: {
            $elemMatch: {
              label: WASTE_GENERATOR,
              name: ACTOR,
              'participant.id': wasteGeneratorEvent.participant.id,
            },
          },
        },
        {
          externalEvents: {
            $elemMatch: {
              label: RECYCLER,
              name: ACTOR,
              'participant.id': recyclerEvent.participant.id,
            },
          },
        },
      ],
      category: document.category,
      currentValue: document.currentValue,
      dataSetName: document.dataSetName,
      subtype: document.subtype,
      type: document.type,
    },
  };
};

export const mapMassIDV1Query = (
  document: BoldDocument,
  events: EventsData,
) => {
  const {
    dropOffEvent,
    pickUpEvent,
    recyclerEvent,
    vehicleLicensePlate,
    wasteGeneratorEvent,
  } = events;

  const licensePlateRegex = createLicensePlateRegex(vehicleLicensePlate);

  return {
    match: {
      $and: [
        {
          externalEvents: {
            $elemMatch: {
              'address.id': pickUpEvent.address.id,
              externalCreatedAt: pickUpEvent.externalCreatedAt,
              'metadata.attributes': {
                $elemMatch: {
                  name: 'vehicle-license-plate',
                  value: { $options: 'i', $regex: licensePlateRegex },
                },
              },
              ...matchWasteCode(pickUpEvent),
              name: 'OPEN',
            },
          },
        },
        {
          externalEvents: {
            $elemMatch: {
              'address.id': dropOffEvent.address.id,
              externalCreatedAt: dropOffEvent.externalCreatedAt,
              'metadata.attributes': {
                $elemMatch: {
                  name: 'move-type',
                  value: 'Drop-off',
                },
              },
              name: MOVE,
            },
          },
        },
        {
          externalEvents: {
            $elemMatch: {
              'metadata.attributes': {
                $elemMatch: {
                  name: 'actor-type',
                  value: 'SOURCE',
                },
              },
              name: ACTOR,
              'participant.id': wasteGeneratorEvent.participant.id,
            },
          },
        },
        {
          externalEvents: {
            $elemMatch: {
              'metadata.attributes': {
                $elemMatch: {
                  name: 'actor-type',
                  value: 'RECYCLER',
                },
              },
              name: ACTOR,
              'participant.id': recyclerEvent.participant.id,
            },
          },
        },
      ],
      category: 'Mass',
      currentValue: document.currentValue,
      dataSetName: document.dataSetName,
      subtype: document.subtype,
      type: document.type,
    },
  };
};

export const fetchSimilarMassIDDocuments = async ({
  auditApiService,
  document,
  eventsData,
}: {
  auditApiService: AuditApiService;
  document: BoldDocument;
  eventsData: EventsData;
}): Promise<ApiDocumentCheckDuplicatesResponse[]> => {
  const v2FormatQuery = mapMassIDV2Query(document, eventsData);
  const v1FormatQuery = mapMassIDV1Query(document, eventsData);

  const [v2FormattedDuplicates, v1FormattedDuplicates] = await Promise.all([
    auditApiService.checkDuplicateDocuments(v2FormatQuery),
    auditApiService.checkDuplicateDocuments(v1FormatQuery),
  ]);

  return [...v2FormattedDuplicates, ...v1FormattedDuplicates];
};
