import { spyOnDocumentQueryServiceLoad } from '@carrot-fndn/shared/methodologies/bold/io-helpers';
import {
  BoldStubsBuilder,
  createRuleTestFixture,
  expectRuleFindings,
  expectRuleOutput,
  findTestCase,
  listAccreditationDependencies,
  type StubBoldDocumentParameters,
  stubBoldEmissionAndCompostingMetricsEvent,
  stubBoldMassIDPickUpEvent,
  stubBoldOrganicWasteCarbonCharacterizationEvent,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  BoldBaseline,
  BoldDocumentEventName,
  MassIDActorType,
  MassIDOrganicSubtype,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { stubRuleInput } from '@carrot-fndn/shared/testing';
import { type AnyObject } from '@carrot-fndn/shared/types';
import { addYears, getYear } from 'date-fns';

import { RESULT_COMMENTS } from './prevented-emissions.constants';
import { PreventedEmissionsProcessorErrors } from './prevented-emissions.errors';
import { PREVENTED_EMISSIONS_FINDINGS } from './prevented-emissions.findings';
import { PreventedEmissionsProcessor } from './prevented-emissions.processor';
import {
  preventedEmissionsErrorTestCases,
  type PreventedEmissionsTestCase,
  preventedEmissionsTestCases,
} from './prevented-emissions.test-cases';

const {
  BASELINES,
  CARBON_ANALYSIS_DATE,
  CARBON_FRACTION,
  EXCEEDING_EMISSION_COEFFICIENT,
  GREENHOUSE_GAS_TYPE,
  LOCAL_WASTE_CLASSIFICATION_ID,
  MOISTURE_FRACTION,
  REFERENCE_YEAR,
} = BoldAttributeName;
const { EMISSION_AND_COMPOSTING_METRICS, PICK_UP } = BoldDocumentEventName;
const { RECYCLER, WASTE_GENERATOR } = MassIDActorType;

const makeMassIDDocumentsParameters = (
  localWasteClassificationCode: string,
  pickUpCreatedAt: string,
): StubBoldDocumentParameters => ({
  externalEventsMap: {
    [PICK_UP]: stubBoldMassIDPickUpEvent({
      metadataAttributes: [
        [LOCAL_WASTE_CLASSIFICATION_ID, localWasteClassificationCode],
      ],
      partialDocumentEvent: { externalCreatedAt: pickUpCreatedAt },
    }),
  },
});

describe('PreventedEmissionsProcessor', () => {
  const ruleDataProcessor = new PreventedEmissionsProcessor();

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const processTestCase = ({
    accreditationDocuments,
    externalCreatedAt,
    massIDDocumentsParams,
    massIDDocumentValue,
    subtype,
  }: PreventedEmissionsTestCase) =>
    createRuleTestFixture({
      accreditationDocuments,
      massIDDocumentsParams: {
        ...massIDDocumentsParams,
        partialDocument: {
          ...massIDDocumentsParams?.partialDocument,
          currentValue: massIDDocumentValue as number,
          externalCreatedAt,
          subtype,
        },
      },
      ruleDataProcessor,
      spyOnDocumentQueryServiceLoad,
    });

  describe('PreventedEmissionsProcessor', () => {
    it.each(preventedEmissionsTestCases)(
      'should return $resultStatus when $scenario',
      async (testCase) => {
        const { ruleInput, ruleOutput } = await processTestCase(testCase);

        expectRuleOutput({
          findings: PREVENTED_EMISSIONS_FINDINGS,
          resultComment: testCase.resultComment,
          resultContent: testCase.resultContent,
          resultStatus: testCase.resultStatus,
          ruleInput,
          ruleOutput,
        });
      },
    );

    it('should mark the missing recycling baseline as dependent on the Recycler accreditation', async () => {
      const { ruleOutput } = await processTestCase(
        findTestCase(
          preventedEmissionsTestCases,
          `The Recycler Accreditation document does not have the "${BASELINES}" info for the waste subtype "${MassIDOrganicSubtype.DOMESTIC_SLUDGE}"`,
        ),
      );

      expect(ruleOutput.resultContent?.['findings']).toStrictEqual([
        {
          code: 'prevented-emissions.FAILED.MISSING_RECYCLING_BASELINE_FOR_WASTE_SUBTYPE',
          defaultOwner: 'RECYCLER',
          dependsOnAccreditation: 'Recycler',
        },
      ]);
    });

    it('should declare the waste subtype as the missing recycling baseline evidence', () => {
      const declaration = PREVENTED_EMISSIONS_FINDINGS.declarations.find(
        ({ finding }) =>
          finding.code ===
          'prevented-emissions.FAILED.MISSING_RECYCLING_BASELINE_FOR_WASTE_SUBTYPE',
      );

      expect(declaration?.meta.evidence).toStrictEqual([
        {
          field: 'subtype',
          label: 'Subtipo enviado',
          source: 'CROSS_VALIDATION',
        },
      ]);
    });

    it('should declare the Ibama code as the FAILED.OTHERS_IF_ORGANIC_NO_CARBON_FRACTION evidence', () => {
      const declaration = PREVENTED_EMISSIONS_FINDINGS.declarations.find(
        ({ finding }) =>
          finding.code ===
          'prevented-emissions.FAILED.OTHERS_IF_ORGANIC_NO_CARBON_FRACTION',
      );

      expect(declaration?.meta.evidence).toStrictEqual([
        {
          field: 'localWasteClassificationId',
          label: 'Código Ibama',
          source: 'CROSS_VALIDATION',
        },
      ]);
    });

    it('should not mark the missing exceeding emission coefficient as dependent on the Recycler accreditation', async () => {
      const { ruleOutput } = await processTestCase(
        findTestCase(
          preventedEmissionsTestCases,
          'The exceeding emission coefficient is undefined (missing)',
        ),
      );

      expect(ruleOutput.resultContent?.['findings']).toStrictEqual([
        {
          code: 'prevented-emissions.FAILED.MISSING_EXCEEDING_EMISSION_COEFFICIENT',
          defaultOwner: 'RECYCLER',
        },
      ]);
    });

    it('should report an invalid rule subject when the MassID value is negative', async () => {
      const { ruleOutput } = await processTestCase({
        ...findTestCase(
          preventedEmissionsTestCases,
          'The exceeding emission coefficient is undefined (missing)',
        ),
        massIDDocumentValue: -1,
      });

      expect(ruleOutput.resultStatus).toBe('FAILED');
      expect(ruleOutput.resultContent).toEqual({
        findings: [
          {
            code: 'prevented-emissions.ERROR.INVALID_RULE_SUBJECT',
            defaultOwner: 'INTEGRATOR',
          },
        ],
      });
    });
  });

  describe('PreventedEmissionsProcessorErrors', () => {
    it.each(preventedEmissionsErrorTestCases)(
      'should return $resultStatus when $scenario',
      async ({
        documents,
        massIDAuditDocument,
        resultComment,
        resultStatus,
      }) => {
        const allDocuments = [massIDAuditDocument, ...documents];

        spyOnDocumentQueryServiceLoad(massIDAuditDocument, allDocuments);

        const ruleInput = stubRuleInput({
          documentId: massIDAuditDocument.id,
        });

        const ruleOutput = await ruleDataProcessor.process(ruleInput);

        expect(
          expectRuleFindings(ruleOutput, PREVENTED_EMISSIONS_FINDINGS),
        ).toEqual({
          requestId: ruleInput.requestId,
          responseToken: ruleInput.responseToken,
          responseUrl: ruleInput.responseUrl,
          resultComment,
          resultStatus,
        });
      },
    );

    it.each([
      {
        expectedFinding: {
          code: 'prevented-emissions.ERROR.MISSING_GREENHOUSE_GAS_TYPE',
          defaultOwner: 'RECYCLER',
          dependsOnAccreditation: 'Recycler',
        },
        scenario:
          'The Recycler Accreditation document does not have the Greenhouse Gas Type (GHG) attribute',
      },
      {
        expectedFinding: {
          code: 'prevented-emissions.ERROR.INVALID_BASELINES',
          defaultOwner: 'RECYCLER',
        },
        scenario: 'The Recycler Accreditation document has no valid baselines',
      },
    ])(
      'should report the exact finding for $expectedFinding.code',
      async ({ expectedFinding, scenario }) => {
        const { documents, massIDAuditDocument } = findTestCase(
          preventedEmissionsErrorTestCases,
          scenario,
        );

        spyOnDocumentQueryServiceLoad(massIDAuditDocument, [
          massIDAuditDocument,
          ...documents,
        ]);

        const ruleOutput = await ruleDataProcessor.process(
          stubRuleInput({ documentId: massIDAuditDocument.id }),
        );

        expect(ruleOutput.resultContent).toStrictEqual({
          findings: [expectedFinding],
        });
      },
    );
  });

  describe('Others (if organic) tiered resolution', () => {
    const baseline = BoldBaseline.LANDFILLS_WITH_FLARING_OF_METHANE_GAS;
    const exceedingEmissionCoefficient = 0.02;
    const othersDocumentValue = 100;
    // MassID is created in (current year + 1); the recycler's metrics event is
    // tagged for the current year so it resolves as the "last year" event.
    const massIDCreatedAt = addYears(new Date(), 1).toISOString();
    const referenceYear = getYear(new Date());

    const makeAccreditationDocuments = (
      reports: { analysisDate: string; carbonFraction: string }[] = [],
    ): Map<string, StubBoldDocumentParameters> => {
      const accreditationDocuments = new Map<
        string,
        StubBoldDocumentParameters
      >([
        [
          RECYCLER,
          {
            externalEventsMap: {
              [EMISSION_AND_COMPOSTING_METRICS]:
                stubBoldEmissionAndCompostingMetricsEvent({
                  metadataAttributes: [
                    [
                      EXCEEDING_EMISSION_COEFFICIENT,
                      exceedingEmissionCoefficient,
                    ],
                    [GREENHOUSE_GAS_TYPE, 'Methane (CH4)'],
                    [REFERENCE_YEAR, referenceYear],
                    [
                      BASELINES,
                      { [MassIDOrganicSubtype.OTHERS_IF_ORGANIC]: baseline },
                    ],
                  ],
                }),
            },
          },
        ],
      ]);

      if (reports.length > 0) {
        accreditationDocuments.set(WASTE_GENERATOR, {
          externalEventsMap: new Map(
            reports.map(({ analysisDate, carbonFraction }) => [
              analysisDate,
              stubBoldOrganicWasteCarbonCharacterizationEvent({
                metadataAttributes: [
                  [LOCAL_WASTE_CLASSIFICATION_ID, '20 01 99'],
                  [CARBON_FRACTION, carbonFraction],
                  [CARBON_ANALYSIS_DATE, analysisDate],
                  [MOISTURE_FRACTION, '0.65'],
                ],
              }),
            ]),
          ),
        });
      }

      return accreditationDocuments;
    };

    const runOthersCase = async ({
      accreditationDocuments,
      massIDDocumentsParams,
    }: {
      accreditationDocuments: Map<string, StubBoldDocumentParameters>;
      massIDDocumentsParams: StubBoldDocumentParameters;
    }) => {
      const { ruleOutput } = await createRuleTestFixture({
        accreditationDocuments,
        massIDDocumentsParams: {
          ...massIDDocumentsParams,
          partialDocument: {
            currentValue: othersDocumentValue,
            externalCreatedAt: massIDCreatedAt,
            subtype: MassIDOrganicSubtype.OTHERS_IF_ORGANIC,
          },
        },
        ruleDataProcessor,
        spyOnDocumentQueryServiceLoad,
      });

      return ruleOutput;
    };

    it('PASSES via author-defined code with source "author"', async () => {
      const ruleOutput = await runOthersCase({
        accreditationDocuments: makeAccreditationDocuments(),
        massIDDocumentsParams: makeMassIDDocumentsParameters(
          '02 01 06',
          '2026-06-01T00:00:00.000Z',
        ),
      });

      expect(ruleOutput.resultStatus).toBe('PASSED');
      expect(
        (ruleOutput.resultContent as AnyObject)['othersIfOrganicAudit'],
      ).toMatchObject({ source: 'author' });
    });

    it('degrades to a controlled FAILED when the MassID has no pick-up event', async () => {
      const {
        massIDAuditDocument,
        massIDDocument,
        participantsAccreditationDocuments,
      } = new BoldStubsBuilder()
        .createMassIDDocuments({
          partialDocument: {
            currentValue: othersDocumentValue,
            externalCreatedAt: massIDCreatedAt,
            subtype: MassIDOrganicSubtype.OTHERS_IF_ORGANIC,
          },
        })
        .createMassIDAuditDocuments()
        .createMethodologyDocument()
        .createParticipantAccreditationDocuments(makeAccreditationDocuments())
        .build();

      const massIDDocumentWithoutPickUp = {
        ...massIDDocument,
        externalEvents: massIDDocument.externalEvents?.filter(
          (event) => event.name !== PICK_UP.toString(),
        ),
      };

      spyOnDocumentQueryServiceLoad(massIDAuditDocument, [
        massIDDocumentWithoutPickUp,
        massIDAuditDocument,
        ...participantsAccreditationDocuments.values(),
      ]);

      const ruleOutput = await ruleDataProcessor.process(
        stubRuleInput({ documentId: massIDAuditDocument.id }),
      );

      // With no pick-up event the local waste classification is absent, so the
      // resolver rejects the classification and the rule produces a controlled
      // FAILED rather than crashing. (The pick-up-date fallback itself is only
      // reachable when a pick-up event exists without a timestamp, which the
      // stub builder never produces, so it is not asserted here.)
      expect(ruleOutput.resultStatus).toBe('FAILED');
      expect(ruleOutput.resultComment).toBe(
        new PreventedEmissionsProcessorErrors().ERROR_MESSAGE
          .INVALID_CLASSIFICATION_ID,
      );
      expect(ruleOutput.resultContent).toEqual({
        findings: [
          {
            code: 'prevented-emissions.ERROR.INVALID_CLASSIFICATION_ID',
            defaultOwner: 'INTEGRATOR',
          },
        ],
      });
    });

    const earlierReport = {
      analysisDate: '2026-04-01',
      carbonFraction: '0.10',
    };
    const latestReport = { analysisDate: '2026-05-01', carbonFraction: '0.12' };
    const futureReport = { analysisDate: '2026-08-01', carbonFraction: '0.30' };
    const nextDayReport = {
      analysisDate: '2026-06-02',
      carbonFraction: '0.28',
    };
    const expiredReport = {
      analysisDate: '2023-06-01',
      carbonFraction: '0.24',
    };
    const boundaryReport = {
      analysisDate: '2024-06-01',
      carbonFraction: '0.22',
    };
    const collectionDateReport = {
      analysisDate: '2026-06-01T22:00:00.000Z',
      carbonFraction: '0.14',
    };
    const dateOnlyReport = {
      analysisDate: '2026-06-01',
      carbonFraction: '0.16',
    };
    const previousDayReport = {
      analysisDate: '2026-05-31T23:30:00.000Z',
      carbonFraction: '0.18',
    };

    it.each([
      ['within two years', [latestReport], latestReport],
      [
        'earlier valid report plus a future report',
        [latestReport, futureReport],
        latestReport,
      ],
      [
        'newest of several eligible reports',
        [latestReport, earlierReport],
        latestReport,
      ],
      [
        'analysis on the collection date',
        [collectionDateReport],
        collectionDateReport,
      ],
      [
        'mixed date-only and timestamp reports ordered in UTC',
        [dateOnlyReport, previousDayReport],
        dateOnlyReport,
      ],
      [
        'collection exactly two years after analysis',
        [boundaryReport],
        boundaryReport,
      ],
    ] as const)(
      'PASSES via the generator characterization for %s',
      async (_scenario, reports, selectedReport) => {
        const ruleOutput = await runOthersCase({
          accreditationDocuments: makeAccreditationDocuments([...reports]),
          massIDDocumentsParams: makeMassIDDocumentsParameters(
            '20 01 99',
            '2026-06-01T00:00:00.000Z',
          ),
        });

        expect(ruleOutput.resultStatus).toBe('PASSED');
        expect(
          (ruleOutput.resultContent as AnyObject)['othersIfOrganicAudit'],
        ).toMatchObject({
          ...selectedReport,
          moistureFraction: '0.65',
          source: 'generator',
        });
      },
    );

    it.each([
      ['only a future report', [futureReport]],
      ['collection one day before analysis', [nextDayReport]],
      ['only an expired report', [expiredReport]],
      [
        'collection one day past two years',
        [{ analysisDate: '2024-05-31', carbonFraction: '0.22' }],
      ],
      ['expired and future reports', [expiredReport, futureReport]],
      ['no reports', []],
    ] as const)(
      'returns the missing-characterization finding for %s',
      async (_scenario, reports) => {
        const ruleOutput = await runOthersCase({
          accreditationDocuments: makeAccreditationDocuments([...reports]),
          massIDDocumentsParams: makeMassIDDocumentsParameters(
            '20 01 99',
            '2026-06-01T00:00:00.000Z',
          ),
        });

        expect(ruleOutput.resultStatus).toBe('FAILED');
        expect(ruleOutput.resultComment).toBe(
          RESULT_COMMENTS.failed.OTHERS_IF_ORGANIC_NO_CARBON_FRACTION(
            '20 01 99',
          ),
        );
        expect(ruleOutput.resultContent?.['findings']).toEqual([
          {
            code: 'prevented-emissions.FAILED.OTHERS_IF_ORGANIC_NO_CARBON_FRACTION',
            defaultOwner: 'RECYCLER',
          },
        ]);
        expect(ruleOutput.resultContent?.['crossValidation']).toStrictEqual({
          localWasteClassificationId: '20 01 99',
        });
      },
    );
  });
});

describe('PREVENTED_EMISSIONS_FINDINGS', () => {
  it('should declare an accreditation dependency only where the TEST synthetic accreditation fabricates or omits the value', () => {
    expect(listAccreditationDependencies(PREVENTED_EMISSIONS_FINDINGS)).toEqual(
      {
        'prevented-emissions.ERROR.MISSING_GREENHOUSE_GAS_TYPE': 'Recycler',
        'prevented-emissions.ERROR.MISSING_RECYCLER_ACCREDITATION_DOCUMENT':
          'Recycler',
        'prevented-emissions.FAILED.MISSING_RECYCLING_BASELINE_FOR_WASTE_SUBTYPE':
          'Recycler',
      },
    );
  });
});
