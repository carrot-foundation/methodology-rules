const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const sourceRoot = path.resolve(__dirname, '../..');
const publishScript = path.join(
  sourceRoot,
  'scripts/publish-application-release.sh',
);

function makeRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rule-release-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  git(root, 'init', '-b', 'release');
  git(root, 'config', 'user.name', 'Synthetic Tester');
  git(root, 'config', 'user.email', 'synthetic@example.invalid');
  return root;
}

function git(cwd, ...arguments_) {
  return execFileSync('git', arguments_, { cwd, encoding: 'utf8' }).trim();
}

function write(root, file, content) {
  const destination = path.join(root, file);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, content);
  return destination;
}

function commit(root, subject) {
  git(root, 'add', '.');
  git(root, 'commit', '-m', subject);
  return git(root, 'rev-parse', 'HEAD');
}

test('publishes the branch and both lightweight tags atomically and handles retries', (t) => {
  const cwd = makeRepo(t);
  const remote = path.join(cwd, '../', path.basename(cwd) + '-remote');
  t.after(() => fs.rmSync(remote, { force: true, recursive: true }));
  git(cwd, 'init', '--bare', remote);
  git(remote, 'config', 'core.hooksPath', path.join(remote, 'hooks'));
  write(cwd, 'source.txt', 'before release');
  const previous = commit(cwd, 'chore: initialize fixture');
  git(cwd, 'push', remote, 'HEAD:refs/heads/release');
  write(cwd, 'source.txt', 'versioned release');
  const head = commit(cwd, 'chore: bump versions [skip ci]');

  const bumps = [
    { methodology: 'bold-carbon', newVersion: '1.2.0' },
    { methodology: 'bold-recycling', newVersion: '2.1.0' },
  ];
  const tagRefs = bumps.map(
    ({ methodology, newVersion }) =>
      `refs/tags/methodology-application/${methodology}@${newVersion}`,
  );
  const bumpsFile = path.join(remote, 'bumps.json');
  fs.writeFileSync(bumpsFile, JSON.stringify(bumps));
  const publish = () =>
    spawnSync('bash', [publishScript, remote, 'release', bumpsFile], {
      cwd,
      encoding: 'utf8',
    });
  const hook = write(remote, 'hooks/pre-receive', '#!/bin/sh\nexit 1\n');
  fs.chmodSync(hook, 0o755);

  const rejected = publish();
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/release'), previous);
  assert.equal(git(remote, 'tag', '--list'), '');

  fs.unlinkSync(hook);
  const resumed = publish();
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/release'), head);
  for (const tagRef of tagRefs)
    assert.equal(git(remote, 'rev-parse', tagRef), head);
  const again = publish();
  assert.equal(again.status, 0, again.stderr);
  assert.equal(git(remote, 'tag', '--list').split('\n').length, 2);

  write(cwd, 'source.txt', 'next versioned release');
  const next = commit(cwd, 'chore: bump versions [skip ci]');
  git(cwd, 'push', remote, 'HEAD:refs/heads/release');
  const partialTag = 'refs/tags/methodology-application/bold-carbon@1.2.1';
  fs.writeFileSync(
    bumpsFile,
    JSON.stringify([{ methodology: 'bold-carbon', newVersion: '1.2.1' }]),
  );
  const partial = publish();
  assert.equal(partial.status, 0, partial.stderr);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/release'), next);
  assert.equal(git(remote, 'rev-parse', partialTag), next);

  const conflict = 'refs/tags/methodology-application/bold-carbon@3.0.0';
  git(remote, 'update-ref', conflict, previous);
  fs.writeFileSync(
    bumpsFile,
    JSON.stringify([{ methodology: 'bold-carbon', newVersion: '3.0.0' }]),
  );
  const divergent = publish();
  assert.equal(divergent.status, 1);
  assert.match(divergent.stderr, /Remote tag .* points to .* expected/);
  assert.equal(git(remote, 'rev-parse', conflict), previous);
});

test('bumps only changed registered rules across a merge and rolls up both applications once', (t) => {
  const cwd = makeRepo(t);
  const shared = 'no-conflicting-certificate-or-credit';
  const carbonOnly = 'prevented-emissions';
  const plainSquash = 'project-period-limit';
  const mergeResolution = 'regional-waste-classification';
  const unchanged = 'mass-id-sorting';
  const rules = 'libs/methodologies/bold/rule-processors/mass-id';
  const methodologyConfigs = new Map([
    [
      'bold-carbon',
      [
        'no-conflicting-gas-id-or-credit',
        carbonOnly,
        plainSquash,
        mergeResolution,
        unchanged,
      ],
    ],
    ['bold-recycling', ['no-conflicting-recycled-id-or-credit', unchanged]],
  ]);
  const versionPath = (name) =>
    `${rules}/${name}/src/${name}.rule-definition.ts`;
  const sourcePath = (name) => `${rules}/${name}/src/${name}.processor.ts`;
  const configRoot = (methodology) =>
    `libs/methodologies/${methodology}/rules/src`;

  for (const [methodology, registered] of methodologyConfigs) {
    const directory = configRoot(methodology);
    write(
      cwd,
      `${directory}/methodology-application.config.ts`,
      "export const config = { version: '1.0.0' };\n",
    );
    write(
      cwd,
      `${directory}/methodology-framework-rules.ts`,
      "export const rules = [{ slug: 'framework-rule' }];\n",
    );
    write(
      cwd,
      `${directory}/rules.config.ts`,
      `export const rulesConfig = { 'mass-id': ${JSON.stringify(registered)} };\n`,
    );
  }
  for (const slug of [
    shared,
    carbonOnly,
    plainSquash,
    mergeResolution,
    unchanged,
  ]) {
    write(
      cwd,
      versionPath(slug),
      `const VERSION = '1.0.0';\nexport const ruleDefinition = { name: 'Example', slug: '${slug}', description: 'Example rule', events: [], version: VERSION } as const;\n`,
    );
    write(cwd, sourcePath(slug), 'export const value = 1;\n');
  }
  commit(cwd, 'chore: bootstrap application versions');

  git(cwd, 'switch', '-c', 'synthetic-change');
  for (const slug of [shared, carbonOnly])
    write(cwd, sourcePath(slug), 'export const value = 2;\n');
  write(
    cwd,
    `${rules}/${unchanged}/src/${unchanged}.processor.spec.ts`,
    'export const fixture = true;\n',
  );
  commit(cwd, 'fix(rule): correct two processors');
  write(cwd, sourcePath(plainSquash), 'export const value = 2;\n');
  commit(cwd, 'Compare waste codes in duplicate MassID checks (#535)');
  git(cwd, 'switch', 'release');
  git(cwd, 'merge', '--no-ff', '--no-commit', 'synthetic-change');
  write(cwd, sourcePath(mergeResolution), 'export const value = 2;\n');
  write(cwd, sourcePath(shared), 'export const value = 3;\n');
  commit(cwd, 'fix(rule)!: resolve processor behavior in the merge');
  write(
    cwd,
    `${configRoot('bold-carbon')}/methodology-application.config.ts`,
    "export const config = {\n  version : '1.0.0',\n};\n",
  );
  commit(cwd, 'style(rule): format application config');

  fs.cpSync(
    path.join(sourceRoot, 'tools/versioning'),
    path.join(cwd, 'tools/versioning'),
    { recursive: true },
  );
  const metadataReader = 'scripts/shared/rule-definition.ts';
  write(
    cwd,
    metadataReader,
    fs.readFileSync(path.join(sourceRoot, metadataReader)),
  );
  fs.symlinkSync(
    path.join(sourceRoot, 'node_modules'),
    path.join(cwd, 'node_modules'),
    'dir',
  );
  write(cwd, '.gitignore', '/node_modules\n/dist\n/tools\n/scripts\n');

  const run = (script) =>
    execFileSync(
      process.execPath,
      ['--import', 'tsx', `tools/versioning/bump-${script}-versions.ts`],
      { cwd, encoding: 'utf8' },
    );
  const loadBumps = (kind) =>
    JSON.parse(
      fs.readFileSync(path.join(cwd, `dist/${kind}-bumps.json`), 'utf8'),
    );
  const loadVersion = (file) => fs.readFileSync(path.join(cwd, file), 'utf8');

  run('rule');
  run('application');
  assert.deepEqual(
    loadBumps('rule')
      .map(({ slug }) => slug)
      .sort(),
    [shared, carbonOnly, plainSquash, mergeResolution].sort(),
  );
  assert.deepEqual(
    loadBumps('application').map(({ methodology, ruleBumps }) => [
      methodology,
      ruleBumps.map(({ slug }) => slug).sort(),
    ]),
    [
      [
        'bold-carbon',
        [
          'no-conflicting-gas-id-or-credit',
          carbonOnly,
          plainSquash,
          mergeResolution,
        ].sort(),
      ],
      ['bold-recycling', ['no-conflicting-recycled-id-or-credit']],
    ],
  );
  assert.match(loadVersion(versionPath(shared)), /VERSION = '2\.0\.0'/);
  assert.match(loadVersion(versionPath(carbonOnly)), /VERSION = '1\.0\.1'/);
  assert.match(loadVersion(versionPath(plainSquash)), /VERSION = '1\.0\.1'/);
  assert.match(
    loadVersion(versionPath(mergeResolution)),
    /VERSION = '2\.0\.0'/,
  );
  assert.match(loadVersion(versionPath(unchanged)), /VERSION = '1\.0\.0'/);
  for (const methodology of methodologyConfigs.keys()) {
    assert.match(
      loadVersion(
        `${configRoot(methodology)}/methodology-application.config.ts`,
      ),
      /version\s*:\s*'2\.0\.0'/,
    );
  }

  commit(cwd, 'chore: bump versions [skip ci]');
  for (const methodology of methodologyConfigs.keys())
    git(cwd, 'tag', `methodology-application/${methodology}@2.0.0`);
  run('rule');
  run('application');
  assert.deepEqual(loadBumps('rule'), []);
  assert.equal(
    fs.existsSync(path.join(cwd, 'dist/application-bumps.json')),
    false,
  );
  assert.equal(git(cwd, 'status', '--porcelain'), '');
});
