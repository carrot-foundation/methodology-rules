const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { delimiter, join } = require('node:path');
const { test } = require('node:test');

const script = join(__dirname, '../resolve-affected-projects.cjs');

function runQueries(t, backend, upload, executable) {
  const dir = mkdtempSync(join(tmpdir(), 'affected-projects-'));
  const pnpm = join(dir, 'pnpm-fixture');
  t.after(() => rmSync(dir, { force: true, recursive: true }));

  writeFileSync(join(dir, 'pnpm'), '#!/bin/sh\nexit 98\n', { mode: 0o700 });
  writeFileSync(
    pnpm,
    `#!/usr/bin/env node
const [nx, show, projects, target, ...options] = process.argv.slice(2);
const args = JSON.stringify(options);
const responses = JSON.parse(process.env.QUERY_RESPONSES);
if (nx !== 'nx' || show !== 'show' || projects !== 'projects' || target !== '-t' || !(args in responses)) {
  process.exit(99);
}
const { output, status = 0, overflowStderr = false } = responses[args];
if (overflowStderr) {
  const { spawn } = require('node:child_process');
  // Keep the stderr pipe open and overflow it after the fake pnpm process exits.
  const writer = spawn(
    process.execPath,
    ['-e', 'setTimeout(() => process.stderr.write("x".repeat(2 ** 21)), 150)'],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
  writer.unref();
}
process.stdout.write(output);
process.exitCode = status;
`,
    { mode: 0o700 },
  );

  return spawnSync(process.execPath, [script, executable ?? pnpm], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      QUERY_RESPONSES: JSON.stringify({
        '["lint","ts","--affected","--json"]': backend,
        '["upload-lambda","--affected","--json"]': upload,
      }),
    },
  });
}

test('reports false for valid empty project lists', (t) => {
  const result = runQueries(t, { output: '[]\n' }, { output: '[ \n ]\n' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'backend=false\nupload-lambda=false\n');
});

test('requires an absolute pnpm executable path', (t) => {
  const empty = { output: '[]' };
  const result = runQueries(t, empty, empty, 'pnpm');

  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(
    result.stderr,
    'An absolute pnpm executable path is required.\n',
  );
});

test('reports the two valid project lists independently', (t) => {
  const backend = { output: '["@example/first","second"]\n' };
  const upload = { output: '["@example/upload"]\n' };
  const empty = { output: '[]' };
  const backendOnly = runQueries(t, backend, empty);
  const uploadOnly = runQueries(t, empty, upload);

  assert.equal(backendOnly.status, 0, backendOnly.stderr);
  assert.equal(backendOnly.stdout, 'backend=true\nupload-lambda=false\n');
  assert.equal(uploadOnly.status, 0, uploadOnly.stderr);
  assert.equal(uploadOnly.stdout, 'backend=false\nupload-lambda=true\n');
});

test('reports no outputs when either Nx query exits unsuccessfully', (t) => {
  const failedQuery = { output: '["synthetic-project"]', status: 7 };
  const successfulQuery = { output: '["synthetic-control"]' };

  const backendFailed = runQueries(t, failedQuery, successfulQuery);
  assert.equal(backendFailed.status, 1);
  assert.equal(backendFailed.stdout, '');
  assert.equal(backendFailed.stderr, 'Nx affected query failed for backend.\n');

  const uploadFailed = runQueries(t, successfulQuery, failedQuery);
  assert.equal(uploadFailed.status, 1);
  assert.equal(uploadFailed.stdout, '');
  assert.equal(
    uploadFailed.stderr,
    'Nx affected query failed for upload-lambda.\n',
  );
});

test('reports no outputs when capturing Nx output fails after valid stdout', (t) => {
  const result = runQueries(
    t,
    { output: '[]' },
    { output: '[]', overflowStderr: true },
  );

  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Nx affected query failed for upload-lambda.\n');
});

test('reports no outputs when a query returns invalid project lists', (t) => {
  for (const output of [
    '',
    'synthetic diagnostic',
    '{}',
    '[""]',
    '["  "]',
    '[17]',
    '[]\n[]',
  ]) {
    const result = runQueries(t, { output: '[]' }, { output });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(
      result.stderr,
      'Nx affected query returned an invalid project list for upload-lambda.\n',
    );
  }
});
