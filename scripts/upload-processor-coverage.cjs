const { spawnSync } = require('node:child_process');
const {
  appendFileSync,
  readFileSync,
  readdirSync,
  statSync,
} = require('node:fs');

const processors = 'libs/methodologies/bold/rule-processors';
const directories = (path) =>
  readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted((left, right) => left.localeCompare(right, 'en'));

function planUploads() {
  const uploads = [];
  const failures = [];
  let skipped = 0;
  const processorProjects = directories(processors).flatMap((scope) =>
    directories(`${processors}/${scope}`).map((slug) => ({
      flag: `${scope}--${slug}`,
      projectFile: `${processors}/${scope}/${slug}/project.json`,
    })),
  );
  for (const { flag, projectFile } of processorProjects) {
    if (!statSync(projectFile, { throwIfNoEntry: false })?.isFile()) {
      console.error(
        `::warning::No project.json found for ${flag}, skipping coverage upload`,
      );
      skipped += 1;
      continue;
    }

    let projectName;
    try {
      projectName = JSON.parse(readFileSync(projectFile, 'utf8')).name?.trim();
      if (!projectName) throw new Error('Missing project name.');
    } catch (error) {
      failures.push(
        `Failed to read project name from ${projectFile}: ${error.message}`,
      );
      continue;
    }

    const reportDir = `./coverage/${projectName}`;
    if (!statSync(reportDir, { throwIfNoEntry: false })?.isDirectory()) {
      skipped += 1;
      continue;
    }

    const file = `${reportDir}/lcov.info`;
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
      failures.push(
        `Coverage directory exists at ${reportDir}, but lcov.info is missing.`,
      );
      continue;
    }
    uploads.push({ flag, file });
  }
  if (!processorProjects.length)
    failures.push(`No rule processor directories found in ${processors}.`);
  return { uploads, failures, skipped };
}

function uploadReports({ uploads, failures, skipped }) {
  let uploaded = 0;
  for (const { flag, file } of uploads) {
    console.log(`::group::Uploading flag: ${flag}`);
    const args = [
      'upload-process',
      '-t',
      process.env.CODECOV_TOKEN,
      '-f',
      file,
      '-F',
      flag,
      '-n',
      flag,
      '--disable-search',
    ];
    const result = spawnSync('./codecov', args, { stdio: 'inherit' });
    console.log('::endgroup::');
    if (result.status === 0) {
      uploaded += 1;
    } else {
      failures.push(
        `Failed to upload coverage for flag: ${flag} (${result.error?.message ?? result.signal ?? result.status}).`,
      );
    }
  }

  return { uploaded, failures, skipped };
}

const [, , mode] = process.argv;
if (mode === 'plan') {
  const plan = planUploads();
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `has_uploads=${plan.uploads.length > 0}\n`,
    );
  }
  console.log(JSON.stringify(plan));
} else if (mode === 'upload') {
  const plan = JSON.parse(readFileSync(0, 'utf8'));
  const { uploaded, failures, skipped } = uploadReports(plan);
  for (const failure of failures) console.error(`::error::${failure}`);
  console.log(
    `::notice::Coverage upload summary: ${uploaded} uploaded, ${skipped} skipped, ${failures.length} failed`,
  );
  process.exitCode = Number(failures.length > 0);
} else {
  console.error(
    'Use plan to list coverage uploads or upload to process a plan from stdin.',
  );
  process.exitCode = 1;
}
