import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const credential =
  /\b(?:gh[pousr]_[a-z\d]{36}|github_pat_[a-z\d_]{82}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-\d+-[a-z\d-]+)\b|https:\/\/hooks\.slack\.com\/services\/[a-z\d]+\/[a-z\d]+\/[a-z\d]+|-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/gi;
const repository = /(?<![\w.-])carrot-foundation\/([a-z\d_.-]+)/gi;
const webUrl = /https?:\/\/[^\s<>"'`(){}]+/gi;
const publicRepositories = new Set(['methodology-rules']);
const publicHosts = new Set([
  'carrot.eco',
  'docs.carrot.eco',
  'whitepaper.carrot.eco',
  'www.carrot.eco',
]);
const baselineRules = new Set([
  'organization-repository',
  'non-public-url',
  'workspace-document',
]);
const unsafePath = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const objectId = /^(?:[a-f\d]{40}|[a-f\d]{64})$/;
const defaultPolicy = new URL(
  './public-surface-baseline.json',
  import.meta.url,
);

function rulesFor(line) {
  const rules = [];
  for (const _ of line.matchAll(credential)) rules.push('credential');
  for (const [, slug] of line.matchAll(repository)) {
    if (!publicRepositories.has(slug.toLowerCase().replace(/\.git$/, ''))) {
      rules.push('organization-repository');
    }
  }

  for (const [value] of line.matchAll(webUrl)) {
    const url = URL.parse(value);
    if (!url) continue;
    const host = url.hostname.replace(/\.$/, '');
    const isTestDsn =
      url.protocol === 'https:' &&
      host === 'o0.ingest.sentry.io' &&
      url.username === '0' &&
      url.pathname === '/0' &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash;
    if ((url.username || url.password) && !isTestDsn) rules.push('credential');
    if (
      /\.(?:corp|internal|local)$/.test(host) ||
      /^(?:10\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)\d/.test(
        host,
      ) ||
      /^\[(?:f[cd]|fe[89ab])/.test(host) ||
      (host.endsWith('.carrot.eco') && !publicHosts.has(host))
    ) {
      rules.push('non-public-url');
    }
    if (
      (/^(?:docs|drive)\.google\.com$/.test(host) &&
        /\/(?:d|folders)\//.test(url.pathname)) ||
      (/^(?:(?:app|www)\.)?notion\.(?:com|so)$/.test(host) &&
        /[a-f\d]{32}/i.test(url.pathname))
    ) {
      rules.push('workspace-document');
    }
  }
  return rules;
}

function git(args, input) {
  return execFileSync('git', args, {
    env: {
      ...process.env,
      GIT_NO_LAZY_FETCH: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
    },
    input,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function readTree(ref) {
  const tree = git([
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${ref}^{tree}`,
  ])
    .toString()
    .trim();
  if (!objectId.test(tree)) throw new Error('Invalid tree');
  const listing = utf8.decode(git(['ls-tree', '-rz', '--full-tree', tree]));
  const entries = listing
    ? listing
        .slice(0, -1)
        .split('\0')
        .map((record) => {
          const match =
            /^(?:100644|100755|120000) blob ([a-f\d]+)\t([\s\S]+)$/.exec(
              record,
            );
          if (!match || !objectId.test(match[1]))
            throw new Error('Unsupported tree entry');
          return { oid: match[1], path: match[2] };
        })
    : [];

  const blobs = new Map();
  if (entries.length === 0) return { tree, entries, blobs };
  const ids = [...new Set(entries.map(({ oid }) => oid))];
  const contents = git(['cat-file', '--batch'], `${ids.join('\n')}\n`);
  let offset = 0;
  for (const oid of ids) {
    const endOfHeader = contents.indexOf(10, offset);
    if (endOfHeader === -1) throw new Error('Missing object header');
    const [id, type, size] = contents
      .toString('ascii', offset, endOfHeader)
      .split(' ');
    const end = endOfHeader + 1 + Number(size);
    if (
      id !== oid ||
      type !== 'blob' ||
      !/^\d+$/.test(size) ||
      contents[end] !== 10
    ) {
      throw new Error('Invalid blob');
    }
    const text = utf8.decode(contents.subarray(endOfHeader + 1, end));
    if (text.includes('\0')) throw new Error('Unsupported blob contents');
    blobs.set(oid, text);
    offset = end + 1;
  }
  if (offset !== contents.length) throw new Error('Unexpected trailing data');
  return { tree, entries, blobs };
}

function findingKey({ path, rule, fingerprint }) {
  return JSON.stringify([path, rule, fingerprint]);
}

function displayPath(path) {
  return unsafePath.test(path) || rulesFor(path).length
    ? '<redacted path>'
    : path;
}

function collectFindings({ entries, blobs }) {
  const findings = new Map();
  for (const { oid, path } of entries) {
    for (const rule of rulesFor(path)) {
      findings.set(findingKey({ path, rule }), { path, rule, count: 1 });
    }
    if (unsafePath.test(path)) {
      const rule = 'unsafe-path';
      findings.set(findingKey({ path, rule }), { path, rule, count: 1 });
    }
    for (const line of blobs.get(oid).split(/\r\n?|\n/)) {
      const rules = rulesFor(line);
      if (rules.length === 0) continue;
      const fingerprint = createHash('sha256').update(line).digest('hex');
      for (const rule of rules) {
        const finding = { path, rule, fingerprint };
        const key = findingKey(finding);
        const count = (findings.get(key)?.count ?? 0) + 1;
        findings.set(key, { ...finding, count });
      }
    }
  }
  return findings;
}

function loadBaseline(policy) {
  const record = JSON.parse(readFileSync(policy, 'utf8'));
  if (
    !record ||
    Object.keys(record).length !== 1 ||
    !Array.isArray(record.baseline)
  ) {
    throw new Error('Invalid policy');
  }
  const baseline = new Map();
  for (const entry of record.baseline) {
    if (
      !entry ||
      Object.keys(entry).length !== 4 ||
      typeof entry.path !== 'string' ||
      entry.path.length === 0 ||
      displayPath(entry.path) !== entry.path ||
      !baselineRules.has(entry.rule) ||
      typeof entry.fingerprint !== 'string' ||
      !/^[a-f\d]{64}$/.test(entry.fingerprint) ||
      !Number.isSafeInteger(entry.count) ||
      entry.count < 1
    ) {
      throw new Error('Invalid baseline entry');
    }
    const key = findingKey(entry);
    if (baseline.has(key)) throw new Error('Duplicate baseline entry');
    baseline.set(key, entry);
  }
  return baseline;
}

function main([ref, policy = defaultPolicy, ...extra]) {
  if (!ref || extra.length) {
    console.error(
      'public-surface: usage (commit or tree, optional policy path)',
    );
    return 2;
  }
  let baseline;
  try {
    baseline = loadBaseline(policy);
  } catch {
    console.error('public-surface: invalid-policy');
    return 2;
  }

  try {
    const candidate = readTree(ref);
    const findings = collectFindings(candidate);
    const diagnostics = new Set();
    for (const [key, { path, rule, count }] of findings) {
      if (count > (baseline.get(key)?.count ?? 0)) {
        diagnostics.add(`${JSON.stringify(displayPath(path))} ${rule}`);
      }
    }
    for (const [key, { path, count }] of baseline) {
      if ((findings.get(key)?.count ?? 0) < count) {
        diagnostics.add(`${JSON.stringify(displayPath(path))} stale-baseline`);
      }
    }
    if (diagnostics.size) {
      for (const diagnostic of [...diagnostics].sort())
        console.error(diagnostic);
      return 1;
    }
    console.log(`public-surface: passed ${candidate.tree}`);
    return 0;
  } catch {
    console.error('public-surface: scanner-error');
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
