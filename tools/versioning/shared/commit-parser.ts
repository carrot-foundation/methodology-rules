import type { BumpLevel } from './types';
import { RELEASE_RULES } from './types';

const HEADER_PATTERN = /^(\w*)(?:\(([^()\r\n]+)\))?(!?): (.*)$/;

export function getReleaseBump(message: string): BumpLevel | undefined {
  const header = message.split('\n', 1)[0] ?? '';
  const match = HEADER_PATTERN.exec(header);
  const type = match?.[1];
  // Squash titles can be plain prose. A changed processor still needs a release.
  if (!type) return header ? 'patch' : undefined;

  const bang = match[3];
  return bang === '!' ? 'major' : (RELEASE_RULES[type] ?? undefined);
}
