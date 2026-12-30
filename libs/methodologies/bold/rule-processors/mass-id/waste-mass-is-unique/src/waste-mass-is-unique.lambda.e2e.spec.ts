import { toDocumentKey } from '@carrot-fndn/shared/helpers';
import {
  BoldStubsBuilder,
  stubBoldMassIDPickUpEvent,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  BoldDocumentEventName,
  BoldVehicleType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { type RuleOutput } from '@carrot-fndn/shared/rule/types';
import {
  prepareEnvironmentTestE2E,
  stubContext,
  stubRuleInput,
  stubRuleResponse,
} from '@carrot-fndn/shared/testing';
import { faker } from '@faker-js/faker';

import { wasteMassIsUniqueLambda } from './waste-mass-is-unique.lambda';
import {
  truckPickUpEvent,
  wasteMassIsUniqueErrorTestCases,
  wasteMassIsUniqueTestCases,
} from './waste-mass-is-unique.test-cases';

const mockCheckDuplicateDocuments = vi.fn();
const mockAuditApiService = {
  checkDuplicateDocuments: mockCheckDuplicateDocuments,
};

vi.mock('./waste-mass-is-unique.helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./waste-mass-is-unique.helpers')>()),
  createAuditApiService: () => mockAuditApiService,
}));

describe('WasteMassIsUniqueLambda E2E', () => {
  const documentKeyPrefix = faker.string.uuid();

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('wasteMassIsUniqueTestCases', () => {
    it.each(wasteMassIsUniqueTestCases)(
      'should return $resultStatus when $scenario',
      async ({
        newDuplicateDocuments,
        oldDuplicateDocuments,
        resultStatus,
      }) => {
        const { massIDAuditDocument, massIDDocument } = new BoldStubsBuilder()
          .createMassIDDocuments({
            externalEventsMap: {
              [BoldDocumentEventName.PICK_UP]: truckPickUpEvent('FKE1A23'),
            },
          })
          .createMassIDAuditDocuments()
          .build();

        mockCheckDuplicateDocuments
          .mockResolvedValueOnce(newDuplicateDocuments)
          .mockResolvedValueOnce(oldDuplicateDocuments);

        prepareEnvironmentTestE2E(
          [massIDAuditDocument, massIDDocument].map((_document) => ({
            document: _document,
            documentKey: toDocumentKey({
              documentId: _document.id,
              documentKeyPrefix,
            }),
          })),
        );

        const response = (await wasteMassIsUniqueLambda(
          stubRuleInput({
            documentKeyPrefix,
            parentDocumentId: massIDDocument.id,
          }),
          stubContext(),
          () => stubRuleResponse(),
        )) as RuleOutput;

        expect(response.resultStatus).toBe(resultStatus);
      },
    );
  });

  it('returns the review finding and candidate evidence for an exempt pickup', async () => {
    const { massIDDocument } = new BoldStubsBuilder()
      .createMassIDDocuments({
        externalEventsMap: {
          [BoldDocumentEventName.PICK_UP]: stubBoldMassIDPickUpEvent({
            metadataAttributes: [
              [BoldAttributeName.VEHICLE_LICENSE_PLATE, undefined],
              [BoldAttributeName.VEHICLE_TYPE, BoldVehicleType.BICYCLE],
            ],
          }),
        },
      })
      .build();

    mockCheckDuplicateDocuments
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'matching-legacy-mass', status: 'OPEN' }]);

    prepareEnvironmentTestE2E([
      {
        document: massIDDocument,
        documentKey: toDocumentKey({
          documentId: massIDDocument.id,
          documentKeyPrefix,
        }),
      },
    ]);

    const response = (await wasteMassIsUniqueLambda(
      stubRuleInput({
        documentKeyPrefix,
        parentDocumentId: massIDDocument.id,
      }),
      stubContext(),
      () => stubRuleResponse(),
    )) as RuleOutput;

    expect(response.resultStatus).toBe('REVIEW_REQUIRED');
    expect(response.resultContent).toEqual({
      duplicateCandidates: { count: 1, massIDs: ['matching-legacy-mass'] },
      findings: [
        {
          code: 'waste-mass-is-unique.REVIEW_REQUIRED.AMBIGUOUS_PLATE_EXEMPT_MATCH',
          defaultOwner: 'CARROT',
        },
      ],
    });
  });

  describe('wasteMassIsUniqueErrorTestCases', () => {
    it.each(wasteMassIsUniqueErrorTestCases)(
      'should return $resultStatus when $scenario',
      async ({ massIDAuditDocument, massIDDocument, resultStatus }) => {
        prepareEnvironmentTestE2E(
          [massIDAuditDocument, massIDDocument].map((_document) => ({
            document: _document,
            documentKey: toDocumentKey({
              documentId: _document?.id,
              documentKeyPrefix,
            }),
          })),
        );

        const response = (await wasteMassIsUniqueLambda(
          stubRuleInput({
            documentKeyPrefix,
            parentDocumentId: massIDDocument?.id ?? faker.string.uuid(),
          }),
          stubContext(),
          () => stubRuleResponse(),
        )) as RuleOutput;

        expect(response.resultStatus).toBe(resultStatus);
      },
    );
  });
});
