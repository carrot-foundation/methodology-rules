import type {
  RuleExecutionContext,
  RuleOutput,
} from '@carrot-fndn/shared/rule/types';

import {
  DocumentQueryService,
  loadDocument,
} from '@carrot-fndn/shared/methodologies/bold/io-helpers';
import {
  BoldStubsBuilder,
  expectRuleFindings,
  findTestCase,
  stubBoldMassIDRecyclingManifestEvent,
  stubBoldMassIDTransportManifestEvent,
  stubDocument,
  stubDocumentEventAttachment,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import * as ruleResult from '@carrot-fndn/shared/rule/result';
import { stubContext, stubRuleInput } from '@carrot-fndn/shared/testing';
import {
  textExtractor,
  TextractDeadlineError,
} from '@carrot-fndn/shared/text-extractor';
import { DocumentEventAttributeFormat } from '@carrot-fndn/shared/types';

import { RESULT_COMMENTS } from './document-manifest-data.constants';
import { crossValidateWithTextract } from './document-manifest-data.extractor';
import { DOCUMENT_MANIFEST_DATA_FINDINGS } from './document-manifest-data.findings';
import { documentManifestDataLambda } from './document-manifest-data.lambda';
import { DocumentManifestDataProcessor } from './document-manifest-data.processor';
import {
  approvedIssueDateExceptionTestCases,
  buildApprovedIssueDateExceptionDocuments,
  crossValidationTestCases,
  documentManifestDataTestCases,
  exceptionTestCases,
} from './document-manifest-data.test-cases';

const { DOCUMENT_NUMBER, DOCUMENT_TYPE } = BoldAttributeName;
const { RECYCLING_MANIFEST, TRANSPORT_MANIFEST } = BoldDocumentEventName;

type DocumentManifestDataTestCase =
  (typeof documentManifestDataTestCases)[number];

vi.mock('@carrot-fndn/shared/methodologies/bold/io-helpers');
vi.mock('./document-manifest-data.extractor');

vi.mock('@carrot-fndn/shared/env', () => ({
  getDocumentAttachmentBucketName: () => mockBucketName,
  getDocumentBucketName: () => 'test-bucket',
  getEnvironment: () => 'development',
  getNodeEnv: () => 'test',
  getSentryDsn: () => undefined,
}));

let mockBucketName: string | undefined = 'test-bucket';

describe('DocumentManifestDataProcessor', () => {
  const documentLoaderService = vi.mocked(loadDocument);
  const crossValidateWithTextractMock = vi.mocked(crossValidateWithTextract);

  beforeEach(() => {
    mockBucketName = 'test-bucket';
    vi.mocked(DocumentQueryService.prototype.load).mockResolvedValue({
      iterator: () => ({
        each: () => Promise.resolve(),
        map: () => Promise.resolve([]),
      }),
      rootDocument: stubDocument(),
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    crossValidateWithTextractMock.mockResolvedValue({
      crossValidation: {},
      extractionMetadata: {},
      failMessages: [],
      failReasons: [],
      observations: [],
      passMessages: [],
      reviewReasons: [],
      reviewRequired: false,
    });
  });

  afterEach(() => {
    mockBucketName = undefined;
    vi.useRealTimers();
  });

  it.each([
    ...[
      '',
      null,
      'no date',
      '2026-99-99T12:00:00Z',
      '2026-02-29T12:00:00Z',
      '2026-02-29',
    ].map((value) => ({ status: 'FAILED', value })),
    ...[
      '2024-02-29',
      '20240229',
      '29/02/2024',
      '29-02-2024',
      '2024-02-29T12:00:00',
      '2024-02-29T12:00Z',
      '2024-02-29T12:00:00-0300',
      '2024-02-29T12:00:00z',
      '2024-02-29 12:00:00Z',
    ].map((value) => ({ status: 'PASSED', value })),
  ])(
    'should return $status for declared issue date $value',
    async ({ status, value }) => {
      const { massIDDocument } = new BoldStubsBuilder()
        .createMassIDDocuments({
          externalEventsMap: {
            [TRANSPORT_MANIFEST]: stubBoldMassIDTransportManifestEvent({
              metadataAttributes: [
                {
                  format: DocumentEventAttributeFormat.DATE,
                  name: BoldAttributeName.ISSUE_DATE,
                  value,
                },
              ],
            }),
          },
        })
        .build();

      documentLoaderService.mockResolvedValueOnce(massIDDocument);
      const output = await new DocumentManifestDataProcessor({
        documentManifestType: TRANSPORT_MANIFEST,
      }).process(stubRuleInput());

      const expectedFindings =
        status === 'FAILED'
          ? [
              {
                code: 'document-manifest-data.RESULT.INVALID_ISSUE_DATE_VALUE',
                defaultOwner: 'INTEGRATOR',
              },
            ]
          : [];

      expect(output.resultStatus).toBe(status);
      expect(output.resultContent?.['findings'] ?? []).toEqual(
        expectedFindings,
      );
      expect(crossValidateWithTextractMock).toHaveBeenCalledTimes(
        status === 'PASSED' ? 1 : 0,
      );
    },
  );

  it.each(approvedIssueDateExceptionTestCases)(
    'should handle missing Issue Date with $scenario',
    async ({ expected, scenario, validUntil }) => {
      const { accreditation, massIDDocument } =
        buildApprovedIssueDateExceptionDocuments({ scenario, validUntil });

      vi.mocked(DocumentQueryService.prototype.load).mockResolvedValueOnce({
        iterator: () => ({
          each: (callback) => {
            callback({ document: massIDDocument });
            callback({ document: accreditation });

            return Promise.resolve();
          },
          map: (callback) =>
            Promise.resolve([callback({ document: accreditation })]),
        }),
        rootDocument: massIDDocument,
      });
      documentLoaderService.mockResolvedValueOnce(massIDDocument);

      const output = await new DocumentManifestDataProcessor({
        documentManifestType: RECYCLING_MANIFEST,
      }).process(stubRuleInput());

      expect(output.resultStatus).toBe(expected);

      expect(
        output.resultComment?.includes(RESULT_COMMENTS.MISSING_ISSUE_DATE),
      ).toBe(expected === 'FAILED');
      expect(crossValidateWithTextractMock).toHaveBeenCalledTimes(
        expected === 'PASSED' ? 1 : 0,
      );
    },
  );

  it('should fail when the parent document cannot be loaded', async () => {
    documentLoaderService.mockResolvedValueOnce(undefined);
    const output = await new DocumentManifestDataProcessor({
      documentManifestType: RECYCLING_MANIFEST,
    }).process(stubRuleInput());

    expect(output.resultStatus).toBe('FAILED');
    expect(DocumentQueryService.prototype.load).not.toHaveBeenCalled();
  });

  it('should throw when documentManifestType is invalid', () => {
    expect(
      () =>
        new DocumentManifestDataProcessor({
          documentManifestType: 'INVALID' as never,
        }),
    ).toThrow('Invalid documentManifestType "INVALID"');
  });

  const processTestCase = async (
    {
      crossValidationFailReasons: failReasons = [],
      crossValidationObservations: observations = [],
      crossValidationPassMessages: passMessages = [],
      crossValidationReviewReasons: reviewReasons = [],
      documentManifestType,
      events,
    }: DocumentManifestDataTestCase,
    comparisons: Partial<
      Pick<
        Awaited<ReturnType<typeof crossValidateWithTextract>>,
        'crossValidation' | 'crossValidationByAttachment'
      >
    > = {},
    execution?: RuleExecutionContext,
  ): Promise<{
    ruleInput: ReturnType<typeof stubRuleInput>;
    ruleOutput: RuleOutput;
  }> => {
    crossValidateWithTextractMock.mockResolvedValue({
      crossValidation: {},
      extractionMetadata: {},
      failMessages: failReasons.map(({ description }) => description),
      failReasons,
      observations,
      passMessages,
      reviewReasons,
      reviewRequired: reviewReasons.length > 0,
      ...comparisons,
    });

    const ruleInput = stubRuleInput();
    const { massIDDocument } = new BoldStubsBuilder()
      .createMassIDDocuments({
        externalEventsMap: events,
      })
      .build();

    documentLoaderService.mockResolvedValueOnce(massIDDocument);

    const ruleOutput = await new DocumentManifestDataProcessor({
      documentManifestType,
    }).process(ruleInput, execution);

    return { ruleInput, ruleOutput };
  };

  it.each([
    ...exceptionTestCases,
    ...documentManifestDataTestCases,
    ...crossValidationTestCases,
  ])('should return $resultStatus when $scenario', async (testCase) => {
    const { resultComment, resultStatus } = testCase;
    const { ruleInput, ruleOutput } = await processTestCase(testCase);

    expect(ruleOutput.requestId).toBe(ruleInput.requestId);
    expect(ruleOutput.responseToken).toBe(ruleInput.responseToken);
    expect(ruleOutput.responseUrl).toBe(ruleInput.responseUrl);
    expect(ruleOutput.resultStatus).toBe(resultStatus);
    expect(ruleOutput.resultComment).toContain(
      resultComment.split('.')[0] ?? '',
    );
    expectRuleFindings(ruleOutput, DOCUMENT_MANIFEST_DATA_FINDINGS);
  });

  it('should return no resultContent when an exemption justification replaces the attachment', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(
        documentManifestDataTestCases,
        `The MassID document has a ${BoldAttributeName.EXEMPTION_JUSTIFICATION} without attachment`,
      ),
    );

    expect(ruleOutput.resultStatus).toBe('PASSED');
    expect(ruleOutput.resultContent).toBeUndefined();
  });

  it.each([
    {
      crossValidation: { documentNumber: { isMatch: true } },
      extractionMetadata: {},
      scenario: 'cross-validation',
    },
    {
      crossValidation: {},
      extractionMetadata: {
        'attachment-1': {
          documentType: 'MTR',
          layoutId: null,
          layouts: null,
          s3Uri: 's3://test-bucket/attachment-1',
        },
      },
      scenario: 'extraction metadata',
    },
  ])(
    'should keep only the non-empty $scenario evidence in the resultContent of a passed result',
    async ({ crossValidation, extractionMetadata, scenario }) => {
      const testCase = findTestCase(
        documentManifestDataTestCases,
        `The MassID document has a ${BoldAttributeName.EXEMPTION_JUSTIFICATION} without attachment`,
      );

      crossValidateWithTextractMock.mockResolvedValue({
        crossValidation,
        extractionMetadata,
        failMessages: [],
        failReasons: [],
        observations: [],
        passMessages: [],
        reviewReasons: [],
        reviewRequired: false,
      });
      const { massIDDocument } = new BoldStubsBuilder()
        .createMassIDDocuments({ externalEventsMap: testCase.events })
        .build();

      documentLoaderService.mockResolvedValueOnce(massIDDocument);

      const ruleOutput = await new DocumentManifestDataProcessor({
        documentManifestType: testCase.documentManifestType,
      }).process(stubRuleInput());

      expect(ruleOutput.resultContent).toEqual(
        scenario === 'cross-validation'
          ? { crossValidation }
          : { extractionMetadata },
      );
    },
  );

  it('should return one finding per joined failure message in the same order', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(
        documentManifestDataTestCases,
        `The MassID document has a ${RECYCLING_MANIFEST} event without a ${DOCUMENT_NUMBER} and ${DOCUMENT_TYPE}`,
      ),
    );

    expect(ruleOutput.resultComment).toBe(
      `${RESULT_COMMENTS.MISSING_DOCUMENT_TYPE} ${RESULT_COMMENTS.MISSING_DOCUMENT_NUMBER}`,
    );
    expect(ruleOutput.resultContent?.['findings']).toEqual([
      DOCUMENT_MANIFEST_DATA_FINDINGS.finding('RESULT.MISSING_DOCUMENT_TYPE'),
      DOCUMENT_MANIFEST_DATA_FINDINGS.finding('RESULT.MISSING_DOCUMENT_NUMBER'),
    ]);
  });

  it('should return the CROSS_VALIDATION finding of each review reason when cross-validation requires review', async () => {
    const testCase = findTestCase(
      crossValidationTestCases,
      'Cross-validation requires review',
    );
    const { ruleOutput } = await processTestCase(testCase);

    expect(ruleOutput.resultStatus).toBe('REVIEW_REQUIRED');
    expect(ruleOutput.resultContent).toMatchObject({
      findings: (testCase.crossValidationReviewReasons ?? []).map(
        ({ code }) => ({
          code: `document-manifest-data.CROSS_VALIDATION.${code}`,
        }),
      ),
    });
    expect(ruleOutput.resultContent?.['findings']).toEqual([
      DOCUMENT_MANIFEST_DATA_FINDINGS.finding(
        'CROSS_VALIDATION.VEHICLE_PLATE_MISMATCH',
      ),
      DOCUMENT_MANIFEST_DATA_FINDINGS.finding(
        'CROSS_VALIDATION.FIELD_NOT_EXTRACTED',
      ),
    ]);
  });

  it('should return the fail reason findings before the review reason findings when cross-validation fails', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(
        crossValidationTestCases,
        'Cross-validation finds mismatches and also requires review for other fields',
      ),
    );

    expect(ruleOutput.resultContent?.['findings']).toEqual([
      DOCUMENT_MANIFEST_DATA_FINDINGS.finding(
        'CROSS_VALIDATION.DOCUMENT_NUMBER_MISMATCH',
      ),
      DOCUMENT_MANIFEST_DATA_FINDINGS.finding(
        'CROSS_VALIDATION.VEHICLE_PLATE_MISMATCH',
      ),
    ]);
  });

  it('should return the observation findings when cross-validation passes with observations', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(
        crossValidationTestCases,
        'Cross-validation passes with an observation',
      ),
    );

    expect(ruleOutput.resultStatus).toBe('PASSED');
    expect(ruleOutput.resultContent?.['findings']).toEqual([
      DOCUMENT_MANIFEST_DATA_FINDINGS.finding(
        'CROSS_VALIDATION.TRANSPORT_DATE_WITHIN_TOLERANCE',
      ),
    ]);
  });

  it.each(crossValidationTestCases)(
    'keeps per-attachment comparisons in the stored result when $scenario',
    async (testCase) => {
      const crossValidation = {
        documentNumber: { event: 'synthetic-second', extracted: 'second' },
      };
      const crossValidationByAttachment = {
        'att-1': {
          documentNumber: { event: 'synthetic-first', extracted: 'first' },
        },
        'att-2': crossValidation,
      };
      const comparisons = { crossValidation, crossValidationByAttachment };

      const { ruleOutput } = await processTestCase(testCase, comparisons);

      expect(ruleOutput.resultStatus).toBe(testCase.resultStatus);
      expect(ruleOutput.resultContent).toMatchObject(comparisons);
    },
  );

  it.each([
    {
      documentManifestType: TRANSPORT_MANIFEST,
      expectedAttachments: 1,
      recyclingManifestDocumentType: 'CDF',
    },
    {
      documentManifestType: TRANSPORT_MANIFEST,
      expectedAttachments: 0,
      recyclingManifestDocumentType: 'MTR',
    },
    {
      documentManifestType: RECYCLING_MANIFEST,
      expectedAttachments: 0,
      recyclingManifestDocumentType: 'CDF',
    },
  ])(
    'should give the $documentManifestType rule $expectedAttachments $recyclingManifestDocumentType attachment(s) to prove a receipt',
    async ({
      documentManifestType,
      expectedAttachments,
      recyclingManifestDocumentType,
    }) => {
      const testCase = findTestCase(
        crossValidationTestCases,
        'Cross-validation passes with an observation',
      );

      await processTestCase({
        ...testCase,
        documentManifestType,
        events: {
          ...testCase.events,
          [RECYCLING_MANIFEST]: stubBoldMassIDRecyclingManifestEvent({
            metadataAttributes: [
              [DOCUMENT_TYPE, recyclingManifestDocumentType],
              [DOCUMENT_NUMBER, 'CDF-001'],
            ],
            partialDocumentEvent: {
              attachments: [
                stubDocumentEventAttachment({ label: RECYCLING_MANIFEST }),
              ],
            },
          }),
        },
      });

      const [input] = crossValidateWithTextractMock.mock.lastCall ?? [];

      expect(input?.recyclingManifests?.attachmentInfos ?? []).toHaveLength(
        expectedAttachments,
      );
      expect(
        input?.recyclingManifests?.documentManifestEvents.map(
          ({ documentType }) => documentType,
        ) ?? [],
      ).toEqual(expectedAttachments > 0 ? ['CDF'] : []);
    },
  );

  it('should forward the invocation deadline to Textract cross-validation', async () => {
    const testCase = findTestCase(
      crossValidationTestCases,
      'Cross-validation passes with an observation',
    );
    const deadlineMs = 10_000;

    await processTestCase(testCase, {}, { textractDeadlineMs: deadlineMs });

    expect(crossValidateWithTextractMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ deadlineMs }),
    );
  });

  it('should return the extraction failure finding when the document extraction fails', async () => {
    const { ruleOutput } = await processTestCase(
      findTestCase(crossValidationTestCases, 'The document extraction fails'),
    );

    expect(ruleOutput.resultStatus).toBe('FAILED');
    expect(ruleOutput.resultContent?.['findings']).toEqual([
      DOCUMENT_MANIFEST_DATA_FINDINGS.finding(
        'DOCUMENT_EXTRACTION.EXTRACTION_FAILED',
      ),
    ]);
  });

  it('should reject the manifest Lambda without reporting a finding when Textract aborts', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));

    const { documentManifestType, events } = findTestCase(
      crossValidationTestCases,
      'Cross-validation passes with an observation',
    );
    const { massIDDocument } = new BoldStubsBuilder()
      .createMassIDDocuments({ externalEventsMap: events })
      .build();
    const actualExtractor = await vi.importActual<
      typeof import('./document-manifest-data.extractor')
    >('./document-manifest-data.extractor');
    const error = new TextractDeadlineError();

    documentLoaderService.mockResolvedValueOnce(massIDDocument);
    crossValidateWithTextractMock.mockImplementationOnce(
      actualExtractor.crossValidateWithTextract,
    );
    const extract = vi
      .spyOn(textExtractor, 'extractText')
      .mockRejectedValueOnce(error);
    const report = vi
      .spyOn(ruleResult, 'reportRuleResults')
      .mockResolvedValue(undefined);

    try {
      const handler = documentManifestDataLambda({ documentManifestType });

      await expect(
        handler(
          stubRuleInput(),
          { ...stubContext(), getRemainingTimeInMillis: () => 30_000 },
          () => {},
        ),
      ).rejects.toBe(error);
      expect(extract).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ deadlineMs: Date.now() + 19_000 }),
      );
      expect(report).not.toHaveBeenCalled();
    } finally {
      extract.mockRestore();
      report.mockRestore();
    }
  });
});
