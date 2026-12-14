import { loadDocument } from '@carrot-fndn/shared/methodologies/bold/io-helpers';
import {
  BoldStubsBuilder,
  expectRuleFindings,
  stubBoldMassIDPickUpEvent,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  BoldDocumentEventName,
  BoldVehicleType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import {
  type RuleInput,
  type RuleOutput,
} from '@carrot-fndn/shared/rule/types';
import { stubRuleInput } from '@carrot-fndn/shared/testing';
import { DocumentStatus } from '@carrot-fndn/shared/types';

import { WASTE_MASS_IS_UNIQUE_FINDINGS } from './waste-mass-is-unique.findings';
import { WasteMassIsUniqueProcessor } from './waste-mass-is-unique.processor';
import {
  wasteMassIsUniqueErrorTestCases,
  wasteMassIsUniqueTestCases,
} from './waste-mass-is-unique.test-cases';

vi.mock('@carrot-fndn/shared/methodologies/bold/io-helpers');

const mockCheckDuplicateDocuments = vi.fn();
const mockAuditApiService = {
  checkDuplicateDocuments: mockCheckDuplicateDocuments,
};

vi.mock('./waste-mass-is-unique.helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./waste-mass-is-unique.helpers')>()),
  createAuditApiService: () => mockAuditApiService,
}));

const { VEHICLE_DESCRIPTION, VEHICLE_LICENSE_PLATE, VEHICLE_TYPE } =
  BoldAttributeName;
const {
  BICYCLE,
  BOAT,
  CAR,
  CARGO_SHIP,
  CART,
  MINI_VAN,
  MOTORCYCLE,
  OTHERS,
  SLUDGE_PIPES,
  TRUCK,
} = BoldVehicleType;
const { CANCELLED, OPEN } = DocumentStatus;

const buildMassID = (
  vehicleType: BoldVehicleType,
  description?: string,
  plate?: string,
) =>
  new BoldStubsBuilder()
    .createMassIDDocuments({
      externalEventsMap: {
        [BoldDocumentEventName.PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [VEHICLE_DESCRIPTION, description],
            [VEHICLE_LICENSE_PLATE, plate],
            [VEHICLE_TYPE, vehicleType],
          ],
        }),
      },
    })
    .build().massIDDocument;

describe('WasteMassIsUniqueProcessor Rule', () => {
  const ruleDataProcessor = new WasteMassIsUniqueProcessor();
  const documentLoaderService = vi.mocked(loadDocument);

  beforeEach(() => {
    mockCheckDuplicateDocuments.mockReset();
  });

  it('requires review when another active MassID matches a bicycle pickup without a plate', async () => {
    const massIDDocument = buildMassID(BICYCLE);
    const activeMatch = { id: 'matching-mass', status: OPEN };

    mockCheckDuplicateDocuments
      .mockResolvedValueOnce([
        activeMatch,
        { id: massIDDocument.id, status: OPEN },
      ])
      .mockResolvedValueOnce([
        activeMatch,
        { id: 'cancelled-mass', status: CANCELLED },
      ]);
    documentLoaderService.mockResolvedValueOnce(massIDDocument);

    const result = await ruleDataProcessor.process(stubRuleInput());

    expect(result.resultStatus).toBe('REVIEW_REQUIRED');
    expect(result.resultContent).toEqual({
      duplicateCandidates: { count: 1, massIDs: ['matching-mass'] },
      findings: [
        {
          code: 'waste-mass-is-unique.REVIEW_REQUIRED.AMBIGUOUS_PLATE_EXEMPT_MATCH',
          defaultOwner: 'CARROT',
        },
      ],
    });
  });

  it.each([
    { description: undefined, vehicleType: BICYCLE },
    { description: undefined, vehicleType: CART },
    { description: undefined, vehicleType: SLUDGE_PIPES },
    { description: 'Manual trolley', vehicleType: OTHERS },
  ])(
    'passes $vehicleType without a plate when neither format has candidates',
    async ({ description, vehicleType }) => {
      mockCheckDuplicateDocuments
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      documentLoaderService.mockResolvedValueOnce(
        buildMassID(vehicleType, description),
      );

      const result = await ruleDataProcessor.process(stubRuleInput());

      expect(result.resultStatus).toBe('PASSED');
    },
  );

  it('reports the full active candidate count and up to five MassID references', async () => {
    const activeMatches = Array.from({ length: 6 }, (_, index) => ({
      id: `matching-mass-${index}`,
      status: OPEN,
    }));

    mockCheckDuplicateDocuments
      .mockResolvedValueOnce(activeMatches)
      .mockResolvedValueOnce([]);

    documentLoaderService.mockResolvedValueOnce(buildMassID(BICYCLE));

    const result = await ruleDataProcessor.process(stubRuleInput());

    expect(result.resultStatus).toBe('REVIEW_REQUIRED');
    expect(result.resultContent).toMatchObject({
      duplicateCandidates: {
        count: 6,
        massIDs: activeMatches.slice(0, 5).map(({ id }) => id),
      },
    });
  });

  it.each([
    { otherMatches: [], scenario: 'only the audited MassID matches' },
    {
      otherMatches: [{ id: 'cancelled-mass', status: CANCELLED }],
      scenario: 'only the audited MassID and a cancelled match are returned',
    },
  ])('passes when $scenario', async ({ otherMatches }) => {
    const massIDDocument = buildMassID(CART);

    mockCheckDuplicateDocuments
      .mockResolvedValueOnce([{ id: massIDDocument.id, status: OPEN }])
      .mockResolvedValueOnce(otherMatches);
    documentLoaderService.mockResolvedValueOnce(massIDDocument);

    const result = await ruleDataProcessor.process(stubRuleInput());

    expect(result.resultStatus).toBe('PASSED');
  });

  it.each([BOAT, CAR, CARGO_SHIP, MINI_VAN, MOTORCYCLE, TRUCK])(
    'still requires a plate for %s',
    async (vehicleType) => {
      documentLoaderService.mockResolvedValueOnce(buildMassID(vehicleType));

      const result = await ruleDataProcessor.process(stubRuleInput());

      expect(result.resultStatus).toBe('FAILED');
      expect(result.resultContent).toMatchObject({
        findings: [
          { code: 'waste-mass-is-unique.ERROR.MISSING_VEHICLE_LICENSE_PLATE' },
        ],
      });
    },
  );

  it('requires a description for Others, even with a plate', async () => {
    documentLoaderService.mockResolvedValueOnce(
      buildMassID(OTHERS, ' \t ', 'FKE1A23'),
    );

    const result = await ruleDataProcessor.process(stubRuleInput());

    expect(result.resultStatus).toBe('FAILED');
    expect(result.resultContent).toMatchObject({
      findings: [
        { code: 'waste-mass-is-unique.ERROR.MISSING_VEHICLE_DESCRIPTION' },
      ],
    });
  });

  describe('WasteMassIsUniqueProcessor', () => {
    const processTestCase = async ({
      newDuplicateDocuments,
      oldDuplicateDocuments,
    }: (typeof wasteMassIsUniqueTestCases)[number]): Promise<{
      ruleInput: RuleInput;
      ruleOutput: RuleOutput;
    }> => {
      const ruleInput = stubRuleInput();

      const massIDDocument = buildMassID(TRUCK, undefined, 'FKE1A23');

      mockCheckDuplicateDocuments
        .mockResolvedValueOnce(newDuplicateDocuments)
        .mockResolvedValueOnce(oldDuplicateDocuments);

      documentLoaderService.mockResolvedValueOnce(massIDDocument);

      return {
        ruleInput,
        ruleOutput: await ruleDataProcessor.process(ruleInput),
      };
    };

    it.each(wasteMassIsUniqueTestCases)(
      `should return $resultStatus when $scenario`,
      async (testCase) => {
        const { ruleInput, ruleOutput } = await processTestCase(testCase);
        const { resultComment, resultStatus } = testCase;

        const expectedRuleOutput: RuleOutput = {
          requestId: ruleInput.requestId,
          responseToken: ruleInput.responseToken,
          responseUrl: ruleInput.responseUrl,
          resultComment,
          resultStatus,
        };

        expect(
          expectRuleFindings(ruleOutput, WASTE_MASS_IS_UNIQUE_FINDINGS),
        ).toEqual(expectedRuleOutput);
      },
    );

    it('passes when both queries return only the audited MassID', async () => {
      const massIDDocument = buildMassID(TRUCK, undefined, 'FKE1A23');
      const ownMatch = { id: massIDDocument.id, status: DocumentStatus.OPEN };

      mockCheckDuplicateDocuments
        .mockResolvedValueOnce([ownMatch])
        .mockResolvedValueOnce([ownMatch]);
      documentLoaderService.mockResolvedValueOnce(massIDDocument);

      const result = await ruleDataProcessor.process(stubRuleInput());

      expect(result.resultStatus).toBe('PASSED');
      expect(result.resultComment).toBe(
        'No other MassIDs with the same attributes were found.',
      );
    });

    it.each(
      wasteMassIsUniqueTestCases.filter(
        ({ resultStatus }) => resultStatus === 'FAILED',
      ),
    )(
      'should report the valid duplicate finding when $scenario',
      async (testCase) => {
        const { ruleOutput } = await processTestCase(testCase);

        expect(ruleOutput.resultContent).toEqual({
          findings: [
            {
              code: 'waste-mass-is-unique.FAILED.VALID_DUPLICATE_FOUND',
              defaultOwner: 'TO_CONFIRM',
            },
          ],
        });
      },
    );
  });

  describe('WasteMassIsUniqueProcessor Errors', () => {
    it.each(wasteMassIsUniqueErrorTestCases)(
      `should return $resultStatus when $scenario`,
      async ({ findingCode, massIDDocument, resultComment, resultStatus }) => {
        const ruleInput = stubRuleInput();

        documentLoaderService.mockResolvedValueOnce(massIDDocument);

        const ruleOutput = await ruleDataProcessor.process(ruleInput);

        const expectedRuleOutput: RuleOutput = {
          requestId: ruleInput.requestId,
          responseToken: ruleInput.responseToken,
          responseUrl: ruleInput.responseUrl,
          resultComment,
          resultStatus,
        };

        expect(
          expectRuleFindings(ruleOutput, WASTE_MASS_IS_UNIQUE_FINDINGS),
        ).toEqual(expectedRuleOutput);
        expect(ruleOutput.resultContent).toMatchObject({
          findings: [{ code: findingCode }],
        });
      },
    );
  });
});
