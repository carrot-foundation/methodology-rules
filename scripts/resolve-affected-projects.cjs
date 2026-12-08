const { execFileSync, spawnSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const { join } = require('node:path');
const { parseArgs, TextDecoder } = require('node:util');
const { readCachedProjectGraph } = require('nx/src/devkit-exports');

const root = join(__dirname, '..');
const targets = [
  'lint',
  'ts',
  'test',
  'test-e2e',
  'build-lambda',
  'upload-lambda',
];

const gitOptions = { cwd: root, encoding: 'utf8' };

function resolveCommit(ref) {
  if (/[\r\n\0]/u.test(ref)) {
    throw new Error('Git ref cannot contain a line separator or NUL.');
  }
  // Pass the revision as data. The command line is the same for every ref.
  const resolved = execFileSync(
    'git', // NOSONAR These spawns use the CI or developer PATH. Fixed Git argv; checked refs go to stdin.
    ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
    { ...gitOptions, input: `${ref}^{commit}\n` },
  ).trimEnd();
  const match = /^([0-9a-f]{40}|[0-9a-f]{64}) commit$/u.exec(resolved);
  if (!match)
    throw new Error(`Could not resolve a commit for ${JSON.stringify(ref)}.`);
  return match[1];
}

function queryAffected(base, head) {
  const queryStarted = Date.now();
  const result = spawnSync(
    'pnpm', // NOSONAR Fixed pnpm command and flags; revisions are resolved commit IDs.
    [
      'nx',
      'show',
      'projects',
      '--affected',
      '--json',
      `--base=${base}`,
      ...(head ? [`--head=${head}`] : []),
    ],
    {
      cwd: root,
      // Without an explicit head, include working-tree changes even in a shell with NX_HEAD set.
      // Read the same freshly computed graph even when the caller uses a daemon
      // or supplied environment settings that disable writes or reuse old graphs.
      env: {
        ...process.env,
        NX_HEAD: '',
        NX_DAEMON: 'false',
        NX_CACHE_PROJECT_GRAPH: 'true',
        NX_FORCE_REUSE_CACHED_GRAPH: 'false',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  if (result.status !== 0) {
    throw new Error(
      `Nx affected query failed (${result.error?.message ?? result.signal ?? result.status}).`,
    );
  }

  let affected;
  try {
    affected = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(result.stdout),
    );
  } catch {
    throw new Error('Nx affected query returned an invalid project list.');
  }

  let nodes;
  try {
    ({ nodes } = readCachedProjectGraph(queryStarted));
  } catch (error) {
    throw new Error(
      `Could not read the fresh Nx project graph: ${error.message}`,
    );
  }
  if (
    !Array.isArray(affected) ||
    !affected.every(
      (name) => typeof name === 'string' && Object.hasOwn(nodes, name),
    )
  ) {
    throw new Error('Nx affected query returned an invalid project list.');
  }
  return {
    affected: affected.toSorted((left, right) =>
      left.localeCompare(right, 'en'),
    ),
    nodes,
  };
}

function localSelection(base, head, checkout, nodes, ci) {
  const changed = execFileSync(
    'git', // NOSONAR Fixed Git command and flags; revisions are resolved commit IDs.
    [
      'diff',
      '--name-only',
      '-z',
      '--no-renames',
      base,
      ...(head ? [head] : []),
      '--',
    ],
    gitOptions,
  );
  const untracked = head
    ? ''
    : execFileSync(
        'git', // NOSONAR Fixed Git command and arguments for listing untracked files.
        ['ls-files', '--others', '--exclude-standard', '-z'],
        gitOptions,
      );
  const files = [...new Set((changed + untracked).split('\0').filter(Boolean))];

  const roots = Object.entries(nodes)
    .filter(([, node]) => node.data.root !== '.')
    .sort(
      ([, left], [, right]) => right.data.root.length - left.data.root.length,
    );
  const owners = new Set(
    files.map(
      (file) =>
        roots.find(([, node]) => file.startsWith(`${node.data.root}/`))?.[0],
    ),
  );
  const narrow = files.length > 0 && !owners.has(undefined);
  return {
    checkout,
    changedFiles: files,
    reason: narrow
      ? 'Lint and type-check changed projects. Test all affected projects.'
      : 'Use all Nx affected lint, type-check and test targets for workspace-level or empty changes.',
    lint: narrow ? ci.lint.filter((name) => owners.has(name)) : ci.lint,
    ts: narrow ? ci.ts.filter((name) => owners.has(name)) : ci.ts,
    test: ci.test,
  };
}

function runLocal(local) {
  for (const target of ['lint', 'ts', 'test']) {
    const projects = local[target];
    if (!projects.length) continue;
    const result = spawnSync(
      'pnpm', // NOSONAR Fixed pnpm command and targets; projects come from the Nx graph.
      [
        'nx',
        'run-many',
        `--target=${target}`,
        `--projects=${projects.join(',')}`,
        ...(target === 'test' ? ['--parallel=1'] : []),
      ],
      { cwd: root, stdio: 'inherit' },
    );
    if (result.error || result.signal)
      throw new Error(
        `Nx ${target} failed to run (${result.error?.message ?? result.signal}).`,
      );
    if (result.status !== 0) return result.status;
  }
  return 0;
}

try {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      head: { type: 'string' },
      run: { type: 'boolean' },
      'github-output': { type: 'boolean' },
    },
  });
  const checkout = resolveCommit('HEAD');
  const head = values.head ? resolveCommit(values.head) : undefined;
  if (head && head !== checkout)
    throw new Error('Check out --head before planning its Nx targets.');
  if (
    head &&
    execFileSync(
      'git', // NOSONAR Fixed Git command and arguments for checking worktree status.
      ['status', '--porcelain', '--untracked-files=normal'],
      gitOptions,
    )
  ) {
    throw new Error(
      'Use a clean checkout with --head, or omit --head to include working-tree changes.',
    );
  }
  if (!values.base) throw new Error('Supply --base <ref>.');
  if (
    values['github-output'] &&
    (!head || values.run || !process.env.GITHUB_OUTPUT)
  ) {
    throw new Error(
      '--github-output requires an explicit --head and GITHUB_OUTPUT.',
    );
  }
  const base = execFileSync(
    'git', // NOSONAR Fixed Git command and subcommand; both arguments are commit IDs.
    ['merge-base', resolveCommit(values.base), checkout],
    gitOptions,
  ).trimEnd();
  const { affected, nodes } = queryAffected(base, head);
  const ci = Object.fromEntries(
    targets.map((target) => [
      target,
      affected.filter((name) =>
        Object.hasOwn(nodes[name].data.targets ?? {}, target),
      ),
    ]),
  );
  const local = localSelection(base, head, checkout, nodes, ci);
  console.log(JSON.stringify({ base, head: head ?? null, ci, local }, null, 2));
  if (values['github-output']) {
    const outputs = targets.map(
      (target) => `${target}=${ci[target].length > 0}`,
    );
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      [`base=${base}`, `head=${head}`, ...outputs, ''].join('\n'),
    );
  }
  if (values.run) process.exitCode = runLocal(local);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
