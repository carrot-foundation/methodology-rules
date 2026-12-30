import type { ApiDocumentCheckDuplicatesResponse } from '@carrot-fndn/shared/methodologies/audit-api';
import type { RuleTestCase } from '@carrot-fndn/shared/rule/types';

import {
  BoldStubsBuilder,
  stubBoldMassIDPickUpEvent,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  type BoldDocument,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
  BoldVehicleType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { DocumentStatus } from '@carrot-fndn/shared/types';

import { RESULT_COMMENTS } from './waste-mass-is-unique.constants';
import { WasteMassIsUniqueProcessorErrors } from './waste-mass-is-unique.errors';
import { WASTE_MASS_IS_UNIQUE_FINDINGS } from './waste-mass-is-unique.findings';
import { ruleDefinition } from './waste-mass-is-unique.rule-definition';

type WasteMassIsUniqueFindingCode =
  `${typeof ruleDefinition.slug}.${Parameters<typeof WASTE_MASS_IS_UNIQUE_FINDINGS.finding>[0]}`;

const { CANCELLED, OPEN } = DocumentStatus;
const { DROP_OFF, PICK_UP } = BoldDocumentEventName;
const { RECYCLER, WASTE_GENERATOR } = BoldDocumentEventLabel;
const { VEHICLE_LICENSE_PLATE, VEHICLE_TYPE } = BoldAttributeName;

export const truckPickUpEvent = (plate?: string) =>
  stubBoldMassIDPickUpEvent({
    metadataAttributes: [
      [VEHICLE_LICENSE_PLATE, plate],
      [VEHICLE_TYPE, BoldVehicleType.TRUCK],
    ],
  });

interface WasteMassIsUniqueTestCase extends RuleTestCase {
  newDuplicateDocuments: ApiDocumentCheckDuplicatesResponse[];
  oldDuplicateDocuments: ApiDocumentCheckDuplicatesResponse[];
}

export const wasteMassIsUniqueTestCases: WasteMassIsUniqueTestCase[] = [
  {
    newDuplicateDocuments: [],
    oldDuplicateDocuments: [],
    resultComment: RESULT_COMMENTS.passed.NO_DUPLICATES_FOUND,
    resultStatus: 'PASSED',
    scenario: 'The document is unique',
  },
  {
    newDuplicateDocuments: [
      { id: 'cancelled-mass-1', status: CANCELLED },
      { id: 'cancelled-mass-2', status: CANCELLED },
    ],
    oldDuplicateDocuments: [{ id: 'cancelled-mass-1', status: CANCELLED }],
    resultComment: RESULT_COMMENTS.passed.ONLY_CANCELLED_DUPLICATES(2, 2),
    resultStatus: 'PASSED',
    scenario: 'Only cancelled duplicates were found, including a repeated ID',
  },
  {
    newDuplicateDocuments: [{ id: 'other-mass', status: OPEN }],
    oldDuplicateDocuments: [],
    resultComment: RESULT_COMMENTS.failed.VALID_DUPLICATE_FOUND(1, 1),
    resultStatus: 'FAILED',
    scenario: 'The query returned only one active MassID with a different ID',
  },
  {
    newDuplicateDocuments: [],
    oldDuplicateDocuments: [{ id: 'other-mass', status: OPEN }],
    resultComment: RESULT_COMMENTS.failed.VALID_DUPLICATE_FOUND(1, 1),
    resultStatus: 'FAILED',
    scenario:
      'The legacy query returned only one active MassID with a different ID',
  },
  {
    newDuplicateDocuments: [
      { id: 'active-mass-1', status: OPEN },
      { id: 'active-mass-2', status: OPEN },
      { id: 'cancelled-mass-1', status: CANCELLED },
    ],
    oldDuplicateDocuments: [],
    resultComment: RESULT_COMMENTS.failed.VALID_DUPLICATE_FOUND(3, 2),
    resultStatus: 'FAILED',
    scenario: 'Valid duplicates were found',
  },
  {
    newDuplicateDocuments: [],
    oldDuplicateDocuments: [
      { id: 'active-mass-1', status: OPEN },
      { id: 'active-mass-2', status: OPEN },
    ],
    resultComment: RESULT_COMMENTS.failed.VALID_DUPLICATE_FOUND(2, 2),
    resultStatus: 'FAILED',
    scenario: 'Valid duplicates were found in old format',
  },
  {
    newDuplicateDocuments: [
      { id: 'active-mass-1', status: OPEN },
      { id: 'active-mass-2', status: OPEN },
    ],
    oldDuplicateDocuments: [
      { id: 'active-mass-1', status: CANCELLED },
      { id: 'cancelled-mass-1', status: CANCELLED },
    ],
    resultComment: RESULT_COMMENTS.failed.VALID_DUPLICATE_FOUND(3, 2),
    resultStatus: 'FAILED',
    scenario: 'Both queries matched the same ID and one reported it as active',
  },
];

const processorErrors = new WasteMassIsUniqueProcessorErrors();

const { massIDAuditDocument, massIDDocument } = new BoldStubsBuilder()
  .createMassIDDocuments()
  .createMassIDAuditDocuments()
  .build();

interface WasteMassIsUniqueErrorTestCase extends RuleTestCase {
  findingCode: WasteMassIsUniqueFindingCode;
  massIDAuditDocument: BoldDocument;
  massIDDocument: BoldDocument | undefined;
}

export const wasteMassIsUniqueErrorTestCases: WasteMassIsUniqueErrorTestCase[] =
  [
    {
      findingCode: 'waste-mass-is-unique.ERROR.MASS_ID_DOCUMENT_NOT_FOUND',
      massIDAuditDocument,
      massIDDocument: undefined,
      resultComment: processorErrors.ERROR_MESSAGE.MASS_ID_DOCUMENT_NOT_FOUND,
      resultStatus: 'FAILED',
      scenario: 'The MassID document is missing',
    },
    {
      findingCode: 'waste-mass-is-unique.ERROR.MISSING_DROP_OFF_EVENT',
      massIDAuditDocument,
      massIDDocument: {
        ...massIDDocument,
        externalEvents: massIDDocument.externalEvents?.filter(
          (event) => event.name !== DROP_OFF.toString(),
        ),
      },
      resultComment: processorErrors.ERROR_MESSAGE.MISSING_DROP_OFF_EVENT,
      resultStatus: 'FAILED',
      scenario: `The "${DROP_OFF}" event is missing`,
    },
    {
      findingCode: 'waste-mass-is-unique.ERROR.MISSING_PICK_UP_EVENT',
      massIDAuditDocument,
      massIDDocument: {
        ...massIDDocument,
        externalEvents: massIDDocument.externalEvents?.filter(
          (event) => event.name !== PICK_UP.toString(),
        ),
      },
      resultComment: processorErrors.ERROR_MESSAGE.MISSING_PICK_UP_EVENT,
      resultStatus: 'FAILED',
      scenario: `The "${PICK_UP}" event is missing`,
    },
    {
      findingCode: 'waste-mass-is-unique.ERROR.MISSING_WASTE_GENERATOR_EVENT',
      massIDAuditDocument,
      massIDDocument: {
        ...massIDDocument,
        externalEvents: massIDDocument.externalEvents?.filter(
          (event) => event.label !== WASTE_GENERATOR.toString(),
        ),
      },
      resultComment:
        processorErrors.ERROR_MESSAGE.MISSING_WASTE_GENERATOR_EVENT,
      resultStatus: 'FAILED',
      scenario: `The "${WASTE_GENERATOR}" event is missing`,
    },
    {
      findingCode: 'waste-mass-is-unique.ERROR.MISSING_RECYCLER_EVENT',
      massIDAuditDocument,
      massIDDocument: {
        ...massIDDocument,
        externalEvents: massIDDocument.externalEvents?.filter(
          (event) => event.label !== RECYCLER.toString(),
        ),
      },
      resultComment: processorErrors.ERROR_MESSAGE.MISSING_RECYCLER_EVENT,
      resultStatus: 'FAILED',
      scenario: `The "${RECYCLER}" event is missing`,
    },
    {
      findingCode: 'waste-mass-is-unique.ERROR.MISSING_VEHICLE_LICENSE_PLATE',
      massIDAuditDocument,
      massIDDocument: {
        ...massIDDocument,
        externalEvents: [
          ...(massIDDocument.externalEvents ?? []).filter(
            (event) => event.name !== PICK_UP.toString(),
          ),
          truckPickUpEvent(),
        ],
      },
      resultComment:
        processorErrors.ERROR_MESSAGE.MISSING_VEHICLE_LICENSE_PLATE,
      resultStatus: 'FAILED',
      scenario: `The "${VEHICLE_LICENSE_PLATE}" attribute is missing`,
    },
    {
      findingCode: 'waste-mass-is-unique.ERROR.MISSING_VEHICLE_LICENSE_PLATE',
      massIDAuditDocument,
      massIDDocument: {
        ...massIDDocument,
        externalEvents: [
          ...(massIDDocument.externalEvents ?? []).filter(
            (event) => event.name !== PICK_UP.toString(),
          ),
          truckPickUpEvent(' -\t- '),
        ],
      },
      resultComment:
        processorErrors.ERROR_MESSAGE.MISSING_VEHICLE_LICENSE_PLATE,
      resultStatus: 'FAILED',
      scenario: `The "${VEHICLE_LICENSE_PLATE}" attribute contains only separators`,
    },
  ];
