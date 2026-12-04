const { readFileSync } = require('node:fs');

try {
  const json = new TextDecoder('utf-8', { fatal: true }).decode(
    readFileSync(0),
  );
  const projects = JSON.parse(json);

  if (
    !Array.isArray(projects) ||
    !projects.every(
      (name) => typeof name === 'string' && name.trim().length > 0,
    )
  ) {
    throw new Error('Expected an array of project names.');
  }

  process.stdout.write(String(projects.length > 0));
} catch {
  process.stderr.write(
    `Nx affected query returned an invalid project list for ${process.argv[2]}.\n`,
  );
  process.exitCode = 1;
}
