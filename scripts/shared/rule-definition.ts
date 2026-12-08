import * as path from 'node:path';
import { valid } from 'semver';
import { z } from 'zod';

const SCOPE_TO_LIB: Record<string, string> = {
  'gas-id': 'mass-id-certificate',
  'mass-certificate': 'mass-id-certificate',
  'recycled-id': 'mass-id-certificate',
};

const SLUG_TO_LIB: Record<string, string> = {
  'no-conflicting-gas-id-or-credit': 'no-conflicting-certificate-or-credit',
  'no-conflicting-recycled-id-or-credit':
    'no-conflicting-certificate-or-credit',
  'recycling-manifest-data': 'document-manifest-data',
  'transport-manifest-data': 'document-manifest-data',
};

const RuleDefinitionSchema = z.object({
  description: z.string().min(1),
  events: z.array(z.string()),
  methodologyFrameworkRules: z.array(z.string()).optional(),
  name: z.string().min(1),
  slug: z.string().min(1),
  version: z
    .string()
    .refine((version) => valid(version) !== null && version !== '0.0.0', {
      message: 'Expected a publishable semantic version',
    }),
});

export const resolveLibCoordinates = (scope: string, slug: string) => ({
  libScope: SCOPE_TO_LIB[scope] ?? scope,
  libSlug: SLUG_TO_LIB[slug] ?? slug,
});

export function readRuleDefinition(srcPath: string, libSlug: string) {
  const definitionPath = path.join(srcPath, `${libSlug}.rule-definition.ts`);
  let definition: unknown;

  try {
    // Import only metadata. The processor barrel initializes the Lambda.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    definition = (require(definitionPath) as { ruleDefinition?: unknown })
      .ruleDefinition;
  } catch (error) {
    throw new Error(`Failed to load rule definition from ${definitionPath}`, {
      cause: error,
    });
  }

  const result = RuleDefinitionSchema.safeParse(definition);

  if (!result.success) {
    throw new Error(
      `Invalid rule definition in ${definitionPath}: ${result.error.message}`,
    );
  }

  return result.data;
}
