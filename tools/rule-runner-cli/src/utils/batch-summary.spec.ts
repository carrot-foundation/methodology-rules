import { logger } from '@carrot-fndn/shared/helpers';
import { mkdir, writeFile } from 'node:fs/promises';

import {
  appendBreakdown,
  buildReasonCodeBreakdown,
  writeJsonLog,
} from './batch-summary';

vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
}));

const mockMkdir = mkdir as vi.MockedFunction<typeof mkdir>;
const mockWriteFile = writeFile as vi.MockedFunction<typeof writeFile>;

describe('buildReasonCodeBreakdown', () => {
  it('should count findings once per result under the matching status', () => {
    const findings = [
      { code: 'synthetic.RESULT.FAILURE', defaultOwner: 'CARROT' },
      { code: 'synthetic.RESULT.FAILURE', defaultOwner: 'CARROT' },
    ];
    const results = [
      { resultContent: { findings }, resultStatus: 'failed' },
      { resultContent: { findings }, resultStatus: 'FAILED' },
      { resultContent: { findings }, resultStatus: 'PASSED' },
    ];

    expect(buildReasonCodeBreakdown(results, 'failReasons')).toStrictEqual([
      { code: 'synthetic.RESULT.FAILURE', count: 2 },
    ]);
    expect(buildReasonCodeBreakdown(results, 'reviewReasons')).toStrictEqual(
      [],
    );
  });

  it('should keep legacy reasons and append only distinct findings', () => {
    const results = [
      {
        resultContent: {
          failReasons: [{ code: 'MTR_NUMBER_NOT_IN_CDF' }],
          findings: [
            {
              code: 'document-manifest-data.CROSS_VALIDATION.MTR_NUMBER_NOT_IN_CDF',
              defaultOwner: 'INTEGRATOR',
            },
            {
              code: 'document-manifest-data.DOCUMENT_EXTRACTION.BLANK_FIELD',
              defaultOwner: 'RECYCLER',
            },
            { code: 'BLANK_FIELD_RECEIVING_DATE', defaultOwner: 'RECYCLER' },
            {
              code: 'document-manifest-data.RESULT.MISSING_EVENT',
              defaultOwner: 'INTEGRATOR',
            },
          ],
          reviewReasons: [{ code: 'BLANK_FIELD_RECEIVING_DATE' }],
        },
        resultStatus: 'FAILED',
      },
    ];

    expect(buildReasonCodeBreakdown(results, 'failReasons')).toStrictEqual([
      { code: 'MTR_NUMBER_NOT_IN_CDF', count: 1 },
      { code: 'document-manifest-data.RESULT.MISSING_EVENT', count: 1 },
    ]);
    expect(buildReasonCodeBreakdown(results, 'reviewReasons')).toStrictEqual([
      { code: 'BLANK_FIELD_RECEIVING_DATE', count: 1 },
    ]);
  });

  it('should count unmatched review findings alongside legacy privacy reasons', () => {
    const results = [
      {
        resultContent: {
          findings: [
            {
              code: 'privacy-flags.REVIEW_REQUIRED.ACTOR_IS_PUBLIC',
              defaultOwner: 'INTEGRATOR',
            },
            {
              code: 'privacy-flags.REVIEW_REQUIRED.EVENT_PRESERVE_SENSITIVE_DATA',
              defaultOwner: 'INTEGRATOR',
            },
            {
              code: 'synthetic.RESULT.REVIEW',
              defaultOwner: 'CARROT',
            },
          ],
          reviewReasons: [
            { code: 'PRIVACY_EVENT_IS_PUBLIC_MISMATCH' },
            { code: 'PRIVACY_ACTOR_PRESERVE_SENSITIVE_DATA' },
          ],
        },
        resultStatus: 'review_required',
      },
    ];

    expect(buildReasonCodeBreakdown(results, 'reviewReasons')).toStrictEqual([
      { code: 'PRIVACY_EVENT_IS_PUBLIC_MISMATCH', count: 1 },
      { code: 'PRIVACY_ACTOR_PRESERVE_SENSITIVE_DATA', count: 1 },
      { code: 'synthetic.RESULT.REVIEW', count: 1 },
    ]);
  });

  it('should count reason codes from resultContent', () => {
    const results = [
      {
        resultContent: {
          reviewReasons: [{ code: 'A' }, { code: 'B' }, { code: 'A' }],
        },
        resultStatus: 'REVIEW_REQUIRED',
      },
      {
        resultContent: {
          reviewReasons: [{ code: 'B' }],
        },
        resultStatus: 'REVIEW_REQUIRED',
      },
    ];

    const breakdown = buildReasonCodeBreakdown(results, 'reviewReasons');

    expect(breakdown).toStrictEqual([
      { code: 'A', count: 2 },
      { code: 'B', count: 2 },
    ]);
  });

  it('should return empty array when no reasons exist', () => {
    const results = [{ resultContent: undefined, resultStatus: 'PASSED' }];

    expect(buildReasonCodeBreakdown(results, 'reviewReasons')).toStrictEqual(
      [],
    );
  });

  it('should skip non-array reasons', () => {
    const results = [
      {
        resultContent: { reviewReasons: 'not-an-array' },
        resultStatus: 'REVIEW_REQUIRED',
      },
    ];

    expect(buildReasonCodeBreakdown(results, 'reviewReasons')).toStrictEqual(
      [],
    );
  });

  it('should skip reasons without string code', () => {
    const results = [
      {
        resultContent: {
          reviewReasons: [{ code: 123 }, { notCode: 'A' }, null, 'string'],
        },
        resultStatus: 'REVIEW_REQUIRED',
      },
    ];

    expect(buildReasonCodeBreakdown(results, 'reviewReasons')).toStrictEqual(
      [],
    );
  });

  it('should sort by count descending', () => {
    const results = [
      {
        resultContent: {
          failReasons: [
            { code: 'RARE' },
            { code: 'COMMON' },
            { code: 'COMMON' },
            { code: 'COMMON' },
          ],
        },
        resultStatus: 'FAILED',
      },
    ];

    const breakdown = buildReasonCodeBreakdown(results, 'failReasons');

    expect(breakdown[0]).toStrictEqual({ code: 'COMMON', count: 3 });
    expect(breakdown[1]).toStrictEqual({ code: 'RARE', count: 1 });
  });
});

describe('appendBreakdown', () => {
  it('should not append when breakdown is empty', () => {
    const lines: string[] = ['existing'];

    appendBreakdown(lines, 'Title:', [], (text) => text);

    expect(lines).toStrictEqual(['existing']);
  });

  it('should append title and color-formatted codes', () => {
    const lines: string[] = [];

    appendBreakdown(
      lines,
      'Review Reason Codes:',
      [
        { code: 'A', count: 3 },
        { code: 'B', count: 1 },
      ],
      (text) => `[yellow]${text}[/yellow]`,
    );

    expect(lines).toContain('[yellow]  A: 3[/yellow]');
    expect(lines).toContain('[yellow]  B: 1[/yellow]');
  });
});

describe('writeJsonLog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMkdir.mockResolvedValue(undefined);
    mockWriteFile.mockResolvedValue(undefined);
  });

  it('should create logs directory and write JSON file', async () => {
    const data = [{ id: 1 }, { id: 2 }];

    await writeJsonLog(data, 'test-prefix');

    expect(mockMkdir).toHaveBeenCalledWith(expect.stringContaining('logs'), {
      recursive: true,
    });
    expect(mockWriteFile).toHaveBeenCalledWith(
      expect.stringContaining('test-prefix-'),
      JSON.stringify(data, null, 2),
      'utf8',
    );
  });

  it('should use custom path when provided', async () => {
    const data = [{ id: 1 }];

    await writeJsonLog(data, 'prefix', 'custom/path.json');

    expect(mockWriteFile).toHaveBeenCalledWith(
      'custom/path.json',
      expect.any(String),
      'utf8',
    );
  });

  it('should log the file path', async () => {
    const infoSpy = vi.spyOn(logger, 'info');

    await writeJsonLog([{ id: 1 }], 'my-prefix');

    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringContaining('my-prefix JSON written to:'),
    );
  });
});
