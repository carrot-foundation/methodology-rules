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
  type BoldDocument,
  BoldDocumentEventName,
  MassIDActorType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import {
  type RuleInput,
  type RuleOutput,
} from '@carrot-fndn/shared/rule/types';
import { stubRuleInput } from '@carrot-fndn/shared/testing';
import { faker } from '@faker-js/faker';

import { RESULT_COMMENTS } from './geolocation-and-address-precision.constants';
import { GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS } from './geolocation-and-address-precision.findings';
import { GeolocationAndAddressPrecisionProcessor } from './geolocation-and-address-precision.processor';
import {
  createRecyclerDistanceTestCase,
  createSameRoleEventTestCase,
  geolocationAndAddressPrecisionErrorTestCases,
  type GeolocationAndAddressPrecisionTestCase,
  geolocationAndAddressPrecisionTestCases,
  sameRoleEventOrders,
} from './geolocation-and-address-precision.test-cases';

describe('GeolocationAndAddressPrecisionProcessor', () => {
  const ruleDataProcessor = new GeolocationAndAddressPrecisionProcessor();

  const processTestCase = async (
    {
      accreditationDocuments,
      actorParticipants,
      massIDDocumentParameters,
    }: Pick<
      GeolocationAndAddressPrecisionTestCase,
      | 'accreditationDocuments'
      | 'actorParticipants'
      | 'massIDDocumentParameters'
    >,
    listAccreditationDocuments: (
      documents: Map<string, BoldDocument>,
    ) => BoldDocument[] = (documents) => [...documents.values()],
  ): Promise<{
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
      ...listAccreditationDocuments(participantsAccreditationDocuments),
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

  it('reports the address-similarity finding when the recycler address requires review', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(
        geolocationAndAddressPrecisionTestCases,
        'the recycler address is 2-30km away but matches the accredited address textually',
      ),
    );

    expect(ruleOutput.resultStatus).toBe('REVIEW_REQUIRED');
    expect(ruleOutput.resultContent).toEqual({
      findings: [
        {
          code: 'geolocation-and-address-precision.REVIEW_REQUIRED.REVIEW_REQUIRED_WITH_ADDRESS_SIMILARITY',
          defaultOwner: 'TO_CONFIRM',
        },
      ],
    });
  });

  describe('recycler GPS across address distance thresholds', () => {
    const similarity =
      'REVIEW_REQUIRED.REVIEW_REQUIRED_WITH_ADDRESS_SIMILARITY';
    const invalidGps = 'FAILED.INVALID_GPS_DISTANCE';
    const invalidAddress = 'FAILED.INVALID_ADDRESS_DISTANCE';

    it.each([
      [2000, 2001, false, 'FAILED', [invalidGps]],
      [2001, undefined, false, 'REVIEW_REQUIRED', [similarity]],
      [2001, 2000, false, 'REVIEW_REQUIRED', [similarity]],
      [2001, 2001, false, 'FAILED', [similarity, invalidGps]],
      [2001, 2001, true, 'REVIEW_REQUIRED', [similarity]],
      [30_000, 2001, false, 'FAILED', [similarity, invalidGps]],
      [30_001, 2001, false, 'FAILED', [invalidAddress]],
    ] as const)(
      'evaluates an address at %i m with captured GPS at %s m and an exception status of %s',
      async (addressMeters, gpsMeters, hasException, status, findings) => {
        const { addressDistance, gpsDistance, testCase } =
          createRecyclerDistanceTestCase(
            addressMeters,
            gpsMeters,
            hasException,
          );

        expect(addressDistance).toBe(addressMeters);
        expect(gpsDistance).toBe(gpsMeters);

        const { ruleOutput } = await processTestCase(testCase);

        expect(ruleOutput.resultStatus).toBe(status);
        expect(ruleOutput.resultContent).toEqual({
          findings: findings.map((code) =>
            GEOLOCATION_AND_ADDRESS_PRECISION_FINDINGS.finding(code),
          ),
        });
      },
    );
  });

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

  it('should read GPS exceptions from the accreditation linked to the recycler, not another recycler accreditation', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(
        geolocationAndAddressPrecisionTestCases,
        'the recycler event address is missing coordinates and GPS exception is approved (GPS validation skipped)',
      ),
      (documents) => {
        const linkedRecyclerAccreditation = documents.get(
          MassIDActorType.RECYCLER,
        )!;
        const unlinkedRecyclerAccreditation = {
          ...structuredClone(linkedRecyclerAccreditation),
          id: faker.string.uuid(),
        };

        linkedRecyclerAccreditation.externalEvents =
          linkedRecyclerAccreditation.externalEvents?.filter(
            (event) =>
              event.name !==
              BoldDocumentEventName.ACCREDITATION_RESULT.toString(),
          );

        return [unlinkedRecyclerAccreditation, ...documents.values()];
      },
    );

    expect(ruleOutput.resultStatus).toBe('FAILED');
    expect(ruleOutput.resultContent).toEqual({
      findings: [
        {
          code: 'geolocation-and-address-precision.FAILED.INVALID_GPS_DISTANCE_NO_EVENT_COORDINATES',
          defaultOwner: 'INTEGRATOR',
        },
      ],
    });
  });

  it('should pass with the exact textual-similarity comment and no findings when the event has no coordinates', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(
        geolocationAndAddressPrecisionTestCases,
        'the recycler event address is missing coordinates but matches the accredited address textually',
      ),
    );

    const similarityPercent = Number(
      /with (\d+)% similarity/.exec(ruleOutput.resultComment ?? '')?.[1],
    );

    expect(ruleOutput.resultStatus).toBe('PASSED');
    expect(ruleOutput.resultComment).toContain(
      RESULT_COMMENTS.passed.PASSED_WITH_ADDRESS_SIMILARITY_NO_EVENT_COORDINATES(
        MassIDActorType.RECYCLER,
        similarityPercent,
      ),
    );
    expect(ruleOutput.resultContent).toBeUndefined();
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
