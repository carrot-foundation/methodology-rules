export const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const getNonEmptyString = (value: unknown): string | undefined =>
  isNonEmptyString(value) ? value : undefined;

const toSentenceCase = (value: string): string =>
  value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();

export const findCanonicalValue = <T extends string>(
  value: unknown,
  canonicalValues: readonly T[],
): T | undefined =>
  canonicalValues.find(
    (canonical) => value === canonical || value === toSentenceCase(canonical),
  );
