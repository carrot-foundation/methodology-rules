const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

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
  mock('pnpm', '#!/bin/sh\ntouch installed\n');

  fs.writeFileSync(main, 'const onx = "nx"; module.exports = onx;');
  const valid = run('sh', 'package-lambda.sh', build, output);
  assert.equal(valid.status, 0, valid.stderr);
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

test('consolidates exactly the selected projects after concurrent uploads', (t) => {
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
  const uploaded = path.join(cwd, 'published.json');
  fs.writeFileSync(fixtureZip, 'synthetic data');
  env['ARTIFACT_UPLOAD_SCRIPT'] = shellScript('upload-lambda.sh');
  env['ARTIFACT_FIXTURE_ZIP'] = fixtureZip;
  env['ARTIFACT_MOCK_PROJECTS'] = JSON.stringify(projects);
  env['ARTIFACT_TEST_PUBLISHED'] = uploaded;

  mock(
    'aws',
    `#!/bin/bash
set -eu
[ "$1" = s3 ] && [ "$2" = cp ] || exit 2
if [[ "$4" == *metadata-lambda-artifacts* ]]; then
  cp "$3" "$ARTIFACT_TEST_PUBLISHED"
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
  if (selected.join(',') !== projects.join(',')) process.exit(2);
  const mode = process.env.ARTIFACT_TEST_MODE;
  const inputs = mode === 'missing' || mode === 'failed' ? selected.slice(1) : selected;
  if (mode === 'duplicate') inputs.push(selected[0]);
  Promise.all(inputs.map((project) => new Promise((resolve) => {
    const child = spawn('bash', [
      process.env.ARTIFACT_UPLOAD_SCRIPT,
      'apps/methodologies/bold-carbon/rule-processors/mass-id/' + project,
      process.env.ARTIFACT_FIXTURE_ZIP,
      'synthetic',
      project === 'synthetic-rule-0' ? 'short-resource-name' : project,
      project,
    ], { stdio: 'inherit' });
    child.on('exit', resolve);
  }))).then((statuses) => {
    if (mode === 'failed' || statuses.some((status) => status !== 0)) process.exitCode = 1;
  });
} else {
  process.exitCode = 2;
}
`,
  );

  const upload = () =>
    run('bash', 'upload-lambdas-and-metadata.sh', 'synthetic');
  const clean = upload();
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(
    clean.stdout,
    /Uploaded rules-metadata\.json to s3:\/\/elrond-synthetic-methodology-rules-metadata-lambda-artifacts\//,
  );
  const published = fs.readFileSync(uploaded, 'utf8');
  assert.deepEqual(
    JSON.parse(published).rulesMetadata.map((entry) => entry['rule-name']),
    ['short-resource-name', ...projects.slice(1)],
  );

  const repeated = upload();
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.equal(fs.readFileSync(uploaded, 'utf8'), published);

  for (const mode of ['failed', 'missing', 'duplicate']) {
    fs.unlinkSync(uploaded);
    env['ARTIFACT_TEST_MODE'] = mode;
    const rejected = upload();
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.equal(fs.existsSync(uploaded), false);
    fs.writeFileSync(uploaded, published);
  }
});
