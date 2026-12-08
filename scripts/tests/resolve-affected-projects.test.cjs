const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const {
  copyFileSync,
  existsSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { delimiter, join } = require('node:path');
const { test } = require('node:test');

const root = join(__dirname, '../..');
function runPlan(
  t,
  response,
  { dirty = false, untracked = false, baseRef, githubOutput = false } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'affected-projects-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));

  const outputFile = join(dir, 'github-output');
  const workspace = join(dir, 'workspace');
  mkdirSync(join(workspace, 'scripts'), { recursive: true });
  const script = 'scripts/resolve-affected-projects.cjs';
  copyFileSync(join(root, script), join(workspace, script));
  writeFileSync(join(workspace, 'nx.json'), '{}');
  const git = (...args) =>
    execFileSync('git', args, { cwd: workspace, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('add', '.');
  const base = git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    'commit-tree',
    git('write-tree'),
    '-m',
    'Fixture',
  );
  git('update-ref', 'HEAD', base);
  if (untracked) {
    git('config', 'status.showUntrackedFiles', 'no');
    writeFileSync(join(workspace, 'project.json'), '{"name":"uncommitted"}');
  }
  if (dirty) writeFileSync(join(workspace, 'nx.json'), '{ "changed": true }');

  const project = (root, targets) => ({
    data: {
      root,
      targets: Object.fromEntries(targets.map((target) => [target, {}])),
    },
  });
  const graph = JSON.stringify({
    nodes: {
      processor: project('libs/processor', ['lint', 'ts', 'test']),
      lambda: project('apps/lambda', [
        'test-e2e',
        'build-lambda',
        'upload-lambda',
      ]),
    },
  });
  writeFileSync(
    join(dir, 'pnpm'),
    `#!/usr/bin/env node
const [nx, show, projects, ...options] = process.argv.slice(2);
const { output, status = 0, skipGraphWrite } = JSON.parse(process.env.QUERY_RESPONSE);
if (nx !== 'nx' || show !== 'show' || projects !== 'projects' ||
    options.join(' ') !== '--affected --json --base=' + process.env.TEST_BASE + ' --head=' + process.env.TEST_BASE) {
  process.exit(99);
}
if (status) console.error('synthetic Nx diagnostic');
if (!skipGraphWrite && process.env.NX_CACHE_PROJECT_GRAPH !== 'false') {
  const { writeFileSync } = require('node:fs');
  const { join } = require('node:path');
  writeFileSync(join(process.env.NX_WORKSPACE_DATA_DIRECTORY, 'project-graph.json'), JSON.stringify({
    ...JSON.parse(process.env.TEST_GRAPH), computedAt: Date.now(),
  }));
}
process.stdout.write(Array.isArray(output) ? Buffer.from(output) : output);
process.exitCode = status;
`,
    { mode: 0o700 },
  );

  const result = spawnSync(
    process.execPath,
    [
      script,
      '--base',
      baseRef ?? base,
      '--head',
      base,
      ...(githubOutput ? ['--github-output'] : []),
    ],
    {
      cwd: workspace,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env.PATH}`,
        GITHUB_OUTPUT: githubOutput ? outputFile : '',
        NODE_PATH: join(root, 'node_modules'),
        NX_WORKSPACE_DATA_DIRECTORY: dir,
        NX_CACHE_PROJECT_GRAPH: 'false',
        TEST_GRAPH: graph,
        QUERY_RESPONSE: JSON.stringify(response),
        TEST_BASE: base,
      },
    },
  );
  return { ...result, base, outputFile };
}

test('reports independent project lists for all validation and deployment targets', (t) => {
  const result = runPlan(t, { output: '["processor", "lambda"]' });
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.base, result.base);
  assert.equal(plan.head, result.base);
  assert.deepEqual(plan.ci, {
    lint: ['processor'],
    ts: ['processor'],
    test: ['processor'],
    'test-e2e': ['lambda'],
    'build-lambda': ['lambda'],
    'upload-lambda': ['lambda'],
  });
});

test('writes the GitHub output keys consumed by the reusable workflow', (t) => {
  const result = runPlan(
    t,
    { output: '["processor"]' },
    { githubOutput: true },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(result.outputFile, 'utf8'),
    [
      `base=${result.base}`,
      `head=${result.base}`,
      'lint=true',
      'ts=true',
      'test=true',
      'test-e2e=false',
      'build-lambda=false',
      'upload-lambda=false',
      '',
    ].join('\n'),
  );
});

test('writes a valid empty plan for a successful empty query', (t) => {
  const result = runPlan(t, { output: '[]' });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(
    Object.values(JSON.parse(result.stdout).ci).every(
      (projects) => !projects.length,
    ),
  );
});

test('preserves Nx diagnostics and emits no plan when Nx fails', (t) => {
  const result = runPlan(
    t,
    { output: '["processor"]', status: 7 },
    { githubOutput: true },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(existsSync(result.outputFile), false);
  assert.match(result.stderr, /synthetic Nx diagnostic/);
  assert.match(result.stderr, /Nx affected query failed/);
});

test('emits no plan when Nx returns malformed or unknown projects', (t) => {
  for (const output of [
    '',
    '{}',
    '[""]',
    '[17]',
    '[]\n[]',
    '[]\0',
    '[ "unknown" ]',
    [0x5b, 0x22, 0xff, 0x22, 0x5d],
  ]) {
    const result = runPlan(t, { output });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /invalid .*project list/i);
  }
});

test('rejects an affected query without a freshly computed project graph', (t) => {
  const result = runPlan(t, { output: '["processor"]', skipGraphWrite: true });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /fresh Nx project graph/);
});

test('rejects a dirty checkout when an explicit head is supplied', (t) => {
  const result = runPlan(t, { output: '[]' }, { dirty: true });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Use a clean checkout with --head/);
});

test('includes untracked files in the exact-head cleanliness check regardless of Git config', (t) => {
  const result = runPlan(t, { output: '[]' }, { untracked: true });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Use a clean checkout with --head/);
});

test('resolves a named ref to a commit and passes its SHA to Nx', (t) => {
  const result = runPlan(t, { output: '[]' }, { baseRef: 'HEAD' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).base, result.base);
});

test('rejects line separators in a commit ref before planning', (t) => {
  const result = runPlan(t, { output: '[]' }, { baseRef: 'HEAD\nHEAD' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Git ref cannot contain a line separator/);
});
