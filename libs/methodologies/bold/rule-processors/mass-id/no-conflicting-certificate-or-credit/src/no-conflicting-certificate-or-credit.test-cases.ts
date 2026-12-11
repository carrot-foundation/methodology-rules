import type {
  RuleOutputStatus,
  RuleTestCase,
} from '@carrot-fndn/shared/rule/types';

import {
  BoldStubsBuilder,
  stubDocumentEvent,
  stubDocumentEventWithMetadataAttributes,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  type BoldDocument,
  BoldDocumentEventName,
  BoldDocumentType,
  BoldMethodologyName,
  BoldMethodologySlug,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { mapDocumentRelation } from '@carrot-fndn/shared/methodologies/bold/utils';
import { DocumentStatus } from '@carrot-fndn/shared/types';
import { faker } from '@faker-js/faker';

import {
  RESULT_COMMENTS,
  RULES_RESULT_EVENT_NAME,
} from './no-conflicting-certificate-or-credit.constants';
import { NoConflictingCertificateOrCreditProcessorErrors } from './no-conflicting-certificate-or-credit.processor.errors';

const { ACTOR, RELATED, RULE_EXECUTION } = BoldDocumentEventName;
const { CARBON, RECYCLING } = BoldMethodologyName;
const { EVALUATION_RESULT, METHODOLOGY_SLUG } = BoldAttributeName;
const { CANCELLED, CLOSED, OPEN } = DocumentStatus;

const processorError = new NoConflictingCertificateOrCreditProcessorErrors();

const openDocumentField = {
  partialDocument: {
    status: OPEN,
  },
};

const simpleMassIDStubs = new BoldStubsBuilder({
  methodologyName: RECYCLING,
})
  .createMassIDDocuments(openDocumentField)
  .createMassIDAuditDocuments(openDocumentField)
  .build();
const massIDWithAuditStubs = new BoldStubsBuilder({
  methodologyName: RECYCLING,
})
  .createMassIDDocuments(openDocumentField)
  .createMassIDAuditDocuments(openDocumentField)
  .createMassIDCertificateDocuments(openDocumentField)
  .build();

const massIDWithCreditsStubs = new BoldStubsBuilder({
  methodologyName: RECYCLING,
})
  .createMassIDDocuments(openDocumentField)
  .createMassIDAuditDocuments(openDocumentField)
  .createMassIDCertificateDocuments(openDocumentField)
  .createCreditOrderDocument(openDocumentField)
  .build();

const duplicatedMassIDAuditDocument: BoldDocument = {
  ...simpleMassIDStubs.massIDAuditDocument,
  id: faker.string.uuid(),
};

const massIDWithTwoAuditDocuments: BoldDocument = {
  ...simpleMassIDStubs.massIDDocument,
  externalEvents: [
    ...(simpleMassIDStubs.massIDDocument.externalEvents ?? []),
    stubDocumentEvent({
      name: RELATED,
      relatedDocument: mapDocumentRelation(duplicatedMassIDAuditDocument),
    }),
  ],
};

const boldCarbonEventName = `${CARBON} Methodology`;
const massIDAuditForOtherMethodology: BoldDocument = {
  ...duplicatedMassIDAuditDocument,
  externalEvents: [
    ...(duplicatedMassIDAuditDocument.externalEvents?.filter(
      (event) => !event.name.includes(RECYCLING),
    ) ?? []),
    stubDocumentEventWithMetadataAttributes(
      {
        name: boldCarbonEventName,
      },
      [[METHODOLOGY_SLUG, BoldMethodologySlug.CARBON]],
    ),
  ],
};
const massIDWithAuditDocumentsForDifferentMethodologies: BoldDocument = {
  ...simpleMassIDStubs.massIDDocument,
  externalEvents: [
    ...(simpleMassIDStubs.massIDDocument.externalEvents ?? []),
    stubDocumentEvent({
      name: RELATED,
      relatedDocument: mapDocumentRelation(massIDAuditForOtherMethodology),
    }),
  ],
};

interface NoConflictingCertificateOrCreditTestCase extends RuleTestCase {
  documents: BoldDocument[];
  massIDAuditDocument: BoldDocument;
}

const sameMethodologyAuditCases: {
  auditStatus: DocumentStatus;
  blocksRetry: boolean;
  resultEvents: RuleOutputStatus[][];
  ruleResults?: RuleOutputStatus[];
  state: string;
}[] = [
  {
    auditStatus: CLOSED,
    blocksRetry: false,
    resultEvents: [['FAILED']],
    ruleResults: ['PASSED', 'FAILED'],
    state: 'closed with a failed audit result and a passed rule result',
  },
  {
    auditStatus: OPEN,
    blocksRetry: true,
    resultEvents: [],
    state: 'open without a result',
  },
  {
    auditStatus: OPEN,
    blocksRetry: false,
    resultEvents: [['FAILED']],
    state: 'open with a failed result',
  },
  {
    auditStatus: OPEN,
    blocksRetry: false,
    resultEvents: [['FAILED']],
    ruleResults: ['PASSED'],
    state: 'open with a failed audit result and a passed rule result',
  },
  {
    auditStatus: OPEN,
    blocksRetry: true,
    resultEvents: [['PASSED']],
    state: 'open with a passed audit result',
  },
  {
    auditStatus: OPEN,
    blocksRetry: true,
    resultEvents: [['REVIEW_REQUIRED']],
    state: 'open with an audit result requiring review',
  },
  {
    auditStatus: CANCELLED,
    blocksRetry: false,
    resultEvents: [],
    state: 'cancelled without a result',
  },
  {
    auditStatus: CANCELLED,
    blocksRetry: true,
    resultEvents: [['PASSED']],
    state: 'cancelled after a passed audit result',
  },
  {
    auditStatus: CLOSED,
    blocksRetry: true,
    resultEvents: [['PASSED']],
    state: 'closed with a passed result',
  },
  {
    auditStatus: CLOSED,
    blocksRetry: true,
    resultEvents: [],
    ruleResults: ['FAILED'],
    state: 'closed with a failed rule result and no audit result',
  },
  {
    auditStatus: CLOSED,
    blocksRetry: true,
    resultEvents: [['PASSED'], ['FAILED']],
    state: 'closed with both passed and failed results',
  },
  {
    auditStatus: CLOSED,
    blocksRetry: true,
    resultEvents: [['FAILED', 'PASSED']],
    state: 'closed with failed and passed results on the same event',
  },
];

const sameMethodologyAuditEvents =
  duplicatedMassIDAuditDocument.externalEvents
    ?.filter((event) => event.name !== 'Result: MassID PASSED')
    .map((event) =>
      event.name === `${RECYCLING} Methodology`
        ? { ...event, label: 'Network', name: ACTOR }
        : event,
    ) ?? [];

export const noConflictingCertificateOrCreditTestCases: NoConflictingCertificateOrCreditTestCase[] =
  [
    {
      documents: [simpleMassIDStubs.massIDDocument],
      massIDAuditDocument: simpleMassIDStubs.massIDAuditDocument,
      resultComment: RESULT_COMMENTS.passed.NO_CONFLICTING_CERTIFICATE,
      resultStatus: 'PASSED',
      scenario: 'No credit is linked to the MassID document',
    },
    ...sameMethodologyAuditCases.map(
      ({
        auditStatus,
        blocksRetry,
        resultEvents,
        ruleResults = [],
        state,
      }): NoConflictingCertificateOrCreditTestCase => ({
        documents: [
          massIDWithTwoAuditDocuments,
          {
            ...duplicatedMassIDAuditDocument,
            externalEvents: [
              ...sameMethodologyAuditEvents,
              ...ruleResults.map((result) =>
                stubDocumentEventWithMetadataAttributes(
                  { name: RULE_EXECUTION },
                  [[EVALUATION_RESULT, result]],
                ),
              ),
              ...resultEvents.map((results) =>
                stubDocumentEventWithMetadataAttributes(
                  {
                    label: `Result: ${results.join(' / ')}`,
                    name: RULES_RESULT_EVENT_NAME,
                  },
                  results.map((result) => [EVALUATION_RESULT, result]),
                ),
              ),
            ],
            status: auditStatus,
          },
        ],
        massIDAuditDocument: simpleMassIDStubs.massIDAuditDocument,
        resultComment: blocksRetry
          ? processorError.ERROR_MESSAGE.MASS_ID_DOCUMENT_HAS_A_AUDIT_FOR_SAME_METHODOLOGY_NAME(
              RECYCLING,
            )
          : RESULT_COMMENTS.passed.NO_CONFLICTING_CERTIFICATE,
        resultStatus: blocksRetry ? 'FAILED' : 'PASSED',
        scenario: `a prior audit for the same methodology is ${state}`,
      }),
    ),
    {
      documents: [
        massIDAuditForOtherMethodology,
        simpleMassIDStubs.massIDAuditDocument,
        massIDWithAuditDocumentsForDifferentMethodologies,
      ],
      massIDAuditDocument: simpleMassIDStubs.massIDAuditDocument,
      resultComment: RESULT_COMMENTS.passed.NO_CONFLICTING_CERTIFICATE,
      resultStatus: 'PASSED',
      scenario:
        'The MassID has an approved audit document for a different methodology',
    },
    {
      documents: [
        massIDWithAuditStubs.massIDDocument,
        massIDWithAuditStubs.massIDAuditDocument,
        massIDWithAuditStubs.massIDCertificateDocument,
      ],
      massIDAuditDocument: massIDWithAuditStubs.massIDAuditDocument,
      resultComment:
        processorError.ERROR_MESSAGE.MASS_ID_DOCUMENT_HAS_A_VALID_CERTIFICATE_DOCUMENT(
          BoldDocumentType.RECYCLED_ID,
        ),
      resultStatus: 'FAILED',
      scenario:
        'The MassID has a valid certificate document of the specified type',
    },
    {
      documents: [
        massIDWithCreditsStubs.massIDDocument,
        massIDWithCreditsStubs.massIDAuditDocument,
        massIDWithCreditsStubs.massIDCertificateDocument,
        massIDWithCreditsStubs.creditOrderDocument,
      ],
      massIDAuditDocument: massIDWithCreditsStubs.massIDAuditDocument,
      resultComment:
        processorError.ERROR_MESSAGE
          .MASS_ID_DOCUMENT_HAS_A_VALID_CREDIT_DOCUMENT,
      resultStatus: 'FAILED',
      scenario: 'The MassID has a valid credit document',
    },
    {
      documents: [
        massIDWithAuditStubs.massIDDocument,
        massIDWithAuditStubs.massIDAuditDocument,
        {
          ...massIDWithAuditStubs.massIDCertificateDocument,
          status: DocumentStatus.CANCELLED,
        },
      ],
      massIDAuditDocument: massIDWithAuditStubs.massIDAuditDocument,
      resultComment: RESULT_COMMENTS.passed.NO_CONFLICTING_CERTIFICATE,
      resultStatus: 'PASSED',
      scenario: 'The MassID has a cancelled certificate document',
    },
    {
      documents: [
        massIDWithAuditStubs.massIDDocument,
        massIDWithAuditStubs.massIDAuditDocument,
        {
          ...massIDWithAuditStubs.massIDCertificateDocument,
          status: DocumentStatus.CANCELLED,
        },
        {
          ...massIDWithCreditsStubs.creditOrderDocument,
          status: DocumentStatus.CANCELLED,
        },
      ],
      massIDAuditDocument: massIDWithAuditStubs.massIDAuditDocument,
      resultComment: RESULT_COMMENTS.passed.NO_CONFLICTING_CERTIFICATE,
      resultStatus: 'PASSED',
      scenario: 'The MassID has a cancelled credit document',
    },
  ];
