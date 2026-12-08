import type { BumpLevel } from './types';
import { RELEASE_RULES } from './types';

const HEADER_PATTERN = /^(\w+)(?:\(([^()\r\n]+)\))?(!?): (.*)$/;

export function getReleaseBump(message: string): BumpLevel | undefined {
  const header = message.split('\n', 1)[0] ?? '';
  const match = HEADER_PATTERN.exec(header);
  // Squash titles can be plain prose. A changed processor still needs a release.
  if (!match) return header ? 'patch' : undefined;

  const [, type = '', , bang] = match;
  if (!Object.hasOwn(RELEASE_RULES, type)) return 'patch';

  return bang === '!' ? 'major' : (RELEASE_RULES[type] ?? undefined);
}
