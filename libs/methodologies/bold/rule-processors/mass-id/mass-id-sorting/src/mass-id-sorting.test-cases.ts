import type { RuleTestCase } from '@carrot-fndn/shared/rule/types';
import type { PartialDeep } from 'type-fest';

import { eventNameIsAnyOf } from '@carrot-fndn/shared/methodologies/bold/predicates';
import {
  type BoldExternalEventsObject,
  BoldStubsBuilder,
  MASS_ID_ACTOR_PARTICIPANTS,
  type StubBoldDocumentParameters,
  stubBoldEmissionAndCompostingMetricsEvent,
  stubBoldMassIDDropOffEvent,
  stubBoldMassIDSortingEvent,
  stubBoldMassIDTransportManifestEvent,
  stubBoldMassIDWeighingEvent,
  stubDocumentEvent,
  stubParticipant,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  type BoldDocument,
  type BoldDocumentEvent,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
  MassIDActorType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import {
  type AnyObject,
  DocumentEventAttributeFormat,
  type DocumentParticipant,
} from '@carrot-fndn/shared/types';
import { faker } from '@faker-js/faker';
import { addYears } from 'date-fns';

import {
  RESULT_COMMENTS,
  SORTING_TOLERANCE,
} from './mass-id-sorting.constants';
import { MassIDSortingProcessorErrors } from './mass-id-sorting.errors';

const processorErrors = new MassIDSortingProcessorErrors();

const { RECYCLER } = BoldDocumentEventLabel;
const {
  ACCREDITATION_CONTEXT,
  DROP_OFF,
  EMISSION_AND_COMPOSTING_METRICS,
  SORTING,
  TRANSPORT_MANIFEST,
  WEIGHING,
} = BoldDocumentEventName;
const { DEDUCTED_WEIGHT, DESCRIPTION, GROSS_WEIGHT, SORTING_FACTOR } =
  BoldAttributeName;
const { CUBIC_METER, KILOGRAM } = DocumentEventAttributeFormat;

// Helper functions to reduce duplication
const createAccreditationDocuments = (sortingFactor: number) =>
  new Map([
    [
      RECYCLER,
      {
        externalEventsMap: {
          [ACCREDITATION_CONTEXT]: stubDocumentEvent({
            name: ACCREDITATION_CONTEXT,
            participant: actorParticipants.get(MassIDActorType.RECYCLER)!,
          }),
          [EMISSION_AND_COMPOSTING_METRICS]:
            stubBoldEmissionAndCompostingMetricsEvent({
              metadataAttributes: [[SORTING_FACTOR, sortingFactor]],
              partialDocumentEvent: {
                participant: actorParticipants.get(MassIDActorType.RECYCLER)!,
              },
            }),
        },
      },
    ],
  ]);

const createWeightAttributes = (
  grossWeight: number,
  deductedWeight: number,
) => [
  {
    format: KILOGRAM,
    name: GROSS_WEIGHT,
    value: grossWeight,
  },
  {
    format: KILOGRAM,
    name: DEDUCTED_WEIGHT,
    value: deductedWeight,
  },
];

const createMassIDEvents = (
  valueBeforeSorting: number,
  grossWeight: number,
  deductedWeight: number,
  sortingValue?: number,
  includeDescription = true,
) => ({
  [DROP_OFF]: stubBoldMassIDDropOffEvent({
    partialDocumentEvent: {
      externalCreatedAt: DROP_OFF_EXTERNAL_CREATED_AT,
      value: valueBeforeSorting,
    },
  }),
  [SORTING]: stubBoldMassIDSortingEvent({
    metadataAttributes: [
      ...createWeightAttributes(grossWeight, deductedWeight),
      ...(includeDescription
        ? []
        : [[DESCRIPTION, undefined] as [BoldAttributeName, undefined]]),
    ],
    partialDocumentEvent: {
      externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
      ...(sortingValue !== undefined && { value: sortingValue }),
    },
  }),
});

const modifyDocumentEvents = (
  baseDocument: BoldDocument,
  eventModifiers: Record<string, unknown>,
): BoldDocument => ({
  ...baseDocument,
  externalEvents: baseDocument.externalEvents?.map((event) => {
    const eventName = String(event.name);

    return (eventModifiers[eventName] ?? event) as BoldDocumentEvent;
  }),
});

const createErrorTestCase = (
  scenario: string,
  documents: BoldDocument[],
  resultComment: string,
): MassIDSortingErrorTestCase => ({
  documents,
  massIDAuditDocument,
  resultComment,
  resultStatus: 'FAILED',
  scenario,
});

const createWeightAttributesWithFormat = (
  grossWeight: number,
  deductedWeight: number,
  grossFormat: DocumentEventAttributeFormat = KILOGRAM,
  deductedFormat: DocumentEventAttributeFormat = KILOGRAM,
) => [
  {
    format: grossFormat,
    name: GROSS_WEIGHT,
    value: grossWeight,
  },
  {
    format: deductedFormat,
    name: DEDUCTED_WEIGHT,
    value: deductedWeight,
  },
];

// Deterministic values for manifestExample test cases
const MANIFEST_SORTING_FACTOR = 0.3;
const MANIFEST_VALUE_BEFORE_SORTING = 100;
const MANIFEST_GROSS_WEIGHT = MANIFEST_VALUE_BEFORE_SORTING;
const MANIFEST_DEDUCTED_WEIGHT =
  MANIFEST_GROSS_WEIGHT * MANIFEST_SORTING_FACTOR;
const MANIFEST_SORTING_VALUE = MANIFEST_GROSS_WEIGHT - MANIFEST_DEDUCTED_WEIGHT;

const DROP_OFF_EXTERNAL_CREATED_AT = '2099-01-01T00:00:00.000Z';
const SORTING_EXTERNAL_CREATED_AT = '2099-01-01T01:00:00.000Z';

const sortingFactor = 0.3;
const valueBeforeSorting = 100;
const grossWeight = valueBeforeSorting;
const expectedDeductedWeight = grossWeight * sortingFactor;
const deductedWeight = expectedDeductedWeight;
const calculatedSortingValue = grossWeight - expectedDeductedWeight;
const wrongSortingValue = calculatedSortingValue + 0.15;
const delta = SORTING_TOLERANCE + 0.01;
const mismatchedDeductedWeight =
  expectedDeductedWeight > delta
    ? expectedDeductedWeight - delta
    : expectedDeductedWeight + delta;

const actorParticipants = new Map(
  MASS_ID_ACTOR_PARTICIPANTS.map((subtype) => [
    subtype,
    stubParticipant({ id: faker.string.uuid(), type: subtype }),
  ]),
);

const {
  massIDAuditDocument,
  massIDDocument,
  participantsAccreditationDocuments,
} = new BoldStubsBuilder()
  .createMassIDDocuments({
    externalEventsMap: {
      [DROP_OFF]: stubBoldMassIDDropOffEvent({
        partialDocumentEvent: {
          externalCreatedAt: DROP_OFF_EXTERNAL_CREATED_AT,
          value: 0,
        },
      }),
      [SORTING]: stubBoldMassIDSortingEvent({
        metadataAttributes: [
          {
            format: KILOGRAM,
            name: GROSS_WEIGHT,
            value: valueBeforeSorting,
          },
          {
            format: KILOGRAM,
            name: DEDUCTED_WEIGHT,
            value: faker.number.float({
              max: valueBeforeSorting / 2,
              min: 0.1,
            }),
          },
        ],
        partialDocumentEvent: {
          externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
        },
      }),
    },
    partialDocument: {
      externalCreatedAt: addYears(new Date(), 1).toISOString(),
    },
  })
  .createMassIDAuditDocuments()
  .createMethodologyDocument()
  .createParticipantAccreditationDocuments()
  .build();

interface MassIDSortingTestCase extends RuleTestCase {
  accreditationDocuments?: Map<string, StubBoldDocumentParameters> | undefined;
  actorParticipants: Map<string, DocumentParticipant>;
  massIDEvents: BoldExternalEventsObject;
  partialDocument: PartialDeep<BoldDocument>;
  resultContent?: AnyObject;
}

export const massIDSortingTestCases: MassIDSortingTestCase[] = [
  {
    accreditationDocuments: createAccreditationDocuments(0.01),
    actorParticipants,
    massIDEvents: {
      ...createMassIDEvents(100, 100, 1, 99),
      [TRANSPORT_MANIFEST]: undefined,
      [WEIGHING]: stubBoldMassIDWeighingEvent({
        partialDocumentEvent: {
          externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
          value: 110,
        },
      }),
    },
    partialDocument: {
      ...massIDDocument,
      currentValue: 99,
      externalEvents: [
        stubBoldMassIDTransportManifestEvent({
          partialDocumentEvent: {
            externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
            value: 100,
          },
        }),
      ],
    },
    resultComment: RESULT_COMMENTS.failed.GROSS_WEIGHT_MISMATCH(100, 110),
    resultStatus: 'FAILED',
    scenario: 'only the tied manifest matches sorting gross weight',
  },
  ...[
    { deducted: 1.1, difference: 0, gross: 10, remaining: 8.9 },
    { deducted: 10.1, difference: 0, gross: 100, remaining: 89.9 },
    { deducted: 20.1, difference: 0, gross: 200, remaining: 179.9 },
    { deducted: 0.9, difference: 0, gross: 10, remaining: 9.1 },
    { deducted: 1.099, difference: 0, gross: 10, remaining: 8.901 },
    { deducted: 1.1, difference: 0.1, gross: 10, remaining: 9 },
  ].map(
    ({ deducted, difference, gross, remaining }): MassIDSortingTestCase => ({
      accreditationDocuments: createAccreditationDocuments(0.1),
      actorParticipants,
      massIDEvents: createMassIDEvents(gross, gross, deducted, remaining),
      partialDocument: {
        ...massIDDocument,
        currentValue: remaining,
        externalEvents: undefined,
      },
      resultComment:
        RESULT_COMMENTS.passed.SORTING_VALUE_WITHIN_TOLERANCE(difference),
      resultStatus: 'PASSED',
      scenario: `Gross ${gross}, deducted ${deducted}, remaining ${remaining}`,
    }),
  ),
  {
    accreditationDocuments: createAccreditationDocuments(0.1),
    actorParticipants,
    massIDEvents: createMassIDEvents(10, 10, 1.101, 8.899),
    partialDocument: {
      ...massIDDocument,
      currentValue: 8.899,
      externalEvents: undefined,
    },
    resultComment: RESULT_COMMENTS.failed.DEDUCTED_WEIGHT_MISMATCH(1.101, 1),
    resultContent: {
      crossValidation: { deductedWeight: 1.101, expectedDeductedWeight: 1 },
    },
    resultStatus: 'FAILED',
    scenario: 'Deducted weight is 0.001 kg above the allowed tolerance',
  },
  {
    accreditationDocuments: createAccreditationDocuments(0.1),
    actorParticipants,
    massIDEvents: createMassIDEvents(10, 10, 1.1, 8.799),
    partialDocument: {
      ...massIDDocument,
      currentValue: 8.799,
      externalEvents: undefined,
    },
    resultComment:
      RESULT_COMMENTS.failed.SORTING_VALUE_EXCEEDS_TOLERANCE(0.101),
    resultContent: {
      crossValidation: { expectedSortingValue: 8.9, sortingValue: 8.799 },
    },
    resultStatus: 'FAILED',
    scenario: 'Remaining value is 0.001 kg outside the allowed tolerance',
  },
  {
    accreditationDocuments: createAccreditationDocuments(0.1),
    actorParticipants,
    massIDEvents: createMassIDEvents(100, 100.05, 10.005, 90.045),
    partialDocument: {
      ...massIDDocument,
      currentValue: 90.045,
      externalEvents: undefined,
    },
    resultComment:
      'The "Gross Weight" (100.05 kg) must exactly match the previous event value (100 kg).',
    resultStatus: 'FAILED',
    scenario: 'Gross weight differs by 0.05 kg',
  },
  {
    actorParticipants,
    manifestFields: { includeCurrentValue: true, includeValue: true },
    massIDEvents: createMassIDEvents(
      valueBeforeSorting,
      grossWeight,
      deductedWeight,
      calculatedSortingValue,
      false,
    ),
    partialDocument: {
      ...massIDDocument,
      currentValue: calculatedSortingValue,
      externalEvents: undefined,
    },
    resultComment: RESULT_COMMENTS.failed.MISSING_SORTING_DESCRIPTION,
    resultStatus: 'FAILED',
    scenario: 'The sorting description is missing',
  },
  {
    accreditationDocuments: createAccreditationDocuments(
      MANIFEST_SORTING_FACTOR,
    ),
    actorParticipants,
    manifestExample: true,
    manifestFields: { includeCurrentValue: true, includeValue: true },
    massIDEvents: createMassIDEvents(
      MANIFEST_VALUE_BEFORE_SORTING,
      MANIFEST_GROSS_WEIGHT,
      MANIFEST_DEDUCTED_WEIGHT,
      MANIFEST_SORTING_VALUE,
    ),
    partialDocument: {
      ...massIDDocument,
      currentValue: MANIFEST_SORTING_VALUE,
      externalEvents: undefined,
    },
    resultComment: RESULT_COMMENTS.passed.SORTING_VALUE_WITHIN_TOLERANCE(0),
    resultStatus: 'PASSED',
    scenario:
      'The sorting value calculation difference is less or equal to 0.1',
  },
  {
    accreditationDocuments: createAccreditationDocuments(sortingFactor),
    actorParticipants,
    manifestFields: { includeCurrentValue: true, includeValue: true },
    massIDEvents: createMassIDEvents(
      valueBeforeSorting,
      grossWeight,
      deductedWeight,
      calculatedSortingValue,
    ),
    partialDocument: {
      ...massIDDocument,
      currentValue: calculatedSortingValue + 1,
      externalEvents: undefined,
    },
    resultComment: RESULT_COMMENTS.failed.DOCUMENT_VALUE_MISMATCH(
      calculatedSortingValue + 1,
      calculatedSortingValue,
    ),
    resultStatus: 'FAILED',
    scenario:
      'The document current value does not match the sorting event value',
  },
  {
    accreditationDocuments: createAccreditationDocuments(sortingFactor),
    actorParticipants,
    manifestExample: true,
    massIDEvents: createMassIDEvents(
      valueBeforeSorting,
      grossWeight,
      deductedWeight,
      wrongSortingValue,
    ),
    partialDocument: {
      ...massIDDocument,
      currentValue: wrongSortingValue,
      externalEvents: undefined,
    },
    resultComment: RESULT_COMMENTS.failed.SORTING_VALUE_EXCEEDS_TOLERANCE(0.15),
    resultContent: {
      crossValidation: {
        expectedSortingValue: Number(calculatedSortingValue.toFixed(3)),
        sortingValue: wrongSortingValue,
      },
    },
    resultStatus: 'FAILED',
    scenario: 'The sorting value calculation difference is greater than 0.1',
  },
  {
    accreditationDocuments: createAccreditationDocuments(sortingFactor),
    actorParticipants,
    manifestFields: { includeCurrentValue: true, includeValue: true },
    massIDEvents: createMassIDEvents(
      valueBeforeSorting,
      grossWeight,
      mismatchedDeductedWeight,
      calculatedSortingValue,
    ),
    partialDocument: {
      ...massIDDocument,
      currentValue: calculatedSortingValue,
      externalEvents: undefined,
    },
    resultComment: RESULT_COMMENTS.failed.DEDUCTED_WEIGHT_MISMATCH(
      mismatchedDeductedWeight,
      Number((grossWeight * sortingFactor).toFixed(3)),
    ),
    resultContent: {
      crossValidation: {
        deductedWeight: mismatchedDeductedWeight,
        expectedDeductedWeight: Number(
          (grossWeight * sortingFactor).toFixed(3),
        ),
      },
    },
    resultStatus: 'FAILED',
    scenario:
      'The deducted weight does not match the expected value based on sorting factor',
  },
  {
    accreditationDocuments: createAccreditationDocuments(sortingFactor),
    actorParticipants,
    massIDEvents: createMassIDEvents(
      valueBeforeSorting,
      grossWeight + 0.2,
      (grossWeight + 0.2) * sortingFactor,
      calculatedSortingValue,
    ),
    partialDocument: {
      ...massIDDocument,
      currentValue: calculatedSortingValue,
      externalEvents: undefined,
    },
    resultComment: RESULT_COMMENTS.failed.GROSS_WEIGHT_MISMATCH(
      grossWeight + 0.2,
      valueBeforeSorting,
    ),
    resultStatus: 'FAILED',
    scenario: 'The gross weight does not match the previous event value',
  },
];

const invalidSortingValue = new BoldStubsBuilder()
  .createMassIDDocuments({
    externalEventsMap: {
      [DROP_OFF]: stubBoldMassIDDropOffEvent({
        partialDocumentEvent: {
          externalCreatedAt: DROP_OFF_EXTERNAL_CREATED_AT,
        },
      }),
      [SORTING]: stubBoldMassIDSortingEvent({
        metadataAttributes: [
          {
            format: KILOGRAM,
            name: GROSS_WEIGHT,
            value: faker.number.float({ min: 1 }),
          },
          {
            format: KILOGRAM,
            name: DEDUCTED_WEIGHT,
            value: faker.number.float({ min: 0.1 }),
          },
        ],
        partialDocumentEvent: {
          externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
          value: 0,
        },
      }),
    },
    partialDocument: {
      externalCreatedAt: addYears(new Date(), 1).toISOString(),
    },
  })
  .createMassIDAuditDocuments()
  .createMethodologyDocument()
  .createParticipantAccreditationDocuments()
  .build();

interface MassIDSortingErrorTestCase extends RuleTestCase {
  documents: BoldDocument[];
  lambdaShouldReject?: boolean;
  massIDAuditDocument: BoldDocument;
}

export const massIDSortingErrorTestCases: MassIDSortingErrorTestCase[] = [
  {
    ...createErrorTestCase(
      'The MassID document does not exist',
      [...participantsAccreditationDocuments.values()],
      processorErrors.ERROR_MESSAGE.MASS_ID_DOCUMENT_NOT_FOUND,
    ),
    lambdaShouldReject: true,
  },
  createErrorTestCase(
    'The MassID document does not contain external events',
    [
      { ...massIDDocument, externalEvents: [] },
      ...participantsAccreditationDocuments.values(),
    ],
    processorErrors.ERROR_MESSAGE.MISSING_EXTERNAL_EVENTS,
  ),
  {
    ...createErrorTestCase(
      `The ${RECYCLER} accreditation does not exist`,
      [massIDDocument],
      processorErrors.ERROR_MESSAGE.MISSING_RECYCLER_ACCREDITATION_DOCUMENT,
    ),
    lambdaShouldReject: true,
  },
  createErrorTestCase(
    `The MassID document does not contain a ${SORTING} event`,
    [
      {
        ...massIDDocument,
        externalEvents: massIDDocument.externalEvents?.filter(
          (event) => event.name !== SORTING.toString(),
        ),
      },
      ...participantsAccreditationDocuments.values(),
    ],
    processorErrors.ERROR_MESSAGE.MISSING_SORTING_EVENT,
  ),
  {
    ...createErrorTestCase(
      'The value after sorting is not valid',
      [
        invalidSortingValue.massIDDocument,
        invalidSortingValue.massIDAuditDocument,
        ...invalidSortingValue.participantsAccreditationDocuments.values(),
      ],
      processorErrors.ERROR_MESSAGE.INVALID_VALUE_AFTER_SORTING(0),
    ),
    massIDAuditDocument: invalidSortingValue.massIDAuditDocument,
  },
  createErrorTestCase(
    `The ${RECYCLER} accreditation does not contain a ${SORTING_FACTOR} attribute`,
    [
      modifyDocumentEvents(massIDDocument, {
        [String(SORTING)]: stubBoldMassIDSortingEvent({
          metadataAttributes: createWeightAttributes(
            valueBeforeSorting,
            deductedWeight,
          ),
          partialDocumentEvent: {
            value: massIDDocument.externalEvents?.find(
              eventNameIsAnyOf([DROP_OFF]),
            )?.value,
          },
        }),
      }),
      {
        ...participantsAccreditationDocuments.get(RECYCLER),
        externalEvents: participantsAccreditationDocuments
          .get(RECYCLER)
          ?.externalEvents?.filter(
            (event) => !event.name.includes(EMISSION_AND_COMPOSTING_METRICS),
          ),
      } as BoldDocument,
      ...[...participantsAccreditationDocuments.entries()]
        .filter(([participantType]) => participantType !== RECYCLER)
        .map(([, document]) => document),
    ],
    processorErrors.ERROR_MESSAGE.MISSING_SORTING_FACTOR,
  ),
  createErrorTestCase(
    'The value before sorting is not greater than 0',
    [massIDDocument, ...participantsAccreditationDocuments.values()],
    processorErrors.ERROR_MESSAGE.INVALID_VALUE_BEFORE_SORTING(0),
  ),
  createErrorTestCase(
    'The gross weight has invalid format',
    [
      modifyDocumentEvents(massIDDocument, {
        [String(DROP_OFF)]: {
          ...massIDDocument.externalEvents?.find(
            (e) => e.name === String(DROP_OFF),
          ),
          value: valueBeforeSorting,
        },
        [String(SORTING)]: stubBoldMassIDSortingEvent({
          metadataAttributes: createWeightAttributesWithFormat(
            10,
            deductedWeight,
            CUBIC_METER,
            KILOGRAM,
          ),
          partialDocumentEvent: {
            externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
            value: calculatedSortingValue,
          },
        }),
      }),
      ...participantsAccreditationDocuments.values(),
    ],
    processorErrors.ERROR_MESSAGE.INVALID_GROSS_WEIGHT_FORMAT,
  ),
  createErrorTestCase(
    'The deducted weight has invalid format',
    [
      modifyDocumentEvents(massIDDocument, {
        [String(DROP_OFF)]: {
          ...massIDDocument.externalEvents?.find(
            (e) => e.name === String(DROP_OFF),
          ),
          value: valueBeforeSorting,
        },
        [String(SORTING)]: stubBoldMassIDSortingEvent({
          metadataAttributes: createWeightAttributesWithFormat(
            valueBeforeSorting,
            5,
            KILOGRAM,
            CUBIC_METER,
          ),
          partialDocumentEvent: {
            externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
            value: calculatedSortingValue,
          },
        }),
      }),
      ...participantsAccreditationDocuments.values(),
    ],
    processorErrors.ERROR_MESSAGE.INVALID_DEDUCTED_WEIGHT_FORMAT,
  ),
  createErrorTestCase(
    'The gross weight is not greater than 0',
    [
      modifyDocumentEvents(massIDDocument, {
        [String(DROP_OFF)]: {
          ...massIDDocument.externalEvents?.find(
            (e) => e.name === String(DROP_OFF),
          ),
          value: valueBeforeSorting,
        },
        [String(SORTING)]: stubBoldMassIDSortingEvent({
          metadataAttributes: createWeightAttributes(0, deductedWeight),
          partialDocumentEvent: {
            externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
            value: calculatedSortingValue,
          },
        }),
      }),
      ...participantsAccreditationDocuments.values(),
    ],
    processorErrors.ERROR_MESSAGE.INVALID_GROSS_WEIGHT(0),
  ),
  createErrorTestCase(
    'The deducted weight is not greater than 0',
    [
      modifyDocumentEvents(massIDDocument, {
        [String(DROP_OFF)]: {
          ...massIDDocument.externalEvents?.find(
            (e) => e.name === String(DROP_OFF),
          ),
          value: valueBeforeSorting,
        },
        [String(SORTING)]: stubBoldMassIDSortingEvent({
          metadataAttributes: createWeightAttributes(valueBeforeSorting, 0),
          partialDocumentEvent: {
            externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
            value: calculatedSortingValue,
          },
        }),
      }),
      ...participantsAccreditationDocuments.values(),
    ],
    processorErrors.ERROR_MESSAGE.INVALID_DEDUCTED_WEIGHT(0),
  ),
  createErrorTestCase(
    'The gross weight has valid value but invalid format',
    [
      modifyDocumentEvents(massIDDocument, {
        [String(DROP_OFF)]: {
          ...massIDDocument.externalEvents?.find(
            (e) => e.name === String(DROP_OFF),
          ),
          value: valueBeforeSorting,
        },
        [String(SORTING)]: stubBoldMassIDSortingEvent({
          metadataAttributes: createWeightAttributesWithFormat(
            15,
            8,
            CUBIC_METER,
            KILOGRAM,
          ),
          partialDocumentEvent: {
            externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
            value: 7,
          },
        }),
      }),
      ...participantsAccreditationDocuments.values(),
    ],
    processorErrors.ERROR_MESSAGE.INVALID_GROSS_WEIGHT_FORMAT,
  ),
  createErrorTestCase(
    'The deducted weight has valid value but invalid format',
    [
      modifyDocumentEvents(massIDDocument, {
        [String(DROP_OFF)]: {
          ...massIDDocument.externalEvents?.find(
            (e) => e.name === String(DROP_OFF),
          ),
          value: valueBeforeSorting,
        },
        [String(SORTING)]: stubBoldMassIDSortingEvent({
          metadataAttributes: createWeightAttributesWithFormat(
            15,
            8,
            KILOGRAM,
            CUBIC_METER,
          ),
          partialDocumentEvent: {
            externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
            value: 7,
          },
        }),
      }),
      ...participantsAccreditationDocuments.values(),
    ],
    processorErrors.ERROR_MESSAGE.INVALID_DEDUCTED_WEIGHT_FORMAT,
  ),
  createErrorTestCase(
    'The deducted weight is greater than or equal to gross weight',
    [
      modifyDocumentEvents(massIDDocument, {
        [String(DROP_OFF)]: {
          ...massIDDocument.externalEvents?.find(
            (e) => e.name === String(DROP_OFF),
          ),
          value: valueBeforeSorting,
        },
        [String(SORTING)]: stubBoldMassIDSortingEvent({
          metadataAttributes: createWeightAttributes(5, 10),
          partialDocumentEvent: {
            externalCreatedAt: SORTING_EXTERNAL_CREATED_AT,
            value: calculatedSortingValue,
          },
        }),
      }),
      ...participantsAccreditationDocuments.values(),
    ],
    processorErrors.ERROR_MESSAGE.INVALID_WEIGHT_COMPARISON(10, 5),
  ),
];
