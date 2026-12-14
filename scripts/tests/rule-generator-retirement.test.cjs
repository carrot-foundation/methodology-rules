const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');

const root = resolve(__dirname, '../..');

test('the legacy rule generators have no entry points', () => {
  const { scripts } = JSON.parse(
    readFileSync(resolve(root, 'package.json'), 'utf8'),
  );

  for (const command of ['create-rule', 'apply-methodology-rule']) {
    assert.ok(!Object.hasOwn(scripts, command), `${command} package script`);
    assert.ok(!existsSync(resolve(root, 'tools', `${command}.js`)));
  }
});

test('the aggregate MassID alias has been removed', () => {
  const { compilerOptions } = JSON.parse(
    readFileSync(resolve(root, 'tsconfig.paths.json'), 'utf8'),
  );

  assert.ok(
    !Object.hasOwn(
      compilerOptions.paths,
      '@carrot-fndn/methodologies/bold/rule-processors/mass-id',
    ),
  );
});

test('repository documentation links to the processor development guide', () => {
  const guide = '.agents/skills/create-rule/SKILL.md';

  assert.ok(existsSync(resolve(root, guide)));

  for (const document of ['README.md', 'AGENTS.md']) {
    assert.ok(
      readFileSync(resolve(root, document), 'utf8').includes(`(${guide})`),
    );
  }
});
