import { toDocumentKey } from '@carrot-fndn/shared/helpers';
import {
  BoldStubsBuilder,
  findTestCase,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttachmentLabel,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { type RuleOutput } from '@carrot-fndn/shared/rule/types';
import {
  prepareEnvironmentTestE2E,
  stubContext,
  stubRuleInput,
  stubRuleResponse,
} from '@carrot-fndn/shared/testing';
import { textExtractor } from '@carrot-fndn/shared/text-extractor';
import { faker } from '@faker-js/faker';

import * as scaleTicketVerification from './scale-ticket-verification/scale-ticket-verification.helpers';
import { weighingLambda } from './weighing.lambda';
import {
  weighingErrorTestCases,
  weighingTestCases,
} from './weighing.test-cases';

describe('WeighingProcessor E2E', () => {
  let verifyScaleTicketNetWeightSpy: vi.MockInstance<
    typeof scaleTicketVerification.verifyScaleTicketNetWeight
  >;

  beforeEach(() => {
    vi.clearAllMocks();

    verifyScaleTicketNetWeightSpy = vi
      .spyOn(scaleTicketVerification, 'verifyScaleTicketNetWeight')
      .mockResolvedValue({ errors: [] });
  });

  const documentKeyPrefix = faker.string.uuid();

  it.each([
    { expectedStatus: 'PASSED', netLine: 'Peso Líquido: 99 kg' },
    { expectedStatus: 'FAILED', netLine: 'Líquido: 99 kg' },
  ])(
    'reports private diagnostics and preserves $expectedStatus in the Lambda callback',
    async ({ expectedStatus, netLine }) => {
      const testCase = findTestCase(
        weighingTestCases,
        `The "${BoldDocumentEventName.WEIGHING}" event has a "${
          BoldAttachmentLabel.WEIGHING_TICKET
        }" that is still verified despite a scale ticket exception`,
      );
      const {
        massIDAuditDocument,
        massIDDocument,
        participantsAccreditationDocuments,
      } = new BoldStubsBuilder({
        ...(testCase.massIDActorParticipants && {
          massIDActorParticipants: testCase.massIDActorParticipants,
        }),
      })
        .createMassIDDocuments({
          externalEventsMap: testCase.massIDDocumentEvents,
        })
        .createMassIDAuditDocuments()
        .createMethodologyDocument()
        .createParticipantAccreditationDocuments(
          testCase.accreditationDocuments,
        )
        .build();

      prepareEnvironmentTestE2E(
        [
          massIDDocument,
          massIDAuditDocument,
          ...participantsAccreditationDocuments.values(),
        ].map((document) => ({
          document,
          documentKey: toDocumentKey({
            documentId: document.id,
            documentKeyPrefix,
          }),
        })),
      );
      const callback = vi.spyOn(globalThis, 'fetch');

      verifyScaleTicketNetWeightSpy.mockRestore();
      const lines = [
        'Ticket de pesagem 123',
        'Bruto: 400 kg',
        'Tara: 301 kg',
        netLine,
      ];
      const ocr = vi.spyOn(textExtractor, 'extractText').mockResolvedValue({
        blocks: [
          { blockType: 'PAGE', id: 'page' },
          ...lines.map((text, index) => ({
            blockType: 'LINE',
            confidence: 99,
            id: String(index),
            text,
          })),
        ],
        rawText: lines.join('\n'),
      });

      const response = (await weighingLambda(
        stubRuleInput({
          documentId: massIDAuditDocument.id,
          documentKeyPrefix,
        }),
        stubContext(),
        () => stubRuleResponse(),
      )) as RuleOutput;

      expect(ocr).toHaveBeenCalledTimes(1);
      expect(response.resultStatus).toBe(expectedStatus);
      expect(response.resultContent?.['scaleTicketRead']).toBeDefined();
      expect(response.resultComment).not.toContain('Bruto:');
      expect(
        JSON.parse(String(callback.mock.calls[0]?.[1]?.body)),
      ).toMatchObject({
        output: {
          content: {
            scaleTicketRead: response.resultContent?.['scaleTicketRead'],
          },
          status: expectedStatus,
        },
      });
    },
  );

  it.each(weighingTestCases)(
    'should return $resultStatus when $scenario',
    async (testCase) => {
      const {
        accreditationDocuments,
        massIDActorParticipants,
        massIDDocumentEvents,
        resultComment,
        resultStatus,
      } = testCase;

      if ('scaleTicketVerificationError' in testCase) {
        verifyScaleTicketNetWeightSpy.mockResolvedValueOnce({
          errors: [testCase.scaleTicketVerificationError],
        });
      }

      const {
        massIDAuditDocument,
        massIDDocument,
        participantsAccreditationDocuments,
      } = new BoldStubsBuilder({
        ...(massIDActorParticipants && { massIDActorParticipants }),
      })
        .createMassIDDocuments({
          externalEventsMap: massIDDocumentEvents,
        })
        .createMassIDAuditDocuments()
        .createMethodologyDocument()
        .createParticipantAccreditationDocuments(accreditationDocuments)
        .build();

      prepareEnvironmentTestE2E(
        [
          massIDDocument,
          massIDAuditDocument,
          ...participantsAccreditationDocuments.values(),
        ].map((document) => ({
          document,
          documentKey: toDocumentKey({
            documentId: document.id,
            documentKeyPrefix,
          }),
        })),
      );

      const response = (await weighingLambda(
        stubRuleInput({
          documentId: massIDAuditDocument.id,
          documentKeyPrefix,
        }),
        stubContext(),
        () => stubRuleResponse(),
      )) as RuleOutput;

      expect(response).toMatchObject({
        resultComment,
        resultStatus,
      });
    },
  );

  describe('WeighingProcessorErrors', () => {
    it.each(weighingErrorTestCases)(
      'should return $resultStatus when $scenario',
      async ({
        documents,
        lambdaShouldReject,
        massIDAuditDocument,
        resultStatus,
      }) => {
        prepareEnvironmentTestE2E(
          [...documents, massIDAuditDocument].map((document) => ({
            document,
            documentKey: toDocumentKey({
              documentId: document.id,
              documentKeyPrefix,
            }),
          })),
        );

        const responsePromise = weighingLambda(
          stubRuleInput({
            documentId: massIDAuditDocument.id,
            documentKeyPrefix,
          }),
          stubContext(),
          () => stubRuleResponse(),
        );

        const [outcome] = await Promise.allSettled([responsePromise]);
        const rejectionOutcome = {
          reason: expect.any(Error),
          status: 'rejected',
        };
        const resolvedOutcome = {
          status: 'fulfilled',
          value: expect.objectContaining({ resultStatus }),
        };

        expect(outcome).toMatchObject(
          lambdaShouldReject ? rejectionOutcome : resolvedOutcome,
        );
      },
    );
  });
});
