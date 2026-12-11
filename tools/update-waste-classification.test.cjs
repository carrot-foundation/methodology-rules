const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const catalogPath =
  'libs/shared/methodologies/bold/utils/src/waste-classification.constants.ts';
const catalogPrefix = "const DESCRIPTION = 'Synthetic waste';\n\n";
const catalogSuffix = '\n\nexport const SUBTYPE_TO_CDM_CODE_MAP = new Map();\n';
const originalCatalog = `${catalogPrefix}export const WASTE_CLASSIFICATION_CODES = {
  BR: {
    '99 99 98': {
      CDM_CODE: '8.2',
      // Description shared with other entries.
      description: DESCRIPTION,
    },
  },
} as const;${catalogSuffix}`;

function runUpdater(t, csvRows, initialCatalog = originalCatalog) {
  const tempDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'waste-classification-'),
  );
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const toolsDir = path.join(tempDir, 'tools');
  const updater = path.join(toolsDir, 'update-waste-classification.js');
  const catalog = path.join(tempDir, catalogPath);
  const input = path.join(tempDir, 'input.csv');

  // Run the real CLI against a disposable copy of the repository layout.
  fs.mkdirSync(toolsDir);
  fs.mkdirSync(path.dirname(catalog), { recursive: true });
  fs.copyFileSync(path.join(__dirname, path.basename(updater)), updater);
  fs.symlinkSync(
    path.join(__dirname, '../node_modules'),
    path.join(tempDir, 'node_modules'),
    'junction',
  );
  fs.writeFileSync(catalog, initialCatalog);
  fs.writeFileSync(input, 'header\n'.repeat(5) + csvRows);

  const result = spawnSync(process.execPath, [updater, input], {
    cwd: tempDir,
    encoding: 'utf8',
  });

  assert.ifError(result.error);
  return { ...result, catalog, toolsDir };
}

test('updates the shared catalog and preserves neighboring declarations', (t) => {
  const { catalog, status, stderr, stdout, toolsDir } = runUpdater(
    t,
    '99 99 99,Synthetic waste,,,,8.3\n99 99 97,Missing CDM code\n',
  );

  assert.equal(status, 0, stderr);
  const updated = fs.readFileSync(catalog, 'utf8');
  assert.ok(updated.startsWith(catalogPrefix));
  assert.ok(updated.endsWith(catalogSuffix));
  assert.match(updated, /export const WASTE_CLASSIFICATION_CODES = \{/);
  assert.match(
    updated,
    /'99 99 99': \{\s+CDM_CODE: ['"]8\.3['"],\s+description: DESCRIPTION/,
  );
  assert.doesNotMatch(updated, /99 99 98|99 99 97/);
  assert.match(stdout, /1 codes added, 1 codes removed, 0 codes changed/);

  const backup = fs
    .readdirSync(path.dirname(catalog))
    .find((entry) => entry.includes('.backup-'));
  assert.ok(backup);
  assert.equal(
    fs.readFileSync(path.join(path.dirname(catalog), backup), 'utf8'),
    originalCatalog,
  );
  assert.ok(
    fs.existsSync(path.join(toolsDir, 'waste-classification-report.json')),
  );
  assert.ok(fs.existsSync(path.join(toolsDir, 'missing-waste-codes.json')));
});

test('writes a description change after a comma', (t) => {
  const initialCatalog = originalCatalog
    .replace("'8.2'", '"8.2"')
    .replace(
      'description: DESCRIPTION',
      'description: "Synthetic waste, old qualifier"',
    );
  const { catalog, status, stderr } = runUpdater(
    t,
    '99 99 98,"Synthetic waste, new qualifier",,,,8.2\n',
    initialCatalog,
  );

  assert.equal(status, 0, stderr);
  assert.match(
    fs.readFileSync(catalog, 'utf8'),
    /Synthetic waste, new qualifier/,
  );
});

test('preserves the catalog when the CSV describes the same entries', (t) => {
  const initialCatalog = `const DESCRIPTION =
  'Synthetic waste';

export const WASTE_CLASSIFICATION_CODES = {
  BR: {
    '99 99 98': {
      CDM_CODE: '8.2',
      description: DESCRIPTION,
    },
    '99 99 99': {
      CDM_CODE: '8.3',
      description: 'Another synthetic entry',
    },
  },
} as const;${catalogSuffix}`;
  const { catalog, status, stderr, stdout } = runUpdater(
    t,
    '99 99 98,Synthetic waste,,,,8.2\n99 99 99,Another synthetic entry,,,,8.3\n',
    initialCatalog,
  );

  assert.equal(status, 0, stderr);
  assert.match(stdout, /No updates needed/);
  assert.equal(fs.readFileSync(catalog, 'utf8'), initialCatalog);
});

test('preserves the catalog when a CSV parse error follows a valid row', (t) => {
  const { catalog, status, stderr } = runUpdater(
    t,
    '99 99 99,Synthetic waste,,,,8.3\n99 99 97,"Unclosed quote\n',
  );

  assert.equal(status, 1);
  assert.match(stderr, /Error parsing CSV file/);
  assert.equal(fs.readFileSync(catalog, 'utf8'), originalCatalog);
});
