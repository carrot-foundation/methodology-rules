import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const checker = fileURLToPath(
  new URL('./check-public-surface.mjs', import.meta.url),
);
const privateRepo = [
  'https://github.com',
  'carrot-foundation',
  'private-example',
].join('/');
const secret = ['ghp', 'A'.repeat(36)].join('_');

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'public-surface-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const write = (path, content) => writeFileSync(join(cwd, path), content);
  const policy = (baseline = []) =>
    write('policy.json', JSON.stringify({ baseline }));
  const tree = () => git('write-tree');
  const stage = (...paths) => git('add', '--force', '--', ...paths);
  const scan = (ref) => {
    const result = spawnSync(process.execPath, [checker, ref, 'policy.json'], {
      cwd,
      env,
      encoding: 'utf8',
    });
    if (result.error) throw result.error;
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  };
  git('init', '--quiet', '--template=');
  policy();
  return { cwd, git, policy, scan, stage, tree, write };
}

test('passes public and reserved links and scans the pinned tree only', (t) => {
  const repo = fixture(t);
  const placeholder = ['https:', '', '0@o0.ingest.sentry.io', '0'].join('/');
  repo.write(
    'example.md',
    `https://docs.carrot.eco/\nhttps://api.example.test/\n${placeholder}\n`,
  );
  repo.stage('example.md');
  const tree = repo.tree();
  repo.write('example.md', privateRepo);
  assert.equal(repo.scan(tree).status, 0);
});

test('checks ignored tracked blobs and redacts forbidden values and filenames', (t) => {
  const repo = fixture(t);
  repo.write('.gitignore', 'generated/\n');
  mkdirSync(join(repo.cwd, 'generated'));
  repo.write('generated/example.txt', `${privateRepo}\n${secret}\n`);
  repo.write(secret, 'content');
  repo.stage('.gitignore', 'generated/example.txt', secret);
  const result = repo.scan(repo.tree());
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /generated\/example\.txt.*organization-repository/,
  );
  assert.match(result.stderr, /generated\/example\.txt.*credential/);
  assert.match(result.stderr, /<redacted path>.*credential/);
  assert.ok(!result.stderr.includes(privateRepo));
  assert.ok(!result.stderr.includes(secret));
});

test('rejects private network and workspace links and credentials in URL userinfo', (t) => {
  const repo = fixture(t);
  const urls = [
    ['https:', '', '[fd00::1]', 'resource'].join('/'),
    ['http:', '', '192.168.0.1', 'resource'].join('/'),
    ['https:', '', 'api.example.internal', 'resource'].join('/'),
    ['https:', '', 'operator:example@example.test', 'resource'].join('/'),
    ['https:', '', 'docs.google.com', 'document', 'd', 'synthetic'].join('/'),
  ];
  for (const [index, url] of urls.entries())
    repo.write(`case-${index}.md`, url);
  repo.stage('.');
  const result = repo.scan(repo.tree());
  assert.equal(result.status, 1);
  for (const index of [0, 1, 2])
    assert.match(
      result.stderr,
      new RegExp(`case-${index}\\.md.*non-public-url`),
    );
  assert.match(result.stderr, /case-3\.md.*credential/);
  assert.match(result.stderr, /case-4\.md.*workspace-document/);
  for (const url of urls) assert.ok(!result.stderr.includes(url));
});

test('allows one existing occurrence and rejects additions, moves and stale entries', (t) => {
  const repo = fixture(t);
  const line = `Existing reference: ${privateRepo}`;
  repo.policy([
    {
      path: 'example.md',
      rule: 'organization-repository',
      fingerprint: createHash('sha256').update(line).digest('hex'),
      count: 1,
    },
  ]);
  repo.write('example.md', line);
  repo.stage('example.md');
  assert.equal(repo.scan(repo.tree()).status, 0);

  repo.write('example.md', `${line}\n${line}\n`);
  repo.stage('example.md');
  assert.equal(repo.scan(repo.tree()).status, 1);

  repo.write('example.md', 'Public text');
  repo.write('other.md', line);
  repo.stage('example.md', 'other.md');
  const result = repo.scan(repo.tree());
  assert.equal(result.status, 1);
  assert.match(result.stderr, /example\.md.*stale-baseline/);
  assert.match(result.stderr, /other\.md.*organization-repository/);
});

test('fails closed for missing or invalid policy without echoing input', (t) => {
  const repo = fixture(t);
  const tree = repo.tree();
  for (const invalidPolicy of [
    undefined,
    secret,
    '{"baseline": [] , "ignore": true}',
  ]) {
    rmSync(join(repo.cwd, 'policy.json'), { force: true });
    if (invalidPolicy !== undefined) repo.write('policy.json', invalidPolicy);
    assert.deepEqual(repo.scan(tree), {
      status: 2,
      stdout: '',
      stderr: 'public-surface: invalid-policy\n',
    });
  }
});

test('fails closed for unresolved refs, missing objects and unsupported blob data', (t) => {
  const repo = fixture(t);
  const failure = {
    status: 2,
    stdout: '',
    stderr: 'public-surface: scanner-error\n',
  };
  assert.deepEqual(repo.scan('missing-ref'), failure);

  repo.write('binary', Buffer.from([0xff, 0x00]));
  repo.stage('binary');
  assert.deepEqual(repo.scan(repo.tree()), failure);

  repo.write('binary', 'Unique object for deletion from this test repository');
  repo.stage('binary');
  const tree = repo.tree();
  const oid = repo.git('rev-parse', ':binary');
  rmSync(join(repo.cwd, '.git', 'objects', oid.slice(0, 2), oid.slice(2)));
  assert.deepEqual(repo.scan(tree), failure);
});
