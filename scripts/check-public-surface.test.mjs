import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
  const gitInput = (input, ...args) =>
    execFileSync('git', args, { cwd, env, input, encoding: 'utf8' }).trim();
  const git = (...args) => gitInput(undefined, ...args);
  const write = (path, content) => writeFileSync(join(cwd, path), content);
  const policy = (baseline = []) =>
    write('policy.json', JSON.stringify({ baseline }));
  const tree = () => git('write-tree');
  const stage = (...paths) => git('add', '--force', '--', ...paths);
  const scan = (ref, policyPath = 'policy.json', overrides = {}) => {
    const args =
      policyPath === null ? [checker, ref] : [checker, ref, policyPath];
    const result = spawnSync(process.execPath, args, {
      cwd,
      env: { ...env, ...overrides },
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
  return { cwd, git, gitInput, policy, scan, stage, tree, write };
}

test('passes public and reserved links and scans the pinned tree only', (t) => {
  const repo = fixture(t);
  const placeholder = ['https:', '', '0@o0.ingest.sentry.io', '0'].join('/');
  repo.write(
    'example.md',
    `https://docs.carrot.eco/,https://api.example.test/\n${placeholder}\nhttp://localhost/\nhttp://127.0.0.1/\nhttp://[::1]/\nSee carrot-foundation/methodology-rules.\n`,
  );
  repo.stage('example.md');
  const tree = repo.tree();
  repo.write('example.md', privateRepo);
  assert.equal(repo.scan(tree).status, 0);
});

test('scans a tree without Git on the caller search path', (t) => {
  const repo = fixture(t);
  const result = repo.scan(repo.tree(), 'policy.json', {
    PATH: join(repo.cwd, 'missing'),
  });
  assert.equal(result.status, 0, result.stderr);
});

test('accepts the checked-in Lambda exception reporting spec', (t) => {
  const repo = fixture(t);
  const spec = 'base-processor.errors.lambda.spec.ts';
  const source = new URL(
    `../libs/shared/methodologies/bold/processors/src/${spec}`,
    import.meta.url,
  );
  repo.write(spec, readFileSync(source));
  repo.stage(spec);

  const result = repo.scan(repo.tree());
  assert.equal(result.status, 0, result.stderr);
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
    ['https:', '', 'drive.google.com', 'open?id=synthetic'].join('/'),
    ['https:', '', 'drive.google.com', 'uc?id=synthetic'].join('/'),
    ['https:', '', 'notion.so', '12345678-1234-1234-1234-123456789012'].join(
      '/',
    ),
    ['https:', '', 'api.example.internal,'].join('/'),
    ['https:', '', 'api.example.internal...'].join('/'),
    ['https:', '', 'api.example.internal;'].join('/'),
    ['https:', '', 'operator:example,extra@example.test', 'resource'].join('/'),
    ['https:', '', 'operator:example;extra@example.test', 'resource'].join('/'),
    ['https:', '', 'operator:example(extra)@example.test', 'resource'].join(
      '/',
    ),
    ['https:', '', "operator:example'extra@example.test", 'resource'].join('/'),
    [
      'https://example.test/public',
      ['https:', '', 'operator:example@example.test', 'resource'].join('/'),
    ].join(','),
    ...[',', ';'].map((separator) =>
      [
        ['https:', '', 'api.example.internal'].join('/'),
        'https://example.test/public',
      ].join(separator),
    ),
  ];
  for (const [index, url] of urls.entries())
    repo.write(`case-${index}.md`, url);
  repo.stage('.');
  const result = repo.scan(repo.tree());
  assert.equal(result.status, 1);
  for (const index of [0, 1, 2, 8, 9, 10, 16, 17])
    assert.match(
      result.stderr,
      new RegExp(`case-${index}\\.md.*non-public-url`),
    );
  for (const index of [3, 11, 12, 13, 14, 15])
    assert.match(result.stderr, new RegExp(`case-${index}\\.md.*credential`));
  for (const index of [4, 5, 6, 7])
    assert.match(
      result.stderr,
      new RegExp(`case-${index}\\.md.*workspace-document`),
    );
  for (const url of urls) assert.ok(!result.stderr.includes(url));
});

test('allows DNS names that begin with private address prefixes', (t) => {
  const repo = fixture(t);
  repo.write(
    'dns.md',
    [
      'http://10.1.example.test/',
      'http://169.254.1.example.test/',
      'http://172.16.0.example.test/',
      'http://192.168.1.example.test/',
    ].join('\n'),
  );
  repo.stage('dns.md');

  const result = repo.scan(repo.tree());
  assert.equal(result.status, 0, result.stderr);
});

test('applies the IPv4 policy to mapped IPv6 URLs', (t) => {
  const repo = fixture(t);
  const blocked = [
    '::ffff:10.0.0.1',
    '::ffff:a9fe:1',
    '::ffff:172.16.0.1',
    '::ffff:c0a8:101',
  ];
  const allowed = ['::ffff:127.0.0.1', '::ffff:c000:201'];
  for (const [index, address] of [...blocked, ...allowed].entries())
    repo.write(`mapped-${index}.md`, `http://[${address}]/`);
  repo.stage('.');

  const result = repo.scan(repo.tree());
  assert.equal(result.status, 1);
  assert.deepEqual(
    result.stderr.trimEnd().split('\n'),
    blocked.map((_, index) => `"mapped-${index}.md" non-public-url`),
  );
});

test('rejects a literal Nx Cloud access token and redacts its value', (t) => {
  const repo = fixture(t);
  const token = 'synthetic-token-without-access';
  const config = JSON.stringify({ nxCloudAccessToken: token }, null, 2);
  repo.write('nx.json', config.replace(': ', ':\n    '));
  repo.stage('nx.json');
  const result = repo.scan(repo.tree());
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '"nx.json" credential\n');
  assert.ok(!result.stdout.includes(token));
});

test('scans paths of empty trees', (t) => {
  const repo = fixture(t);
  const empty = repo.gitInput('', 'mktree');
  const tree = repo.gitInput(`040000 tree ${empty}\t${secret}\n`, 'mktree');
  assert.deepEqual(repo.scan(tree), {
    status: 1,
    stdout: '',
    stderr: '"<redacted path>" credential\n',
  });
});

test('loads the default baseline from the selected tree', (t) => {
  const repo = fixture(t);
  const policyPath = 'scripts/public-surface-baseline.json';
  mkdirSync(join(repo.cwd, 'scripts'));
  repo.write(policyPath, '{"baseline": []}');
  repo.stage(policyPath);
  const tree = repo.tree();
  repo.write(policyPath, 'invalid policy');
  assert.equal(repo.scan(tree, null).status, 0);
  repo.stage(policyPath);
  assert.equal(
    repo.scan(repo.tree(), null).stderr,
    'public-surface: invalid-policy\n',
  );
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
