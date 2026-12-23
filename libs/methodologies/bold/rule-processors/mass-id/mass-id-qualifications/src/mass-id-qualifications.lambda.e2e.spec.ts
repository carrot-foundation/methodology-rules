import { toDocumentKey } from '@carrot-fndn/shared/helpers';
import { type RuleOutput } from '@carrot-fndn/shared/rule/types';
import {
  prepareEnvironmentTestE2E,
  stubContext,
  stubRuleInput,
  stubRuleResponse,
} from '@carrot-fndn/shared/testing';
import { faker } from '@faker-js/faker';

import { massIDQualificationsLambda } from './mass-id-qualifications.lambda';
import {
  cancelledMassIDAuditDocument,
  massIDQualificationsTestCases,
} from './mass-id-qualifications.test-cases';

describe('MassIDQualificationsLambda E2E', () => {
  const documentKeyPrefix = faker.string.uuid();

  it.each(massIDQualificationsTestCases)(
    'should return $resultStatus when $scenario',
    async ({
      expectedFindingCodes,
      massIDDocument,
      resultComment,
      resultStatus,
    }) => {
      prepareEnvironmentTestE2E(
        [massIDDocument, cancelledMassIDAuditDocument].map((document) => ({
          document,
          documentKey: toDocumentKey({
            documentId: document.id,
            documentKeyPrefix,
          }),
        })),
      );

      const response = (await massIDQualificationsLambda(
        stubRuleInput({
          documentId: cancelledMassIDAuditDocument.id,
          documentKeyPrefix,
          parentDocumentId: massIDDocument.id,
        }),
        stubContext(),
        () => stubRuleResponse(),
      )) as RuleOutput;

      const findings = expectedFindingCodes?.map((code) =>
        expect.objectContaining({ code }),
      );

      expect(response).toMatchObject({
        resultComment,
        resultStatus,
        ...(findings && { resultContent: { findings } }),
      });
    },
  );
});
