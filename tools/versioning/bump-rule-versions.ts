#!/usr/bin/env tsx

import * as fs from 'node:fs';
import * as path from 'node:path';

import ts from 'typescript';

import { readRuleDefinition } from '../../scripts/shared/rule-definition';
import { getReleaseBump } from './shared/commit-parser';
import { readRegisteredRules } from './shared/registered-rules';
import {
  getApplicationReleaseBase,
  getReleaseDate,
  releaseGit,
} from './shared/release-base';
import type { RuleBump } from './shared/types';
import { bumpVersion, highestBump } from './shared/version-utils';

const ROOT = path.resolve(__dirname, '../..');
const LIBS_METHODOLOGIES = path.join(ROOT, 'libs', 'methodologies');
const DRY_RUN = process.argv.includes('--dry-run');

interface DiscoveredRule {
  compositeKey: string;
  filePath: string;
  methodology: string;
  ruleDir: string;
  scope: string;
  slug: string;
  version: string;
}

function getRuleReleaseBases(): Map<string, string> {
  const releases = new Map<string, { distance: number; ref: string }>();

  for (const methodology of fs.readdirSync(LIBS_METHODOLOGIES)) {
    const configPath = path.join(
      LIBS_METHODOLOGIES,
      methodology,
      'rules/src/methodology-application.config.ts',
    );
    if (!fs.existsSync(configPath)) continue;

    const ref = getApplicationReleaseBase(ROOT, methodology, configPath);
    if (!ref) continue;

    const distance = Number(
      releaseGit(ROOT, 'rev-list', '--count', '--first-parent', `${ref}..HEAD`),
    );
    for (const { libScope, libSlug } of readRegisteredRules(
      ROOT,
      methodology,
    )) {
      const key = `bold/${libScope}/${libSlug}`;
      const previous = releases.get(key);
      if (!previous || distance < previous.distance) {
        releases.set(key, { distance, ref });
      }
    }
  }

  return new Map([...releases].map(([key, { ref }]) => [key, ref]));
}

function getUnreleasedRuleCommits(rule: DiscoveredRule, ref: string): string[] {
  const sourcePath = `${path.relative(ROOT, rule.ruleDir)}/src`;
  const paths = [
    sourcePath,
    ...['spec', 'test', 'test-cases', 'stubs'].map(
      (suffix) => `:(exclude,glob)${sourcePath}/**/*.${suffix}.ts`,
    ),
  ];

  if (!releaseGit(ROOT, 'diff', '--name-only', ref, 'HEAD', '--', ...paths)) {
    return [];
  }

  const commits = releaseGit(
    ROOT,
    'log',
    '--no-merges',
    '--full-history',
    '--format=%s',
    `${ref}..HEAD`,
    '--',
    ...paths,
  );
  const mergeResolutions = releaseGit(
    ROOT,
    'log',
    '--merges',
    '--full-history',
    '--remerge-diff',
    '--format=%s',
    '--no-patch',
    '-G',
    '.',
    `${ref}..HEAD`,
    '--',
    ...paths,
  );
  const subjects = [commits, mergeResolutions].flatMap((output) =>
    output ? output.split('\n') : [],
  );
  if (subjects.length > 0) {
    return subjects.filter((message) => getReleaseBump(message) !== undefined);
  }

  // A change made only during merge resolution has no non-merge commit.
  return [
    releaseGit(
      ROOT,
      'log',
      '-1',
      '--first-parent',
      '--diff-merges=first-parent',
      '--format=%s',
      `${ref}..HEAD`,
      '--',
      ...paths,
    ),
  ].filter(Boolean);
}

function locateRule(key: string): DiscoveredRule {
  const [methodology, scope, libSlug] = key.split('/');
  if (!methodology || !scope || !libSlug) {
    throw new Error(`Invalid registered rule key: ${key}`);
  }
  const ruleDir = path.join(
    LIBS_METHODOLOGIES,
    methodology,
    'rule-processors',
    scope,
    libSlug,
  );
  const srcPath = path.join(ruleDir, 'src');
  const definitionPath = path.join(srcPath, `${libSlug}.rule-definition.ts`);
  const definition = readRuleDefinition(srcPath, libSlug);

  return {
    compositeKey: key,
    filePath: definitionPath,
    methodology,
    ruleDir,
    scope,
    slug: libSlug,
    version: definition.version,
  };
}

function updateRuleDefinitionVersion(
  filePath: string,
  oldVersion: string,
  newVersion: string,
): void {
  const content = fs.readFileSync(filePath, 'utf8');
  const source = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest);
  const variables = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations]);
  const findInitializer = (name: string) =>
    variables.find(
      (variable) =>
        ts.isIdentifier(variable.name) && variable.name.text === name,
    )?.initializer;

  const unwrapExpression = (initializer: ts.Expression | undefined) => {
    let expression = initializer;
    while (
      expression &&
      (ts.isAsExpression(expression) ||
        ts.isSatisfiesExpression(expression) ||
        ts.isParenthesizedExpression(expression))
    ) {
      expression = expression.expression;
    }

    return expression;
  };

  const definition = unwrapExpression(findInitializer('ruleDefinition'));
  const versionProperty =
    definition && ts.isObjectLiteralExpression(definition)
      ? definition.properties.find(
          (property) => property.name?.getText(source) === 'version',
        )
      : undefined;
  let literal = unwrapExpression(
    versionProperty && ts.isPropertyAssignment(versionProperty)
      ? versionProperty.initializer
      : undefined,
  );
  if (literal && ts.isIdentifier(literal)) {
    literal = unwrapExpression(findInitializer(literal.text));
  }

  if (
    !literal ||
    !ts.isStringLiteralLike(literal) ||
    literal.text !== oldVersion
  ) {
    throw new Error(
      `Cannot update version field in ${filePath}. Expected a string literal or a local constant initialized to "${oldVersion}".`,
    );
  }

  const updated =
    content.slice(0, literal.getStart(source) + 1) +
    newVersion +
    content.slice(literal.end - 1);
  fs.writeFileSync(filePath, updated, 'utf8');
}

function appendToChangelog(
  ruleDir: string,
  version: string,
  commits: string[],
  date: string,
): void {
  const changelogPath = path.join(ruleDir, 'CHANGELOG.md');
  const commitLines = commits.map((c) => `- ${c}`).join('\n');
  const newEntry = `## ${version} (${date})\n\n${commitLines}`;

  if (fs.existsSync(changelogPath)) {
    const existing = fs.readFileSync(changelogPath, 'utf8');
    const headerEnd = existing.indexOf('\n');

    if (headerEnd === -1) {
      fs.writeFileSync(changelogPath, `${existing}\n\n${newEntry}\n`, 'utf8');
    } else {
      const header = existing.slice(0, headerEnd);
      const rest = existing.slice(headerEnd);
      fs.writeFileSync(
        changelogPath,
        `${header}\n\n${newEntry}${rest}`,
        'utf8',
      );
    }
  } else {
    fs.writeFileSync(changelogPath, `# Changelog\n\n${newEntry}\n`, 'utf8');
  }
}

function main(): void {
  console.log(
    DRY_RUN
      ? '=== DRY RUN (no files will be changed) ==='
      : '=== Bumping rule versions ===',
  );

  const date = getReleaseDate();
  const releaseBases = getRuleReleaseBases();
  console.log(
    `Discovered ${String(releaseBases.size)} registered library rules with a release base`,
  );
  const results: RuleBump[] = [];

  for (const [key, ref] of releaseBases) {
    const rule = locateRule(key);
    const commits = getUnreleasedRuleCommits(rule, ref);
    const bumpLevel = highestBump(
      commits.flatMap((message) => getReleaseBump(message) ?? []),
    );
    if (!bumpLevel) continue;

    const newVersion = bumpVersion(rule.version, bumpLevel);
    console.log(
      `  ${rule.compositeKey}: ${rule.version} -> ${newVersion} (${bumpLevel})`,
    );

    if (!DRY_RUN) {
      updateRuleDefinitionVersion(rule.filePath, rule.version, newVersion);
      appendToChangelog(rule.ruleDir, newVersion, commits, date);
    }

    results.push({
      bumpLevel,
      commits,
      methodology: rule.methodology,
      newVersion,
      previousVersion: rule.version,
      scope: rule.scope,
      slug: rule.slug,
    });
  }

  const distDir = path.join(ROOT, 'dist');
  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }

  const outputPath = path.join(distDir, 'rule-bumps.json');

  if (results.length === 0) {
    console.log('\nNo rule bumps to apply.');

    if (!DRY_RUN) {
      fs.writeFileSync(outputPath, JSON.stringify([], null, 2), 'utf8');
      console.log(`Wrote empty rule-bumps.json to ${outputPath}`);
    }

    return;
  }

  if (!DRY_RUN) {
    fs.writeFileSync(outputPath, JSON.stringify(results, null, 2), 'utf8');
    console.log(`\nWrote ${String(results.length)} bump(s) to ${outputPath}`);
  } else {
    console.log(
      `\nWould write ${String(results.length)} bump(s) to ${outputPath}`,
    );
    console.log(JSON.stringify(results, null, 2));
  }
}

main();
