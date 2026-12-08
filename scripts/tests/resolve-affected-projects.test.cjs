const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { delimiter, join } = require('node:path');
const { test } = require('node:test');

const root = join(__dirname, '../..');
const base = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).trim();

function runPlan(t, response, args = []) {
  const dir = mkdtempSync(join(tmpdir(), 'affected-projects-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));

  const project = (root, targets) => ({
    data: {
      root,
      targets: Object.fromEntries(targets.map((target) => [target, {}])),
    },
  });
  writeFileSync(
    join(dir, 'project-graph.json'),
    JSON.stringify({
      nodes: {
        processor: project('libs/processor', ['lint', 'ts', 'test']),
        lambda: project('apps/lambda', [
          'test-e2e',
          'build-lambda',
          'upload-lambda',
        ]),
      },
    }),
  );
  writeFileSync(
    join(dir, 'pnpm'),
    `#!/usr/bin/env node
const [nx, show, projects, ...options] = process.argv.slice(2);
const { output, status = 0 } = JSON.parse(process.env.QUERY_RESPONSE);
if (nx !== 'nx' || show !== 'show' || projects !== 'projects' ||
    options.join(' ') !== '--affected --json --base=' + process.env.TEST_BASE + ' --head=' + process.env.TEST_BASE) {
  process.exit(99);
}
if (status) console.error('synthetic Nx diagnostic');
process.stdout.write(Array.isArray(output) ? Buffer.from(output) : output);
process.exitCode = status;
`,
    { mode: 0o700 },
  );

  return spawnSync(
    process.execPath,
    [
      'scripts/resolve-affected-projects.cjs',
      '--base',
      base,
      '--head',
      base,
      ...args,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env.PATH}`,
        NX_WORKSPACE_DATA_DIRECTORY: dir,
        QUERY_RESPONSE: JSON.stringify(response),
        TEST_BASE: base,
      },
    },
  );
}

test('reports independent project lists for all validation and deployment targets', (t) => {
  const result = runPlan(t, { output: '["processor", "lambda"]' });
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.base, base);
  assert.equal(plan.head, base);
  assert.deepEqual(plan.ci, {
    lint: ['processor'],
    ts: ['processor'],
    test: ['processor'],
    'test-e2e': ['lambda'],
    'build-lambda': ['lambda'],
    'upload-lambda': ['lambda'],
  });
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
  const result = runPlan(t, { output: '["processor"]', status: 7 });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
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
