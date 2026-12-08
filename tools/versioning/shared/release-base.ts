import { execFileSync } from 'node:child_process';
import * as path from 'node:path';

export function releaseGit(root: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

export function readApplicationVersion(source: string): string | undefined {
  return /(?<!\w)version\s*:\s*['"`]([^'"`]+)['"`]/.exec(source)?.[1];
}

export function getReleaseDate(): string {
  const epoch = process.env['SOURCE_DATE_EPOCH'];
  const timestamp = epoch === undefined ? Date.now() : Number(epoch) * 1000;
  const date = new Date(timestamp);
  if (
    epoch !== undefined &&
    (!/^\d+$/.test(epoch) || Number.isNaN(date.getTime()))
  ) {
    throw new Error('SOURCE_DATE_EPOCH must be valid Unix epoch seconds.');
  }

  const iso = date.toISOString();
  return iso.slice(0, iso.indexOf('T'));
}

export function getApplicationReleaseBase(
  root: string,
  methodology: string,
  configPath: string,
): string | undefined {
  const tag = releaseGit(
    root,
    'tag',
    '--merged=HEAD',
    '--list',
    `methodology-application/${methodology}@*`,
    '--sort=-version:refname',
  ).split('\n')[0];

  // Releases may have been committed without a tag. Inspect version changes
  // newer than the tag so formatting alone cannot move the base.
  const relativePath = path.relative(root, configPath);
  const candidates = releaseGit(
    root,
    'log',
    '--first-parent',
    '--diff-merges=first-parent',
    '--format=%H %P',
    '--no-patch',
    '-G',
    '(^|[,{])[[:space:]]*version[[:space:]]*:',
    ...(tag ? [`${tag}..HEAD`] : []),
    '--',
    relativePath,
  );

  for (const candidate of candidates.split('\n').filter(Boolean)) {
    const [commit, parent] = candidate.split(' ');
    if (!commit) continue;
    if (!releaseGit(root, 'ls-tree', '--name-only', commit, '--', relativePath))
      continue;

    const current = readApplicationVersion(
      releaseGit(root, 'show', `${commit}:${relativePath}`),
    );
    const previous =
      parent &&
      releaseGit(root, 'ls-tree', '--name-only', parent, '--', relativePath)
        ? readApplicationVersion(
            releaseGit(root, 'show', `${parent}:${relativePath}`),
          )
        : undefined;

    if (current && current !== previous) return commit;
  }

  return tag || undefined;
}
