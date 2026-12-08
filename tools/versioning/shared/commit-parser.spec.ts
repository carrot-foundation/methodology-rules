import { describe, expect, it } from 'vitest';

import { getReleaseBump } from './commit-parser';

describe('getReleaseBump', () => {
  it.each([
    ['fix(rule): compare weights in decimal', 'patch'],
    ['feat(rule): add support for another subtype', 'minor'],
    ['fix(shared)!: change the verification policy', 'major'],
    ['perf: reuse a client', 'patch'],
    ['refactor(rule): keep the processor simple', 'patch'],
    ['feat(rule@2, mass-id): expand supported inputs', 'minor'],
    ['revert(rule): restore the boundary', 'patch'],
    ['fix(rule): correct the format (#123)', 'patch'],
    ['chore: bump versions [skip ci]', undefined],
    ['docs(rule): update the examples', undefined],
    ['test(rule): exercise a boundary', undefined],
    ['Compare waste codes when checking duplicate MassIDs (#535)', 'patch'],
    ['Weighing: accept a second tare reading', 'patch'],
    ['constructor: clarify rule behavior', 'patch'],
    [': adjust behavior', 'patch'],
    ['!: adjust behavior', 'patch'],
    ['', undefined],
  ])('classifies %s as %s', (message, bump) => {
    expect(getReleaseBump(message)).toBe(bump);
  });
});
