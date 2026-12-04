import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';

const credentialPatterns = [
  /\bgh[pousr]_[a-z\d]{36}\b/i,
  /\bgithub_pat_[a-z\d_]{82}\b/i,
  /\b(?:AKIA|ASIA)[a-z\d]{16}\b/i,
  /\bxox[baprs]-\d+-[a-z\d-]+\b/i,
  /https:\/\/hooks\.slack\.com\/services\/[a-z\d]+\/[a-z\d]+\/[a-z\d]+/i,
  /-----BEGIN (?:[a-z\d]+ )*PRIVATE KEY-----/i,
];
const nxToken = /\bnxCloudAccessToken["']?\s*:\s*(["'])[^"'\r\n]+\1/i;
const repository = /(?<![\w.-])carrot-foundation\/([a-z\d_.-]+)/gi;
// Match each scheme independently, including URLs separated by punctuation.
// Preserve valid userinfo punctuation before stopping at markup delimiters.
const webUrl =
  /(?=(https?:\/\/(?:[a-z\d._~!$&'()*+,;=:%-]+@)?[^\s<>"'`(){}]+))/gi;
const nextWebUrl = /[.,;](?=https?:\/\/)/i;
const notionId = /[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i;
const privateIpv4Prefix =
  /^(?:10\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)\d/;
const mappedIpv4 = /^\[::ffff:([a-f\d]{1,4}):([a-f\d]{1,4})\]$/;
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
const defaultPolicyPath = 'scripts/public-surface-baseline.json';

function trimTrailing(value, characters) {
  let end = value.length;
  while (end > 0 && characters.includes(value[end - 1])) end--;
  return value.slice(0, end);
}

function isPrivateIpv4(host) {
  const mapped = mappedIpv4.exec(host);
  if (!mapped) return isIPv4(host) && privateIpv4Prefix.test(host);

  // URL.parse serializes a mapped IPv4 address as two hexadecimal groups.
  const high = Number.parseInt(mapped[1], 16);
  const low = Number.parseInt(mapped[2], 16);
  const octets = [
    Math.floor(high / 256),
    high % 256,
    Math.floor(low / 256),
    low % 256,
  ];
  return privateIpv4Prefix.test(octets.join('.'));
}

function rulesForUrl(url) {
  const rules = [];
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
    isPrivateIpv4(host) ||
    /^\[(?:f[cd]|fe[89ab])/.test(host) ||
    (host.endsWith('.carrot.eco') && !publicHosts.has(host))
  ) {
    rules.push('non-public-url');
  }
  if (
    (/^(?:docs|drive)\.google\.com$/.test(host) &&
      /\/(?:d|folders)\//.test(url.pathname)) ||
    (host === 'drive.google.com' &&
      /^\/(?:open|uc)$/.test(url.pathname) &&
      url.searchParams.has('id')) ||
    (/^(?:(?:app|www)\.)?notion\.(?:com|so)$/.test(host) &&
      notionId.test(url.pathname))
  ) {
    rules.push('workspace-document');
  }
  return rules;
}

function rulesFor(line) {
  const rules = [];
  if (credentialPatterns.some((pattern) => pattern.test(line))) {
    rules.push('credential');
  }
  for (const [, slug] of line.matchAll(repository)) {
    const name = trimTrailing(slug.toLowerCase(), '.').replace(/\.git$/, '');
    if (!publicRepositories.has(name)) {
      rules.push('organization-repository');
    }
  }

  for (const [, value] of line.matchAll(webUrl)) {
    const [firstUrl] = value.split(nextWebUrl, 1);
    const trimmed = trimTrailing(firstUrl, '.,;');
    const url = URL.parse(trimmed) ?? URL.parse(trimTrailing(trimmed, ']'));
    if (url) rules.push(...rulesForUrl(url));
  }
  return rules;
}

function git(args, input) {
  return execFileSync('/usr/bin/git', args, {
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
  const listing = utf8.decode(git(['ls-tree', '-rtz', '--full-tree', tree]));
  const entries = listing
    ? listing
        .slice(0, -1)
        .split('\0')
        .map((record) => {
          const match =
            /^(040000 tree|100644 blob|100755 blob|120000 blob) ([a-f\d]+)\t([\s\S]+)$/.exec(
              record,
            );
          if (!match || !objectId.test(match[2]))
            throw new Error('Unsupported tree entry');
          return { mode: match[1], oid: match[2], path: match[3] };
        })
    : [];

  const blobs = new Map();
  const ids = [
    ...new Set(
      entries
        .filter(({ mode }) => mode !== '040000 tree')
        .map(({ oid }) => oid),
    ),
  ];
  if (ids.length === 0) return { tree, entries, blobs };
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
  return unsafePath.test(path) || nxToken.test(path) || rulesFor(path).length
    ? '<redacted path>'
    : path;
}

function hash(text) {
  return createHash('sha256').update(text).digest('hex');
}

function collectLineFindings(findings, path, text) {
  for (const line of text.split(/\r\n?|\n/)) {
    const rules = rulesFor(line);
    if (rules.length === 0) continue;
    const fingerprint = hash(line);
    for (const rule of rules) {
      const finding = { path, rule, fingerprint };
      const key = findingKey(finding);
      const count = (findings.get(key)?.count ?? 0) + 1;
      findings.set(key, { ...finding, count });
    }
  }
}

function collectFindings({ entries, blobs }) {
  const findings = new Map();
  for (const { mode, oid, path } of entries) {
    const text = mode === '040000 tree' ? '' : blobs.get(oid);
    const pathRules = rulesFor(path);
    if (unsafePath.test(path)) pathRules.push('unsafe-path');
    if (nxToken.test(path) || nxToken.test(text)) pathRules.push('credential');
    for (const rule of pathRules) {
      findings.set(findingKey({ path, rule }), { path, rule, count: 1 });
    }
    collectLineFindings(findings, path, text);
  }
  return findings;
}

function policyText({ entries, blobs }, policyPath) {
  if (policyPath !== undefined) return readFileSync(policyPath, 'utf8');
  const policy = entries.find(
    ({ path, mode }) =>
      path === defaultPolicyPath &&
      (mode === '100644 blob' || mode === '100755 blob'),
  );
  if (!policy) throw new Error('Missing tree policy');
  return blobs.get(policy.oid);
}

function loadBaseline(text) {
  const record = JSON.parse(text);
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

function compareDiagnostics(left, right) {
  if (left < right) return -1;
  return left === right ? 0 : 1;
}

function main([ref, policyPath, ...extra]) {
  if (!ref || extra.length) {
    console.error(
      'public-surface: usage (commit or tree, optional policy path)',
    );
    return 2;
  }
  let candidate;
  try {
    candidate = readTree(ref);
  } catch {
    console.error('public-surface: scanner-error');
    return 2;
  }
  let baseline;
  let policy;
  try {
    policy = policyText(candidate, policyPath);
    baseline = loadBaseline(policy);
  } catch {
    console.error('public-surface: invalid-policy');
    return 2;
  }

  try {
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
      for (const diagnostic of [...diagnostics].sort(compareDiagnostics))
        console.error(diagnostic);
      return 1;
    }
    console.log(
      `public-surface: passed ${candidate.tree} (policy ${hash(policy)})`,
    );
    return 0;
  } catch {
    console.error('public-surface: scanner-error');
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
