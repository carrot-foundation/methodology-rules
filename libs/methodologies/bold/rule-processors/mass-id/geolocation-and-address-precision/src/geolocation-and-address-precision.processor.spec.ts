import {
  spyOnDocumentQueryServiceLoad,
  spyOnLoadDocument,
} from '@carrot-fndn/shared/methodologies/bold/io-helpers';
import {
  BoldStubsBuilder,
  expectRuleOutput,
  findTestCase,
  listAccreditationDependencies,
  stubDocumentEvent,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldDocumentEventName,
  MassIDActorType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import {
  type RuleInput,
  type RuleOutput,
} from '@carrot-fndn/shared/rule/types';
import { stubRuleInput } from '@carrot-fndn/shared/testing';

import { RESULT_COMMENTS } from './geolocation-and-address-precision.constants';
import { GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS } from './geolocation-and-address-precision.findings';
import { GeolocationAndAddressPrecisionProcessor } from './geolocation-and-address-precision.processor';
import {
  createSameRoleEventTestCase,
  geolocationAndAddressPrecisionErrorTestCases,
  geolocationAndAddressPrecisionReviewRequiredTestCases,
  type GeolocationAndAddressPrecisionTestCase,
  geolocationAndAddressPrecisionTestCases,
  sameRoleEventOrders,
} from './geolocation-and-address-precision.test-cases';

describe('GeolocationAndAddressPrecisionProcessor', () => {
  const ruleDataProcessor = new GeolocationAndAddressPrecisionProcessor();

  const processTestCase = async ({
    accreditationDocuments,
    actorParticipants,
    massIDDocumentParameters,
  }: Pick<
    GeolocationAndAddressPrecisionTestCase,
    'accreditationDocuments' | 'actorParticipants' | 'massIDDocumentParameters'
  >): Promise<{
    ruleInput: RuleInput;
    ruleOutput: RuleOutput;
  }> => {
    const {
      massIDAuditDocument,
      massIDDocument,
      participantsAccreditationDocuments,
    } = new BoldStubsBuilder({
      massIDActorParticipants: actorParticipants,
    })
      .createMassIDDocuments(massIDDocumentParameters)
      .createMassIDAuditDocuments()
      .createMethodologyDocument()
      .createParticipantAccreditationDocuments(accreditationDocuments)
      .build();

    const auditActorEvents = [...actorParticipants.values()].map(
      (participant) =>
        stubDocumentEvent({
          label: participant.type,
          name: BoldDocumentEventName.ACTOR,
          participant,
          relatedDocument: {
            documentId: participantsAccreditationDocuments.get(
              participant.type,
            )!.id,
          },
        }),
    );

    massIDAuditDocument.externalEvents = [
      ...(massIDAuditDocument.externalEvents ?? []),
      ...auditActorEvents,
    ];

    const allDocuments = [
      massIDDocument,
      massIDAuditDocument,
      ...participantsAccreditationDocuments.values(),
    ];

    spyOnLoadDocument(massIDAuditDocument);
    spyOnDocumentQueryServiceLoad(massIDAuditDocument, allDocuments);

    const ruleInput = stubRuleInput({
      documentId: massIDAuditDocument.id,
    });

    return {
      ruleInput,
      ruleOutput: await ruleDataProcessor.process(ruleInput),
    };
  };

  const runTestCase = async (
    testCase: GeolocationAndAddressPrecisionTestCase,
  ): Promise<void> => {
    const { ruleInput, ruleOutput } = await processTestCase(testCase);

    expectRuleOutput({
      findings: GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS,
      resultComment: testCase.resultComment,
      resultStatus: testCase.resultStatus,
      ruleInput,
      ruleOutput,
    });
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // runTestCase contains the assertions; vitest's expect-expect rule
  // does not follow the indirection.
  // eslint-disable-next-line vitest/expect-expect
  it.each(geolocationAndAddressPrecisionTestCases)(
    'should return $resultStatus when $scenario',
    runTestCase,
  );

  it.each(sameRoleEventOrders)(
    'reports the invalid intermediate address with %s',
    async (order) => {
      const { ruleOutput } = await processTestCase(
        createSameRoleEventTestCase(order),
      );

      expect(ruleOutput.resultStatus).toBe('FAILED');
      expect(ruleOutput.resultComment).toContain(
        RESULT_COMMENTS.passed.PASSED_WITHOUT_GPS(MassIDActorType.PROCESSOR, 0),
      );
      expect(ruleOutput.resultContent).toEqual({
        findings: [
          {
            code: 'geolocation-and-address-precision.FAILED.INVALID_ADDRESS_DISTANCE',
            defaultOwner: 'INTEGRATOR',
          },
        ],
      });
    },
  );

  it('should report one finding per non-passing actor message, none dependent on an accreditation', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(
        geolocationAndAddressPrecisionTestCases,
        'The GPS is not set, but the accredited address is set and not valid',
      ),
    );

    expect(ruleOutput.resultContent).toEqual({
      findings: [
        {
          code: 'geolocation-and-address-precision.FAILED.INVALID_ADDRESS_DISTANCE',
          defaultOwner: 'INTEGRATOR',
        },
        {
          code: 'geolocation-and-address-precision.FAILED.INVALID_ADDRESS_DISTANCE',
          defaultOwner: 'INTEGRATOR',
        },
      ],
    });
  });

  it('should not report a finding for the passing actor message of an aggregated result', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(
        geolocationAndAddressPrecisionTestCases,
        'The Recycler has expired GPS exceptions (should NOT skip GPS validation)',
      ),
    );

    expect(ruleOutput.resultContent).toEqual({
      findings: [
        {
          code: 'geolocation-and-address-precision.FAILED.INVALID_GPS_DISTANCE',
          defaultOwner: 'INTEGRATOR',
        },
      ],
    });
  });

  describe('when ENABLE_REVIEW_REQUIRED is enabled', () => {
    beforeEach(() => {
      vi.stubEnv('ENABLE_REVIEW_REQUIRED', 'true');
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    // runTestCase contains the assertions; vitest's expect-expect rule
    // does not follow the indirection.
    // eslint-disable-next-line vitest/expect-expect
    it.each(geolocationAndAddressPrecisionReviewRequiredTestCases)(
      'should return $resultStatus when $scenario',
      runTestCase,
    );
  });

  describe('GeolocationAndAddressPrecisionProcessorErrors', () => {
    it.each(geolocationAndAddressPrecisionErrorTestCases)(
      'should return $resultStatus when $scenario',
      async (testCase) => {
        if (testCase.massIDAuditDocument) {
          const { documents, massIDAuditDocument } = testCase;

          spyOnLoadDocument(massIDAuditDocument);
          spyOnDocumentQueryServiceLoad(massIDAuditDocument, [
            massIDAuditDocument,
            ...documents,
          ]);

          const ruleInput: RuleInput = stubRuleInput({
            documentId: massIDAuditDocument.id,
          });

          const ruleOutput = await ruleDataProcessor.process(ruleInput);

          expectRuleOutput({
            findings: GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS,
            resultComment: testCase.resultComment,
            resultStatus: testCase.resultStatus,
            ruleInput,
            ruleOutput,
          });
        } else {
          spyOnLoadDocument(undefined);

          const ruleInput = stubRuleInput();

          const ruleOutput = await ruleDataProcessor.process(ruleInput);

          expectRuleOutput({
            findings: GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS,
            resultComment: testCase.resultComment,
            resultStatus: testCase.resultStatus,
            ruleInput,
            ruleOutput,
          });
        }
      },
    );
  });
});

describe('GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS', () => {
  it('should declare an accreditation dependency only where the TEST synthetic accreditation fabricates or omits the value', () => {
    expect(
      listAccreditationDependencies(GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS),
    ).toEqual({
      'geolocation-and-address-precision.ERROR.PARTICIPANT_ACCREDITATION_DOCUMENTS_NOT_FOUND':
        'Recycler',
      'geolocation-and-address-precision.FAILED.MISSING_ACCREDITATION_ADDRESS':
        'Recycler',
      'geolocation-and-address-precision.FAILED.MISSING_ACCREDITED_ADDRESS_COORDINATES':
        'Recycler',
    });
  });
});
