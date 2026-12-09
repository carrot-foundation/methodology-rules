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
  const hook = write(
    remote,
    'hooks/update',
    `#!/bin/sh\n[ "$1" != '${tagRefs[1]}' ]\n`,
  );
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

test('accepts a published release when the remote branch advances after the push', (t) => {
  const cwd = makeRepo(t);
  const remote = path.join(cwd, 'remote.git');
  git(cwd, 'init', '--bare', remote);
  git(remote, 'config', 'core.hooksPath', path.join(remote, 'hooks'));
  write(cwd, '.gitignore', '/remote.git\n');
  write(cwd, 'source.txt', 'before release');
  commit(cwd, 'chore: initialize fixture');
  git(cwd, 'push', remote, 'HEAD:refs/heads/release');

  write(cwd, 'source.txt', 'versioned release');
  const release = commit(cwd, 'chore: bump versions [skip ci]');
  write(cwd, 'source.txt', 'new change after release');
  const successor = commit(cwd, 'fix(rule): correct the next release');
  git(cwd, 'push', remote, 'HEAD:refs/heads/successor');
  git(cwd, 'switch', '--detach', release);

  const hook = write(
    remote,
    'hooks/post-receive',
    `#!/bin/sh\ngit update-ref refs/heads/release ${successor} ${release}\n`,
  );
  fs.chmodSync(hook, 0o755);
  const tag = 'methodology-application/bold-carbon@1.2.0';
  const bumpsFile = write(
    remote,
    'bumps.json',
    JSON.stringify([{ methodology: 'bold-carbon', newVersion: '1.2.0' }]),
  );
  const publish = () =>
    spawnSync('bash', [publishScript, remote, 'release', bumpsFile], {
      cwd,
      encoding: 'utf8',
    });
  const published = publish();

  assert.equal(git(remote, 'rev-parse', 'refs/heads/release'), successor);
  assert.equal(git(remote, 'rev-parse', `refs/tags/${tag}`), release);
  assert.equal(published.status, 0, published.stderr);
  const retried = publish();
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/release'), successor);
});

function makeCompetingRelease(t) {
  const cwd = makeRepo(t);
  const remote = path.join(cwd, 'remote.git');
  const branchRef = 'refs/heads/release';
  const tagRef = 'refs/tags/methodology-application/bold-carbon@1.2.0';
  git(cwd, 'init', '--bare', remote);
  git(cwd, 'remote', 'add', 'origin', remote);
  write(cwd, '.gitignore', '/remote.git\n');
  commit(cwd, 'chore: initialize fixture');
  write(cwd, 'source.txt', 'release trigger');
  const event = commit(cwd, 'fix: trigger a release');
  git(cwd, 'push', 'origin', `HEAD:${branchRef}`);

  write(cwd, 'source.txt', 'versioned release');
  const release = commit(cwd, 'chore: bump versions [skip ci]');
  git(cwd, 'switch', '--detach', event);
  write(cwd, 'source.txt', 'competing versioned release');
  const successor = commit(cwd, 'chore: publish a newer release');
  git(cwd, 'push', 'origin', 'HEAD:refs/heads/successor');
  git(cwd, 'switch', '--detach', release);

  const bumpsFile = write(
    remote,
    'bumps.json',
    JSON.stringify([{ methodology: 'bold-carbon', newVersion: '1.2.0' }]),
  );
  const outputFile = write(remote, 'output', '');
  const publish = (env = {}) =>
    spawnSync('bash', [publishScript, 'origin', 'release', bumpsFile], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, ...env, GITHUB_OUTPUT: outputFile },
    });

  return {
    branchRef,
    cwd,
    event,
    outputFile,
    publish,
    remote,
    successor,
    tagRef,
  };
}

for (const withTag of [false, true]) {
  test(`skips a superseded release ${withTag ? 'with a conflicting tag' : 'without a remote tag'}`, (t) => {
    const {
      branchRef,
      cwd,
      event,
      outputFile,
      publish,
      remote,
      successor,
      tagRef,
    } = makeCompetingRelease(t);
    git(remote, 'update-ref', branchRef, successor, event);
    if (withTag) {
      git(remote, 'update-ref', tagRef, successor);
      git(cwd, 'fetch', 'origin', tagRef + ':' + tagRef);
    }

    const result = publish();

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^::notice::.*superseded/im);
    assert.equal(fs.readFileSync(outputFile, 'utf8'), 'superseded=true\n');
    assert.equal(git(remote, 'rev-parse', branchRef), successor);
    assert.equal(git(remote, 'tag', '--list'), withTag ? tagRef.slice(10) : '');
    if (withTag) assert.equal(git(remote, 'rev-parse', tagRef), successor);
  });
}

test('skips if a remote tag conflict reveals the branch advanced after preflight', (t) => {
  const {
    branchRef,
    cwd,
    event,
    outputFile,
    publish,
    remote,
    successor,
    tagRef,
  } = makeCompetingRelease(t);
  // Inject the competing publication just before the real remote tag lookup.
  const wrapper = write(
    remote,
    'bin/git',
    `#!/bin/sh
set -e
PATH=\${PATH#*:}
export PATH
if [ "$1" = ls-remote ]; then
  git --git-dir=remote.git update-ref '${branchRef}' '${successor}' '${event}'
  git --git-dir=remote.git update-ref '${tagRef}' '${successor}'
fi
exec git "$@"
`,
  );
  fs.chmodSync(wrapper, 0o755);

  const result = publish({
    PATH: `${path.dirname(wrapper)}:${process.env.PATH}`,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^::notice::.*superseded/im);
  assert.equal(fs.readFileSync(outputFile, 'utf8'), 'superseded=true\n');
  assert.equal(git(remote, 'rev-parse', branchRef), successor);
  assert.equal(git(remote, 'rev-parse', tagRef), successor);
  assert.equal(git(cwd, 'tag', '--list'), '');
});

test('rejects a conflicting remote tag while the branch still points to the release event', (t) => {
  const { branchRef, event, outputFile, publish, remote, successor, tagRef } =
    makeCompetingRelease(t);
  git(remote, 'update-ref', tagRef, successor);

  const result = publish();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Remote tag .* points to .* expected/);
  assert.equal(fs.readFileSync(outputFile, 'utf8'), '');
  assert.equal(git(remote, 'rev-parse', branchRef), event);
  assert.equal(git(remote, 'rev-parse', tagRef), successor);
});

test('rejects a remote branch that diverged before the release event', (t) => {
  const { branchRef, cwd, event, outputFile, publish, remote } =
    makeCompetingRelease(t);
  const diverged = git(
    cwd,
    'commit-tree',
    `${event}^{tree}`,
    '-p',
    `${event}^`,
    '-m',
    'fix: take a different path from the previous commit',
  );
  git(cwd, 'push', 'origin', `${diverged}:refs/heads/diverged`);
  git(remote, 'update-ref', branchRef, diverged, event);

  const result = publish();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Remote branch .* diverged from release event/);
  assert.equal(fs.readFileSync(outputFile, 'utf8'), '');
  assert.equal(git(remote, 'rev-parse', branchRef), diverged);
  assert.equal(git(remote, 'tag', '--list'), '');
});

test('skips a release if its branch and tag become stale during publication', (t) => {
  const {
    branchRef,
    cwd,
    event,
    outputFile,
    publish,
    remote,
    successor,
    tagRef,
  } = makeCompetingRelease(t);
  const receive = write(
    cwd,
    'advance-before-receive',
    `#!/bin/sh
set -e
git --git-dir="$1" update-ref '${branchRef}' '${successor}' '${event}'
git --git-dir="$1" update-ref '${tagRef}' '${successor}'
exec git receive-pack "$@"
`,
  );
  fs.chmodSync(receive, 0o755);
  git(cwd, 'config', 'remote.origin.receivepack', './advance-before-receive');

  const result = publish();

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^::notice::.*superseded/im);
  assert.equal(fs.readFileSync(outputFile, 'utf8'), 'superseded=true\n');
  assert.equal(git(remote, 'rev-parse', branchRef), successor);
  assert.equal(git(remote, 'rev-parse', tagRef), successor);
});

for (const rejectPush of [false, true]) {
  test(`handles ${rejectPush ? 'an unrelated rejection' : 'a stale ref'} after push negotiation`, (t) => {
    const {
      branchRef,
      cwd,
      event,
      outputFile,
      publish,
      remote,
      successor,
      tagRef,
    } = makeCompetingRelease(t);
    git(cwd, 'config', 'core.hooksPath', '.git/hooks');
    const advance = write(
      cwd,
      '.git/hooks/pre-push',
      `#!/bin/sh
set -e
git --git-dir="$2" update-ref '${branchRef}' '${successor}' '${event}'
`,
    );
    fs.chmodSync(advance, 0o755);
    if (rejectPush) {
      git(remote, 'config', 'core.hooksPath', path.join(remote, 'hooks'));
      const reject = write(remote, 'hooks/pre-receive', '#!/bin/sh\nexit 1\n');
      fs.chmodSync(reject, 0o755);
    }

    const result = publish();

    assert.equal(result.status, rejectPush ? 1 : 0, result.stderr);
    if (rejectPush) assert.match(result.stderr, /pre-receive hook declined/);
    else assert.match(result.stdout, /^::notice::.*superseded/im);
    assert.equal(
      fs.readFileSync(outputFile, 'utf8'),
      rejectPush ? '' : 'superseded=true\n',
    );
    assert.equal(git(remote, 'rev-parse', branchRef), successor);
    assert.equal(git(remote, 'tag', '--list'), '');
  });
}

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
      `const VERSION = '1.0.0' as const;\nexport const ruleDefinition = { name: 'Example', slug: '${slug}', description: 'Example rule', events: [], version: VERSION } as const;\n`,
    );
    write(cwd, sourcePath(slug), 'export const value = 1;\n');
  }
  write(cwd, '.gitignore', '/node_modules\n/dist\n/tools\n/scripts\n');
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
  const releaseEvent = commit(cwd, 'style(rule): format application config');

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
  const releaseTimestamp = '1700000000';
  const run = (script, timestamp = releaseTimestamp) =>
    execFileSync(
      process.execPath,
      ['--import', 'tsx', `tools/versioning/bump-${script}-versions.ts`],
      {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, SOURCE_DATE_EPOCH: timestamp },
      },
    );
  const loadBumps = (kind) =>
    JSON.parse(
      fs.readFileSync(path.join(cwd, `dist/${kind}-bumps.json`), 'utf8'),
    );
  const loadVersion = (file) => fs.readFileSync(path.join(cwd, file), 'utf8');

  assert.throws(() => run('rule', 'invalid'));
  assert.equal(git(cwd, 'status', '--porcelain'), '');

  run('rule');
  const beforeApplicationBump = git(cwd, 'status', '--porcelain');
  assert.throws(() => run('application', ''));
  assert.equal(git(cwd, 'status', '--porcelain'), beforeApplicationBump);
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

  assert.match(
    loadVersion(`${rules}/${shared}/CHANGELOG.md`),
    /## 2\.0\.0 \(2023-11-14\)/,
  );
  assert.match(
    loadVersion('libs/methodologies/bold-carbon/rules/CHANGELOG.md'),
    /## 2\.0\.0 \(2023-11-14\)/,
  );

  const commitRelease = () => {
    git(cwd, 'add', '.');
    execFileSync('git', ['commit', '-m', 'chore: bump versions [skip ci]'], {
      cwd,
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: `@${releaseTimestamp} +0000`,
        GIT_COMMITTER_DATE: `@${releaseTimestamp} +0000`,
      },
    });
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const release = commitRelease();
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

  git(cwd, 'switch', '--detach', releaseEvent);
  run('rule');
  run('application');
  assert.equal(commitRelease(), release);
});

test('uses a newer untagged version commit over an older reachable tag', (t) => {
  const cwd = makeRepo(t);
  const methodology = 'bold-carbon';
  const config = 'methodology-application.config.ts';
  const configPath = write(
    cwd,
    config,
    "export const app = { version: '1.0.0' };\n",
  );
  commit(cwd, 'chore: publish the first version');
  git(cwd, 'tag', `methodology-application/${methodology}@1.0.0`);

  write(cwd, config, "export const app = { version: '1.1.0' };\n");
  const latest = commit(cwd, 'chore: publish without a tag');
  write(cwd, config, "export const app = { version : '1.1.0' };\n");
  commit(cwd, 'style: format application config');

  const releaseBase = path.join(
    sourceRoot,
    'tools/versioning/shared/release-base.ts',
  );
  const readBase = () =>
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--eval',
        `const { getApplicationReleaseBase } = require(${JSON.stringify(releaseBase)}); console.log(getApplicationReleaseBase(...process.argv.slice(1)));`,
        cwd,
        methodology,
        configPath,
      ],
      { cwd: sourceRoot, encoding: 'utf8' },
    ).trim();
  assert.equal(readBase(), latest);
  git(cwd, 'tag', `methodology-application/${methodology}@1.1.0`, latest);
  assert.equal(readBase(), `methodology-application/${methodology}@1.1.0`);
});
