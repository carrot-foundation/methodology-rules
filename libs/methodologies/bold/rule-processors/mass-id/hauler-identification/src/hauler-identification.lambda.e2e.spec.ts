import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { toDocumentKey } from '@carrot-fndn/shared/helpers';
import { BoldStubsBuilder } from '@carrot-fndn/shared/methodologies/bold/testing';
import { type RuleOutput } from '@carrot-fndn/shared/rule/types';
import {
  prepareEnvironmentTestE2E,
  stubContext,
  stubRuleInput,
  stubRuleResponse,
} from '@carrot-fndn/shared/testing';
import { faker } from '@faker-js/faker';
import { mockClient } from 'aws-sdk-client-mock';

import { haulerIdentificationLambda } from './hauler-identification.lambda';
import { haulerIdentificationTestCases } from './hauler-identification.test-cases';

describe('HaulerIdentificationProcessor E2E', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const documentKeyPrefix = faker.string.uuid();

  it('should reject without posting an audit result when document storage times out', async () => {
    prepareEnvironmentTestE2E([]);

    const error = new Error('Storage request timed out');

    mockClient(S3Client).on(GetObjectCommand).rejects(error);

    const reportResult = vi.spyOn(globalThis, 'fetch');

    await expect(
      haulerIdentificationLambda(
        stubRuleInput({
          documentKeyPrefix,
          parentDocumentId: faker.string.uuid(),
        }),
        stubContext(),
        () => stubRuleResponse(),
      ),
    ).rejects.toHaveProperty('cause', error);
    expect(reportResult).not.toHaveBeenCalled();
  });

  it.each(haulerIdentificationTestCases)(
    'should return $resultStatus when $scenario',
    async ({ events, resultComment, resultStatus }) => {
      const massID = new BoldStubsBuilder()
        .createMassIDDocuments({
          externalEventsMap: events,
        })
        .createMassIDAuditDocuments()
        .build();

      prepareEnvironmentTestE2E(
        [massID.massIDDocument, massID.massIDAuditDocument].map((document) => ({
          document,
          documentKey: toDocumentKey({
            documentId: document.id,
            documentKeyPrefix,
          }),
        })),
      );

      const response = (await haulerIdentificationLambda(
        stubRuleInput({
          documentKeyPrefix,
          parentDocumentId: massID.massIDDocument.id,
        }),
        stubContext(),
        () => stubRuleResponse(),
      )) as RuleOutput;

      expect(response.resultComment).toBe(resultComment);
      expect(response.resultStatus).toBe(resultStatus);
    },
  );
});
