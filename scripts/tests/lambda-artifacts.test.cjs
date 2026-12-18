const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { readYamlFile } = require('nx/src/utils/fileutils');

const sourceRoot = path.resolve(__dirname, '../..');
const shellScript = (script) => path.join(sourceRoot, 'scripts', script);

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'lambda-artifact-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  fs.mkdirSync(path.join(cwd, 'bin'));
  const env = {
    ...process.env,
    PATH: path.join(cwd, 'bin') + path.delimiter + process.env.PATH,
  };
  return {
    cwd,
    env,
    mock(name, content) {
      const file = path.join(cwd, 'bin', name);
      fs.writeFileSync(file, content, { mode: 0o755 });
    },
    run(interpreter, script, ...args) {
      return spawnSync(interpreter, [shellScript(script), ...args], {
        cwd,
        env,
        encoding: 'utf8',
      });
    },
  };
}

test('packages valid JS and stops before zip when a dev module or a missing bundle is found', (t) => {
  const { cwd, mock, run } = fixture(t);
  const build = path.join(cwd, "build with 'spaces'");
  const output = path.join(cwd, 'out/release.zip');
  const main = path.join(build, 'main.js');
  const marker = path.join(cwd, 'installed');

  fs.mkdirSync(build);
  fs.writeFileSync(path.join(build, 'package.json'), '{}');
  mock('pnpm', '#!/bin/sh\nprintf "%s\\n" "$@" > installed\n');

  fs.writeFileSync(main, 'const onx = "nx"; module.exports = onx;');
  const valid = run('sh', 'package-lambda.sh', build, output);
  assert.equal(valid.status, 0, valid.stderr);
  const installArgs = fs.readFileSync(marker, 'utf8').trim().split('\n');
  assert.ok(installArgs.includes('--os=linux'));
  assert.ok(installArgs.includes('--cpu=arm64'));
  assert.ok(installArgs.includes('--libc=glibc'));
  assert.match(
    execFileSync('unzip', ['-l', output], { encoding: 'utf8' }),
    /main\.js/,
  );
  const validArchive = fs.readFileSync(output);

  fs.unlinkSync(marker);
  fs.writeFileSync(main, 'module.exports = require("nx/src/project-graph");');
  const leaked = run('sh', 'package-lambda.sh', build, output);
  assert.equal(leaked.status, 1);
  assert.match(leaked.stderr, /devDependencies leaked[\s\S]*nx/);
  assert.equal(fs.existsSync(marker), false);
  assert.deepEqual(fs.readFileSync(output), validArchive);

  const chunk = path.join(build, 'optional-chunk.js');
  fs.writeFileSync(main, 'module.exports = "valid";');
  fs.writeFileSync(chunk, 'module.exports = require("nx");');
  const leakedChunk = run('sh', 'package-lambda.sh', build, output);
  assert.equal(leakedChunk.status, 1);
  assert.match(leakedChunk.stderr, /devDependencies leaked[\s\S]*nx/);
  assert.deepEqual(fs.readFileSync(output), validArchive);
  fs.unlinkSync(chunk);

  fs.unlinkSync(main);
  const missing = run('sh', 'package-lambda.sh', build, output);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Unable to verify Lambda package.*main\.js/);
  assert.equal(fs.existsSync(marker), false);
  assert.deepEqual(fs.readFileSync(output), validArchive);

  fs.writeFileSync(main, 'module.exports = "valid";');
  fs.mkdirSync(path.join(build, 'node_modules/nx'), { recursive: true });
  const installed = run('sh', 'package-lambda.sh', build, output);
  assert.equal(installed.status, 1);
  assert.match(installed.stderr, /devDependencies leaked[\s\S]*nx/);
});

test('deploy matrix reports failures and lets the other environment finish', () => {
  const workflow = readYamlFile(
    path.join(sourceRoot, '.github/workflows/deploy.yaml'),
  );
  const upload = workflow.jobs['upload-lambda'];
  assert.deepEqual(upload.strategy.matrix.environment.toSorted(), [
    'development',
    'production',
  ]);
  assert.equal(upload['continue-on-error'] ?? false, false);
  assert.equal(upload.strategy['fail-fast'], false);
});

test('publishes metadata only after all selected uploads succeed in an environment', (t) => {
  const { cwd, env, mock, run } = fixture(t);
  const runGit = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' });
  runGit('init');
  runGit('config', 'user.name', 'Synthetic Tester');
  runGit('config', 'user.email', 'synthetic@example.invalid');
  runGit('config', 'remote.origin.url', 'https://example.invalid/rules.git');
  runGit('commit', '--allow-empty', '-m', 'chore: initialize fixture');

  const projects = Array.from(
    { length: 10 },
    (_, index) => `synthetic-rule-${index}`,
  );
  const fixtureZip = path.join(cwd, 'source.zip');
  const manifest = (environment) =>
    path.join(cwd, `published-${environment}.json`);
  fs.writeFileSync(fixtureZip, 'synthetic data');
  env['ARTIFACT_UPLOAD_SCRIPT'] = shellScript('upload-lambda.sh');
  env['ARTIFACT_FIXTURE_ZIP'] = fixtureZip;
  env['ARTIFACT_MOCK_PROJECTS'] = JSON.stringify(projects);

  mock(
    'aws',
    `#!/bin/bash
set -eu
[ "$1" = s3 ] && [ "$2" = cp ] || exit 2
destination=\${4#s3://elrond-}
environment=\${destination%%-methodology-rules-*}
if [[ "$4" == *metadata-lambda-artifacts* ]]; then
  cp "$3" "published-$environment.json"
elif [[ "\${ARTIFACT_TEST_MODE:-}" == failed && "$environment" == production && "$4" == */synthetic-rule-0/* ]]; then
  echo "Synthetic artifact upload failed" >&2
  exit 1
else
  sleep 0.1
fi
`,
  );
  mock(
    'pnpm',
    `#!/usr/bin/env node
const { spawn } = require('node:child_process');
const [nx, action, selector, ...args] = process.argv.slice(2);
const projects = JSON.parse(process.env.ARTIFACT_MOCK_PROJECTS);
if (nx === 'nx' && action === 'show' && selector === 'projects') {
  console.log(JSON.stringify(projects));
} else if (nx === 'nx' && action === 'run-many' && selector === '--target=upload-lambda') {
  const selected = args.find((arg) => arg.startsWith('--projects=')).split('=')[1].split(',');
  const environment = args.find((arg) => arg.startsWith('--environment=')).split('=')[1];
  if (selected.join(',') !== projects.join(',')) process.exit(2);
  const mode = process.env.ARTIFACT_TEST_MODE;
  const inputs = mode === 'missing' ? selected.slice(1) : selected;
  if (mode === 'duplicate') inputs.push(selected[0]);
  const upload = (project) => new Promise((resolve) => {
    const child = spawn('bash', [
      process.env.ARTIFACT_UPLOAD_SCRIPT,
      'apps/methodologies/bold-carbon/rule-processors/mass-id/' + project,
      process.env.ARTIFACT_FIXTURE_ZIP,
      environment,
      project === 'synthetic-rule-0' ? 'short-resource-name' : project,
      project,
    ], { stdio: 'inherit' });
    child.on('exit', resolve);
  });
  async function uploadSelected() {
    if (mode !== 'failed') return Promise.all(inputs.map(upload));

    // Let the first task fail before any independent upload starts.
    const [first, ...remaining] = inputs;
    const status = await upload(first);
    const bail = args.some((arg) => /^--(?:nxBail|nx-bail)(?:=true)?$/.test(arg));
    if (status !== 0 && bail) return [status];
    return [status, ...await Promise.all(remaining.map(upload))];
  }
  uploadSelected().then((statuses) => {
    if (statuses.some((status) => status !== 0)) process.exitCode = 1;
  });
} else {
  process.exitCode = 2;
}
`,
  );

  const upload = (environment) =>
    run('bash', 'upload-lambdas-and-metadata.sh', environment);

  env['ARTIFACT_TEST_MODE'] = 'failed';
  const failed = upload('production');
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /Synthetic artifact upload failed/);
  assert.match(failed.stdout, /\/synthetic-rule-9\/source-/);
  assert.equal(fs.existsSync(manifest('production')), false);

  const ruleNames = (published) =>
    JSON.parse(published).rulesMetadata.map((entry) => entry['rule-name']);
  const expected = ['short-resource-name', ...projects.slice(1)];
  const independent = upload('development');
  assert.equal(independent.status, 0, independent.stderr);
  const development = fs.readFileSync(manifest('development'), 'utf8');
  assert.deepEqual(ruleNames(development), expected);

  delete env['ARTIFACT_TEST_MODE'];
  for (const environment of ['production', 'development']) {
    const clean = upload(environment);
    assert.equal(clean.status, 0, clean.stderr);
    assert.deepEqual(
      ruleNames(fs.readFileSync(manifest(environment), 'utf8')),
      expected,
    );
  }
  assert.equal(fs.readFileSync(manifest('development'), 'utf8'), development);

  fs.unlinkSync(manifest('production'));
  for (const mode of ['missing', 'duplicate']) {
    env['ARTIFACT_TEST_MODE'] = mode;
    const rejected = upload('production');
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.equal(fs.existsSync(manifest('production')), false);
  }
});
