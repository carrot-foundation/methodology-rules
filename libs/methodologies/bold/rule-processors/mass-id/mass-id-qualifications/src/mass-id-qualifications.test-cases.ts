import type { RuleTestCase } from '@carrot-fndn/shared/rule/types';

import { getEventAttributeValue } from '@carrot-fndn/shared/methodologies/bold/getters';
import { eventNameIsAnyOf } from '@carrot-fndn/shared/methodologies/bold/predicates';
import { BoldStubsBuilder } from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  type BoldDocument,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { getWasteSubtypeClassificationEvidence } from '@carrot-fndn/shared/methodologies/bold/utils';
import { type AnyObject, DocumentStatus } from '@carrot-fndn/shared/types';

import { RESULT_COMMENTS } from './mass-id-qualifications.constants';
import { MassIDQualificationsProcessorErrors } from './mass-id-qualifications.errors';
import { getWasteTypeEvidence } from './mass-id-qualifications.helpers';

const massIDStubs = new BoldStubsBuilder()
  .createMassIDDocuments({ partialDocument: { status: DocumentStatus.OPEN } })
  .createMassIDAuditDocuments({
    partialDocument: { status: DocumentStatus.CANCELLED },
  })
  .build();

export const cancelledMassIDAuditDocument = massIDStubs.massIDAuditDocument;

const processorErrors = new MassIDQualificationsProcessorErrors();

const localWasteClassificationId = getEventAttributeValue(
  massIDStubs.massIDDocument.externalEvents?.find(
    eventNameIsAnyOf([BoldDocumentEventName.PICK_UP]),
  ),
  BoldAttributeName.LOCAL_WASTE_CLASSIFICATION_ID,
);

const subtypeEvidence = (subtype: string) =>
  getWasteSubtypeClassificationEvidence({
    localWasteClassificationId,
    subtype,
  });

const typeEvidence = (type: string) =>
  getWasteTypeEvidence({ localWasteClassificationId, type });

interface MassIDQualificationsTestCase extends RuleTestCase {
  expectedFindingCodes?: string[];
  massIDDocument: BoldDocument;
  resultContent?: AnyObject;
}

export const massIDQualificationsTestCases: MassIDQualificationsTestCase[] = [
  {
    manifestExample: true,
    manifestFields: { includeCurrentValue: true },
    massIDDocument: massIDStubs.massIDDocument,
    resultComment: RESULT_COMMENTS.passed.VALID_QUALIFICATIONS,
    resultStatus: 'PASSED',
    scenario: 'All the criteria are met',
  },
  {
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      status: DocumentStatus.CLOSED,
    },
    resultComment: RESULT_COMMENTS.passed.VALID_QUALIFICATIONS,
    resultStatus: 'PASSED',
    scenario: 'The otherwise eligible parent is closed',
  },
  {
    expectedFindingCodes: ['mass-id-qualifications.FAILED.CANCELLED_MASS_ID'],
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      status: DocumentStatus.CANCELLED,
    },
    resultComment: RESULT_COMMENTS.failed.CANCELLED_MASS_ID,
    resultStatus: 'FAILED',
    scenario: 'The otherwise eligible parent is cancelled',
  },
  {
    expectedFindingCodes: [
      'mass-id-qualifications.ERROR.DOCUMENT_SUBTYPE_NOT_FOUND',
      'mass-id-qualifications.FAILED.CANCELLED_MASS_ID',
    ],
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      status: DocumentStatus.CANCELLED,
      subtype: undefined,
    },
    resultComment: [
      processorErrors.ERROR_MESSAGE.DOCUMENT_SUBTYPE_NOT_FOUND,
      RESULT_COMMENTS.failed.CANCELLED_MASS_ID,
    ].join(' '),
    resultStatus: 'FAILED',
    scenario: 'The cancelled parent is missing its subtype',
  },
  {
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      subtype: 'Pulp, Paper and Cardboard',
    },
    resultComment: RESULT_COMMENTS.passed.VALID_QUALIFICATIONS,
    resultStatus: 'PASSED',
    scenario: 'The MassID subtype is Pulp, Paper and Cardboard',
  },
  {
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      subtype: 'Textiles',
    },
    resultComment: RESULT_COMMENTS.passed.VALID_QUALIFICATIONS,
    resultStatus: 'PASSED',
    scenario: 'The MassID subtype is Textiles',
  },
  {
    manifestExample: true,
    manifestFields: { includeCurrentValue: true },
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      category: 'INVALID_CATEGORY',
    },
    resultComment: RESULT_COMMENTS.failed.INVALID_CATEGORY('INVALID_CATEGORY'),
    resultStatus: 'FAILED',
    scenario: 'The category does not match',
  },
  {
    manifestExample: true,
    manifestFields: { includeCurrentValue: true },
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      type: 'INVALID_TYPE',
    },
    resultComment: RESULT_COMMENTS.failed.INVALID_TYPE('INVALID_TYPE'),
    resultContent: { crossValidation: typeEvidence('INVALID_TYPE') },
    resultStatus: 'FAILED',
    scenario: 'The type is not ORGANIC',
  },
  {
    manifestExample: true,
    manifestFields: { includeCurrentValue: true },
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      measurementUnit: 'INVALID_UNIT',
    },
    resultComment:
      RESULT_COMMENTS.failed.INVALID_MEASUREMENT_UNIT('INVALID_UNIT'),
    resultStatus: 'FAILED',
    scenario: 'The measurement unit is not "kg"',
  },
  {
    manifestExample: true,
    manifestFields: { includeCurrentValue: true },
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      currentValue: 0,
    },
    resultComment: RESULT_COMMENTS.failed.INVALID_VALUE(0),
    resultStatus: 'FAILED',
    scenario: 'The current value is not greater than 0',
  },
  {
    manifestExample: true,
    manifestFields: { includeCurrentValue: true },
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      subtype: 'Invalid Subtype',
    },
    resultComment: RESULT_COMMENTS.failed.INVALID_SUBTYPE('Invalid Subtype'),
    resultContent: { crossValidation: subtypeEvidence('Invalid Subtype') },
    resultStatus: 'FAILED',
    scenario: 'The subtype is defined but not in the allowed list',
  },
  {
    manifestExample: true,
    manifestFields: { includeCurrentValue: true },
    massIDDocument: { ...massIDStubs.massIDDocument, type: undefined },
    resultComment: processorErrors.ERROR_MESSAGE.DOCUMENT_TYPE_NOT_FOUND,
    resultStatus: 'FAILED',
    scenario: 'The document type was not found',
  },
  {
    manifestExample: true,
    manifestFields: { includeCurrentValue: true },
    massIDDocument: { ...massIDStubs.massIDDocument, subtype: undefined },
    resultComment: processorErrors.ERROR_MESSAGE.DOCUMENT_SUBTYPE_NOT_FOUND,
    resultStatus: 'FAILED',
    scenario: 'The document subtype was not found',
  },
  {
    massIDDocument: {
      ...massIDStubs.massIDDocument,
      subtype: 'INVALID_SUBTYPE',
      type: 'INVALID_TYPE',
    },
    resultComment: [
      RESULT_COMMENTS.failed.INVALID_TYPE('INVALID_TYPE'),
      RESULT_COMMENTS.failed.INVALID_SUBTYPE('INVALID_SUBTYPE'),
    ].join(' '),
    resultContent: {
      crossValidation: {
        ...typeEvidence('INVALID_TYPE'),
        ...subtypeEvidence('INVALID_SUBTYPE'),
      },
    },
    resultStatus: 'FAILED',
    scenario: 'Multiple errors were found',
  },
];
