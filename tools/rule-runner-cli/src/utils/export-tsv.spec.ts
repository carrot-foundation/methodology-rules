import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { RuleResultEntry } from './batch-summary';

describe('export-tsv.sh', () => {
  it.each<{
    content: RuleResultEntry['resultContent'];
    rows: string[][];
    status: string;
  }>([
    {
      content: {
        findings: [
          { code: 'synthetic.RESULT.FAILURE', defaultOwner: 'CARROT' },
          { code: 'synthetic.RESULT.FAILURE', defaultOwner: 'CARROT' },
        ],
      },
      rows: [['FAILED', 'synthetic.RESULT.FAILURE', '', '']],
      status: 'FAILED',
    },
    {
      content: {
        findings: [
          { code: 'synthetic.RESULT.FAILURE', defaultOwner: 'CARROT' },
        ],
      },
      rows: [['FAILED', 'synthetic.RESULT.FAILURE', '', '']],
      status: 'failed',
    },
    {
      content: {
        findings: [
          { code: 'synthetic.RESULT.REVIEW', defaultOwner: 'CARROT' },
          {
            code: 'privacy-flags.REVIEW_REQUIRED.ACTOR_IS_PUBLIC',
            defaultOwner: 'INTEGRATOR',
          },
        ],
        reviewReasons: [
          {
            code: 'PRIVACY_EVENT_IS_PUBLIC_MISMATCH',
            description: 'Visibility mismatch',
          },
        ],
      },
      rows: [
        [
          'REVIEW_REQUIRED',
          'PRIVACY_EVENT_IS_PUBLIC_MISMATCH',
          'Visibility mismatch',
          '',
        ],
        ['REVIEW_REQUIRED', 'synthetic.RESULT.REVIEW', '', ''],
      ],
      status: 'review_required',
    },
    {
      content: {
        findings: [
          { code: 'synthetic.RESULT.OBSERVATION', defaultOwner: 'CARROT' },
        ],
      },
      rows: [],
      status: 'PASSED',
    },
    {
      content: {
        failReasons: [{ code: 'LEGACY_FAILURE', description: 'Legacy fail' }],
        reviewReasons: [
          { code: 'LEGACY_REVIEW', description: 'Legacy review' },
        ],
      },
      rows: [
        ['FAILED', 'LEGACY_FAILURE', 'Legacy fail', ''],
        ['REVIEW_REQUIRED', 'LEGACY_REVIEW', 'Legacy review', ''],
      ],
      status: 'FAILED',
    },
    {
      content: {
        failReasons: [
          { code: 'MTR_NUMBER_NOT_IN_CDF', description: 'Manifest mismatch' },
        ],
        findings: [
          {
            code: 'document-manifest-data.CROSS_VALIDATION.MTR_NUMBER_NOT_IN_CDF',
            defaultOwner: 'INTEGRATOR',
          },
          {
            code: 'document-manifest-data.DOCUMENT_EXTRACTION.LOW_CONFIDENCE_FIELD',
            defaultOwner: 'RECYCLER',
          },
          { code: 'LOW_CONFIDENCE_RECEIVING_DATE', defaultOwner: 'RECYCLER' },
          {
            code: 'document-manifest-data.RESULT.MISSING_EVENT',
            defaultOwner: 'INTEGRATOR',
          },
        ],
        reviewReasons: [
          {
            code: 'LOW_CONFIDENCE_RECEIVING_DATE',
            comparedFields: [
              { event: 'Expected', extracted: 'Read', field: 'receivingDate' },
            ],
            description: 'Low confidence',
          },
        ],
      },
      rows: [
        ['FAILED', 'MTR_NUMBER_NOT_IN_CDF', 'Manifest mismatch', ''],
        [
          'REVIEW_REQUIRED',
          'LOW_CONFIDENCE_RECEIVING_DATE',
          'Low confidence',
          'receivingDate: event=Expected extracted=Read',
        ],
        ['FAILED', 'document-manifest-data.RESULT.MISSING_EVENT', '', ''],
      ],
      status: 'FAILED',
    },
  ])(
    'should export the reason rows for $status with $content',
    async ({ content, rows, status }) => {
      const directory = await mkdtemp(path.join(tmpdir(), 'export-tsv-'));

      try {
        const inputFile = path.join(directory, 'rule-failures-synthetic.json');
        const outputFile = path.join(directory, 'rule-failures-synthetic.tsv');
        const script = path.resolve(__dirname, '../../scripts/export-tsv.sh');

        await writeFile(
          inputFile,
          JSON.stringify([
            {
              documentId: 'synthetic-document',
              resultContent: content,
              resultStatus: status,
            },
          ]),
        );
        execFileSync('/bin/bash', [script, inputFile]);

        const output = await readFile(outputFile, 'utf8');
        const [header, ...data] = output.trimEnd().split('\n');

        expect(header?.split('\t').slice(6, 9)).toStrictEqual([
          'reasonCode',
          'reasonDescription',
          'comparedFields',
        ]);
        expect(
          data.map((line) => {
            const columns = line.split('\t');

            return [columns[0], columns[6], columns[7] ?? '', columns[8] ?? ''];
          }),
        ).toStrictEqual(rows);
      } finally {
        await rm(directory, { force: true, recursive: true });
      }
    },
  );
});
