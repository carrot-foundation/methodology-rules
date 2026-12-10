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

import { RESULT_COMMENTS } from './no-conflicting-certificate-or-credit.constants';
import { NoConflictingCertificateOrCreditProcessorErrors } from './no-conflicting-certificate-or-credit.processor.errors';

const { RELATED } = BoldDocumentEventName;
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
  auditResults: RuleOutputStatus[];
  auditStatus: DocumentStatus;
  blocksRetry: boolean;
  state: string;
}[] = [
  {
    auditResults: ['FAILED'],
    auditStatus: CLOSED,
    blocksRetry: false,
    state: 'closed with a failed result',
  },
  {
    auditResults: [],
    auditStatus: OPEN,
    blocksRetry: true,
    state: 'open without a result',
  },
  {
    auditResults: ['FAILED'],
    auditStatus: OPEN,
    blocksRetry: true,
    state: 'open with a failed result',
  },
  {
    auditResults: ['PASSED'],
    auditStatus: CANCELLED,
    blocksRetry: false,
    state: 'cancelled after a passed result',
  },
  {
    auditResults: ['PASSED'],
    auditStatus: CLOSED,
    blocksRetry: true,
    state: 'closed with a passed result',
  },
  {
    auditResults: [],
    auditStatus: CLOSED,
    blocksRetry: true,
    state: 'closed without a result',
  },
  {
    auditResults: ['PASSED', 'FAILED'],
    auditStatus: CLOSED,
    blocksRetry: true,
    state: 'closed with both passed and failed results',
  },
];

const sameMethodologyAuditEvents =
  duplicatedMassIDAuditDocument.externalEvents?.filter(
    (event) => event.name !== 'Result: MassID PASSED',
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
        auditResults,
        auditStatus,
        blocksRetry,
        state,
      }): NoConflictingCertificateOrCreditTestCase => ({
        documents: [
          massIDWithTwoAuditDocuments,
          {
            ...duplicatedMassIDAuditDocument,
            externalEvents: [
              ...sameMethodologyAuditEvents,
              ...auditResults.map((result) =>
                stubDocumentEventWithMetadataAttributes(
                  { name: `Result: MassID ${result}` },
                  [[EVALUATION_RESULT, result]],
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
