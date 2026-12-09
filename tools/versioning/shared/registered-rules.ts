import * as path from 'node:path';

import { resolveLibCoordinates } from '../../../scripts/shared/rule-definition';

export function readRegisteredRules(
  root: string,
  methodology: string,
): Array<{ libScope: string; libSlug: string; scope: string; slug: string }> {
  const configPath = path.join(
    root,
    'libs/methodologies',
    methodology,
    'rules/src/rules.config.ts',
  );
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { rulesConfig } = require(configPath) as {
    rulesConfig: Record<string, readonly string[]>;
  };

  return Object.entries(rulesConfig).flatMap(([scope, slugs]) =>
    slugs.map((slug) => ({
      scope,
      slug,
      ...resolveLibCoordinates(scope, slug),
    })),
  );
}
