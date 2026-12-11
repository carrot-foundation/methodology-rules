import { bold } from '@carrot-fndn/shared/cli';
import { logger } from '@carrot-fndn/shared/helpers';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const LOGS_DIR = path.resolve(__dirname, '../../logs');

export interface RuleResultEntry {
  resultComment?: string | undefined;
  resultContent?: Record<string, unknown> | undefined;
  resultStatus: string;
}

interface ReasonCodeBreakdown {
  code: string;
  count: number;
}

const readCodes = (reasons: unknown): string[] =>
  Array.isArray(reasons)
    ? (reasons as unknown[]).flatMap((reason) =>
        typeof reason === 'object' &&
        reason !== null &&
        'code' in reason &&
        typeof reason.code === 'string'
          ? [reason.code]
          : [],
      )
    : [];

// Dual-format rules can emit a catalog code for a more detailed legacy reason.
// Keep this matching in sync with scripts/export-tsv.sh.
const legacyFindingCodes = (code: string): string[] => {
  const manifestCode = code
    .replaceAll(/^BLANK_FIELD_.*/gu, 'BLANK_FIELD')
    .replaceAll(/^LOW_CONFIDENCE_.*/gu, 'LOW_CONFIDENCE_FIELD');

  const aliases = [
    code,
    `document-manifest-data.CROSS_VALIDATION.${code}`,
    `document-manifest-data.DOCUMENT_EXTRACTION.${manifestCode}`,
  ];

  if (code.startsWith('PRIVACY_')) {
    const key = code.replaceAll(/^PRIVACY_|_MISMATCH$/gu, '');
    const prefix = 'privacy-flags.REVIEW_REQUIRED.';

    aliases.push(`${prefix}${key}`);

    if (key === 'EVENT_IS_PUBLIC') {
      aliases.push(`${prefix}ACTOR_IS_PUBLIC`);
    }

    if (key === 'ACTOR_PRESERVE_SENSITIVE_DATA') {
      aliases.push(`${prefix}EVENT_PRESERVE_SENSITIVE_DATA`);
    }
  }

  return aliases;
};

export const buildReasonCodeBreakdown = (
  results: RuleResultEntry[],
  field: 'failReasons' | 'reviewReasons',
): ReasonCodeBreakdown[] => {
  const codeCounts = new Map<string, number>();
  const findingStatus = field === 'failReasons' ? 'FAILED' : 'REVIEW_REQUIRED';

  for (const result of results) {
    const { resultContent, resultStatus } = result;
    const failures = readCodes(resultContent?.['failReasons']);
    const reviews = readCodes(resultContent?.['reviewReasons']);
    const codes = field === 'failReasons' ? failures : reviews;

    if (resultStatus.toUpperCase() === findingStatus) {
      const legacyCodes = new Set(
        [...failures, ...reviews].flatMap((code) => legacyFindingCodes(code)),
      );
      const findings = new Set(readCodes(resultContent?.['findings']));

      codes.push(...[...findings].filter((code) => !legacyCodes.has(code)));
    }

    for (const code of codes) {
      codeCounts.set(code, (codeCounts.get(code) ?? 0) + 1);
    }
  }

  return [...codeCounts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count);
};

export const appendBreakdown = (
  lines: string[],
  title: string,
  breakdown: ReasonCodeBreakdown[],
  color: (text: string) => string,
): void => {
  if (breakdown.length === 0) {
    return;
  }

  lines.push('', bold(title));

  for (const { code, count } of breakdown) {
    lines.push(color(`  ${code}: ${String(count)}`));
  }
};

export const writeJsonLog = async (
  data: unknown[],
  prefix: string,
  customPath?: string,
): Promise<void> => {
  const timestamp = new Date().toISOString().replaceAll(':', '-');

  await mkdir(LOGS_DIR, { recursive: true });

  const filePath =
    customPath ?? path.join(LOGS_DIR, `${prefix}-${timestamp}.json`);

  await writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');

  logger.info(`${prefix} JSON written to: ${filePath}`);
};
