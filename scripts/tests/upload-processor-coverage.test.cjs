const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');

const script = join(__dirname, '../upload-processor-coverage.cjs');

function setup(t, failedFlag) {
  const cwd = mkdtempSync(join(tmpdir(), 'processor-coverage-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  writeFileSync(
    join(cwd, 'codecov'),
    `#!/usr/bin/env node
const args = process.argv.slice(2);
require('node:fs').appendFileSync('calls.jsonl', JSON.stringify(args) + '\\n');
process.exit(args.includes(process.env.FAILED_FLAG) ? 1 : 0);
`,
    { mode: 0o700 },
  );
  const run = (mode, input) =>
    spawnSync(process.execPath, [script, mode], {
      cwd,
      input,
      encoding: 'utf8',
      env: {
        ...process.env,
        CODECOV_TOKEN: 'synthetic-token',
        FAILED_FLAG: failedFlag ?? '',
      },
    });
  const add = (scope, slug, name, coverage) => {
    const dir = join(
      cwd,
      'libs/methodologies/bold/rule-processors',
      scope,
      slug,
    );
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'project.json'), JSON.stringify({ name }));
    if (coverage) {
      const reportDir = join(cwd, 'coverage', name);
      mkdirSync(reportDir, { recursive: true });
      if (coverage === 'present')
        writeFileSync(join(reportDir, 'lcov.info'), 'synthetic lcov');
    }
  };
  return {
    add,
    run,
    calls: () =>
      readFileSync(join(cwd, 'calls.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map(JSON.parse),
  };
}

test('produces an empty upload list when processors have no reports', (t) => {
  const { add, run } = setup(t);
  add('mass-id', 'first', 'processor-first');
  const plan = run('plan');
  assert.equal(plan.status, 0, plan.stderr);
  assert.deepEqual(JSON.parse(plan.stdout).uploads, []);
  const upload = run('upload', plan.stdout);
  assert.equal(upload.status, 0, upload.stderr);
  assert.match(upload.stdout, /0 uploaded, 1 skipped, 0 failed/);
});

test('maps each flag to the report named by its project and attempts every upload', (t) => {
  const { add, run, calls } = setup(t, 'mass-id--first');
  add('mass-id', 'first', 'processor-A', 'present');
  add('mass-id', 'second', 'processor-B', 'present');
  const plan = run('plan');
  assert.equal(plan.status, 0, plan.stderr);
  const upload = run('upload', plan.stdout);
  assert.equal(upload.status, 1);
  assert.deepEqual(
    calls().map((args) => [
      args[args.indexOf('-F') + 1],
      args[args.indexOf('-f') + 1],
    ]),
    [
      ['mass-id--first', './coverage/processor-A/lcov.info'],
      ['mass-id--second', './coverage/processor-B/lcov.info'],
    ],
  );
  assert.match(upload.stdout, /1 uploaded, 0 skipped, 1 failed/);
});

test('treats a coverage directory with a missing LCOV report as a failure', (t) => {
  const { add, run } = setup(t);
  add('mass-id', 'first', 'processor-A', 'directory');
  const plan = run('plan');
  assert.equal(plan.status, 0, plan.stderr);
  const upload = run('upload', plan.stdout);
  assert.equal(upload.status, 1, upload.stderr);
  assert.match(upload.stderr, /lcov.info is missing/);
});
