const { spawnSync } = require('node:child_process');
const { isAbsolute } = require('node:path');

function hasAffectedProjects(pnpm, output, targets) {
  const result = spawnSync(
    pnpm,
    ['nx', 'show', 'projects', '-t', ...targets, '--affected', '--json'],
    {
      encoding: 'utf8',
    },
  );

  if (result.error || result.status !== 0) {
    throw new Error(`Nx affected query failed for ${output}.`);
  }

  const invalidList = `Nx affected query returned an invalid project list for ${output}.`;
  let projects;
  try {
    projects = JSON.parse(result.stdout);
  } catch {
    throw new Error(invalidList);
  }

  if (
    !Array.isArray(projects) ||
    !projects.every(
      (name) => typeof name === 'string' && name.trim().length > 0,
    )
  ) {
    throw new Error(invalidList);
  }

  return projects.length > 0;
}

try {
  const pnpm = process.argv[2];
  if (!pnpm || !isAbsolute(pnpm)) {
    throw new Error('An absolute pnpm executable path is required.');
  }

  const backend = hasAffectedProjects(pnpm, 'backend', ['lint', 'ts']);
  const uploadLambda = hasAffectedProjects(pnpm, 'upload-lambda', [
    'upload-lambda',
  ]);

  // A failed second query must not leave the first flag available to downstream jobs.
  process.stdout.write(`backend=${backend}\nupload-lambda=${uploadLambda}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
