import { differenceInDays, format, parse, parseISO } from 'date-fns';

import { isSameCountryState } from './country-state.helpers';

/**
 * Aggressively normalizes a string for comparison purposes.
 * Strips accents/diacritics, lowercases, removes punctuation, collapses whitespace.
 */
export const aggressiveNormalize = (value: string): string =>
  value
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036F]/g, '')
    .toLowerCase()
    .replaceAll(/[^\d\sa-z]/g, '')
    .replaceAll(/([a-z])(\d)/g, '$1 $2')
    .replaceAll(/(\d)([a-z])/g, '$1 $2')
    .replaceAll(/\s+/g, ' ')
    .trim();

const BRAZILIAN_ADDRESS_ABBREVIATIONS = new Map<string, string>([
  ['al', 'alameda'],
  ['alam', 'alameda'],
  ['av', 'avenida'],
  ['cj', 'conjunto'],
  ['cond', 'condominio'],
  ['est', 'estrada'],
  ['jorn', 'jornalista'],
  ['pc', 'praca'],
  ['pca', 'praca'],
  ['r', 'rua'],
  ['res', 'residencial'],
  ['rod', 'rodovia'],
  ['trav', 'travessa'],
]);

const expandAddressAbbreviations = (
  tokens: string[],
  preserveInitials: boolean,
): string[] =>
  tokens.map((token) =>
    preserveInitials && token.length === 1
      ? token
      : (BRAZILIAN_ADDRESS_ABBREVIATIONS.get(token) ?? token),
  );

const findRepeatedRunLength = (
  result: string[],
  tokens: string[],
  index: number,
): number => {
  for (let runLength = result.length; runLength >= 1; runLength--) {
    if (index + runLength > tokens.length || result.length < runLength) {
      continue;
    }

    const tail = result.slice(-runLength);
    const next = tokens.slice(index, index + runLength);

    if (tail.every((t, index_) => t === next.at(index_))) {
      return runLength;
    }
  }

  return 0;
};

const deduplicateConsecutiveTokens = (tokens: string[]): string[] => {
  const result: string[] = [];
  let index = 0;

  while (index < tokens.length) {
    const runLength = findRepeatedRunLength(result, tokens, index);

    if (runLength > 0) {
      index += runLength;
    } else {
      result.push(tokens[index]!);
      index++;
    }
  }

  return result;
};

const KILOMETER_MARKER_PATTERN =
  /(?<![\p{L}_])km\.?\s*((?:[^\p{L}\p{N}\s][^\p{L}\p{N}]*)?\d(?:[\d.+]|[-,/](?=\d))*)/giu;

const SPACED_METER_OFFSET_PATTERN =
  /(?<![\p{L}_])(km\.?\s*\d+)\s*\+\s*(\d{1,3})\s*(?:m|mts?|metros)(?![\p{L}\p{N}])\.?/giu;

// "Km 42 + 300 m" names its unit, so it reads as "Km 42+300"; a bare "Km 42 +300" stays unsupported.
const joinMeterOffsets = (value: string): string =>
  value.replaceAll(SPACED_METER_OFFSET_PATTERN, '$1+$2');

// "do km 10 ao km 13" names a stretch of road, not two conflicting markers.
const KILOMETER_RANGE_PATTERN =
  /(?<![\p{L}_])km\.?\s*\d[\d.,+]*\s+(?:a|ao|ate|até)\s+km\.?\s*\d/iu;

interface KilometerMarkers {
  distances: string[];
  hasCompactStretch: boolean;
  invalid: boolean;
  isRange: boolean;
  kilometers: string[];
  value: string;
}

const normalizeKilometerMarkers = (address: string): KilometerMarkers => {
  const value = joinMeterOffsets(address);
  const distances: string[] = [];
  const kilometerParts: string[] = [];
  const invalidMarkers: string[] = [];
  const normalized = value.replaceAll(
    KILOMETER_MARKER_PATTERN,
    (marker: string, notation: string, offset: number): string => {
      const trimmedNotation = notation.replace(/[,.]$/, '');
      const distance = /^(\d+)(?:([.,+])(\d{1,3})|[/-](\d+))?$/.exec(
        trimmedNotation,
      );

      const remainder = value.slice(offset + marker.length);

      if (
        !distance ||
        /^[\p{L}\p{N}]|^\s*[^\p{L}\p{N}\s,)\]}][^\p{L}\p{N},)\]}]*\d/u.test(
          remainder,
        )
      ) {
        invalidMarkers.push(marker);

        return marker;
      }

      const kilometers = stripLeadingZeros(distance[1]!);
      const stretchEnd = distance[4];

      if (stretchEnd !== undefined) {
        distances.push(`${kilometers}/${stripLeadingZeros(stretchEnd)}`);

        return marker;
      }

      const fraction = distance[3] ?? '';
      const meters =
        distance[2] === '+'
          ? fraction.padStart(3, '0')
          : fraction.padEnd(3, '0');

      distances.push(stripLeadingZeros(kilometers + meters));
      kilometerParts.push(kilometers);

      const suffix = notation.slice(trimmedNotation.length);

      return meters === '000'
        ? `km ${kilometers}${suffix}`
        : `km ${kilometers} ${meters}${suffix}`;
    },
  );

  const distinctDistances = new Set(distances).size;
  const hasCompactStretch = distances.some((distance) =>
    distance.includes('/'),
  );
  const isRange =
    !hasCompactStretch &&
    distinctDistances === 2 &&
    distances.length === 2 &&
    KILOMETER_RANGE_PATTERN.test(value);

  return {
    distances: deduplicateConsecutiveTokens(distances),
    hasCompactStretch,
    invalid: invalidMarkers.length > 0 || (distinctDistances > 1 && !isRange),
    isRange,
    kilometers: deduplicateConsecutiveTokens(kilometerParts),
    value: normalized,
  };
};

const isWithinRange = (range: KilometerMarkers, marker: KilometerMarkers) => {
  const [start, end] = range.distances.map(Number).toSorted((x, y) => x - y);
  const distance = Number(marker.distances[0]);

  return (
    !marker.isRange &&
    marker.distances.length === 1 &&
    distance >= start! &&
    distance <= end!
  );
};

const sortedDistances = (markers: KilometerMarkers): string =>
  markers.distances
    .map(Number)
    .toSorted((x, y) => x - y)
    .join(' ');

// Documents for one place disagree on the km fraction, so only the integer km is compared; a stretch has exact ends.
const kilometerMarkersMatch = (
  a: KilometerMarkers,
  b: KilometerMarkers,
): boolean => {
  // Compact stretches require both endpoints on each side.
  if (a.hasCompactStretch || b.hasCompactStretch) {
    return a.distances.join(' ') === b.distances.join(' ');
  }

  if (a.distances.length === 0 || b.distances.length === 0) {
    return true;
  }

  if (a.isRange || b.isRange) {
    return (
      sortedDistances(a) === sortedDistances(b) ||
      (a.isRange && isWithinRange(a, b)) ||
      (b.isRange && isWithinRange(b, a))
    );
  }

  return a.kilometers.join(' ') === b.kilometers.join(' ');
};

// "S/N", "S/Nº", "S/SN" and "SN" all say the address has no number, so they carry no address information.
const NO_NUMBER_MARKER_PATTERN =
  /(?<![\p{L}\p{N}])(?:s\s*\/\s*s?n|sn)[º°]?(?![\p{L}\p{N}])/giu;

const addressTokens = (value: string): string[] => {
  const withDigitSpaces = normalizeKilometerMarkers(value)
    .value.replaceAll(NO_NUMBER_MARKER_PATTERN, ' ')
    .replaceAll(/(?<=\d)[^\d\sa-zA-Z]+(?=\d)/g, ' ');
  const normalized = aggressiveNormalize(withDigitSpaces);

  return normalized === '' ? [] : normalized.split(' ');
};

const normalizeAddressTokens = (
  tokens: string[],
  preserveInitials = false,
): string[] =>
  deduplicateConsecutiveTokens(
    expandAddressAbbreviations(tokens, preserveInitials),
  ).map((token) => (isNumericToken(token) ? stripLeadingZeros(token) : token));

/**
 * Normalizes an address string for comparison.
 * Applies aggressiveNormalize, then expands Brazilian street abbreviations
 * and deduplicates consecutive identical tokens (OCR noise).
 */
export const normalizeAddress = (value: string): string =>
  normalizeAddressTokens(addressTokens(value)).join(' ');

/**
 * Computes the Sorensen-Dice coefficient between two strings.
 * Returns a value between 0 (completely different) and 1 (identical).
 */
export const diceCoefficient = (a: string, b: string): number => {
  if (a === b) {
    return 1;
  }

  if (a.length < 2 || b.length < 2) {
    return 0;
  }

  const bigramsA = new Map<string, number>();

  for (let index = 0; index < a.length - 1; index++) {
    const bigram = a.slice(index, index + 2);

    bigramsA.set(bigram, (bigramsA.get(bigram) ?? 0) + 1);
  }

  let intersection = 0;

  for (let index = 0; index < b.length - 1; index++) {
    const bigram = b.slice(index, index + 2);
    const count = bigramsA.get(bigram);

    if (count !== undefined && count > 0) {
      bigramsA.set(bigram, count - 1);
      intersection++;
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
};

export const DEFAULT_NAME_MATCH_THRESHOLD = 0.75;

const MEANINGFUL_TOKEN_MIN_LENGTH = 2;
const MIN_MEANINGFUL_TOKENS = 2;
const FUZZY_TOKEN_THRESHOLD = 0.8;
const MIN_TOKENS_FOR_TOLERANCE = 4;

const isNumericToken = (token: string): boolean => /^\d+$/.test(token);

const isTokenMatch = (token: string, candidate: string): boolean => {
  if (token === candidate) {
    return true;
  }

  if (isNumericToken(token)) {
    return false;
  }

  if (token.length === 1) {
    return candidate.startsWith(token);
  }

  return diceCoefficient(token, candidate) >= FUZZY_TOKEN_THRESHOLD;
};

/**
 * Checks if tokens of `shorter` can be matched in `longer`.
 * Single-character tokens are treated as abbreviation prefixes (e.g. "A" matches "Abracadabra").
 * Multi-character tokens use fuzzy matching (Dice coefficient >= 0.8).
 * Allows 1 unmatched token when `shorter` has >= 4 meaningful tokens.
 * Requires at least MIN_MEANINGFUL_TOKENS tokens of length >= MEANINGFUL_TOKEN_MIN_LENGTH
 * in the shorter list to avoid spurious matches on single-suffix names.
 */
const fuzzyTokenSubset = (shorter: string[], longer: string[]): boolean => {
  const meaningfulCount = shorter.filter(
    (t) => t.length >= MEANINGFUL_TOKEN_MIN_LENGTH,
  ).length;

  if (meaningfulCount < MIN_MEANINGFUL_TOKENS) {
    return false;
  }

  const pool = [...longer];
  let misses = 0;
  const maxMisses = meaningfulCount >= MIN_TOKENS_FOR_TOLERANCE ? 1 : 0;

  for (const token of shorter) {
    const index = pool.findIndex((lt) => isTokenMatch(token, lt));

    if (index === -1) {
      if (isNumericToken(token)) {
        return false;
      }

      misses++;

      if (misses > maxMisses) {
        return false;
      }
    } else {
      pool.splice(index, 1);
    }
  }

  return true;
};

/**
 * Checks whether two names match using aggressive normalization and Dice coefficient.
 * When `useTokenSubset` is true, also matches if all tokens of the shorter name are
 * present in the longer name (with single-character tokens treated as abbreviation prefixes).
 * Use `useTokenSubset` only for entity names and addresses, not for generic string comparison.
 */
export const isNameMatch = (
  a: string,
  b: string,
  threshold = DEFAULT_NAME_MATCH_THRESHOLD,
  useTokenSubset = false,
): { isMatch: boolean; score: number } => {
  const normalizedA = aggressiveNormalize(a);
  const normalizedB = aggressiveNormalize(b);
  const score = diceCoefficient(normalizedA, normalizedB);

  if (score >= threshold) {
    return { isMatch: true, score };
  }

  if (useTokenSubset) {
    const tokensA = normalizedA.split(' ');
    const tokensB = normalizedB.split(' ');
    const [shorter, longer] =
      tokensA.length <= tokensB.length
        ? [tokensA, tokensB]
        : [tokensB, tokensA];

    if (fuzzyTokenSubset(shorter, longer)) {
      return { isMatch: true, score };
    }
  }

  return { isMatch: false, score };
};

/**
 * Strips leading zeros from a numeric string, preserving at least one digit.
 */
const stripLeadingZeros = (value: string): string =>
  value.replace(/^0+/, '') || '0';

/**
 * Extracts numeric tokens (street numbers, km markers) from token list,
 * normalizing away leading zeros so that "01" matches "1".
 */
const extractNumericTokens = (tokens: string[]): string[] =>
  tokens.filter((t) => isNumericToken(t)).map((t) => stripLeadingZeros(t));

/**
 * Checks that every numeric token in the shorter list has an exact match in
 * the longer list. Street numbers are critical in address comparison and must
 * not be fuzzily matched.
 */
const isRepeatedNumber = (long: string, short: string): boolean =>
  long.length > short.length &&
  long.length % short.length === 0 &&
  long === short.repeat(long.length / short.length);

const numericTokensMatch = (
  shorterNums: string[],
  longerNums: string[],
): boolean => {
  const pool = [...longerNums];

  for (const number_ of shorterNums) {
    const index = pool.indexOf(number_);

    if (index === -1) {
      const repIndex = pool.findIndex(
        (p) => isRepeatedNumber(p, number_) || isRepeatedNumber(number_, p),
      );

      if (repIndex === -1) {
        return false;
      }

      pool.splice(repIndex, 1);
    } else {
      pool.splice(index, 1);
    }
  }

  return true;
};

const BRAZILIAN_HIGHWAY_PREFIXES: ReadonlySet<string> = new Set([
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'BR',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
]);

const HIGHWAY_CODE_PATTERN = /(?<![\p{L}\p{N}])(\p{L}{2})-(\d{2,3})(?!\p{N})/gu;

const highwayCodesOf = (value: string): string[] =>
  [...value.matchAll(HIGHWAY_CODE_PATTERN)]
    .filter(([, prefix]) =>
      BRAZILIAN_HIGHWAY_PREFIXES.has(prefix!.toUpperCase()),
    )
    .map(([code]) => code.toUpperCase());

const NUMBER_FIELD_KILOMETER_PATTERN =
  /(?<![\p{L}_])(km\.?(?:\s*\d+)?),\s+(?=\d{1,3}(?![\p{L}\p{N}]|[.,]\d))/giu;

// An event can hold the km, or its fraction, as the street number: "BR-999, KM, 42" and "BR-999, km 42, 4".
// Only a highway code on both sides says the number belongs to the km.
const joinNumberFieldKilometer = (value: string, other: string): string => {
  const otherCodes = highwayCodesOf(other);

  return highwayCodesOf(value).some((code) => otherCodes.includes(code))
    ? value.replaceAll(NUMBER_FIELD_KILOMETER_PATTERN, '$1 ')
    : value;
};

const withoutKilometerDistances = (value: string): string =>
  joinMeterOffsets(value).replaceAll(KILOMETER_MARKER_PATTERN, ' km ');

const numbersOutsideKilometerMarkers = (value: string): string[] =>
  extractNumericTokens(
    normalizeAddress(withoutKilometerDistances(value)).split(' '),
  );

const HIGHWAY_STREET_TYPES: ReadonlySet<string> = new Set([
  'estrada',
  'rodovia',
  'rua',
]);

const HIGHWAY_CODE_STREET_TYPES: ReadonlySet<string> = new Set([
  'estrada',
  'rodovia',
]);

const STREET_TYPES: ReadonlySet<string> = new Set([
  'alameda',
  'avenida',
  'estrada',
  'praca',
  'rodovia',
  'rua',
  'travessa',
]);

// Three-letter connectors; "de", "da", "do" and "e" are already shorter than the anchor length.
const NAME_CONNECTORS: ReadonlySet<string> = new Set(['das', 'dos']);

// "Rodovia BR-123" normalizes to the tokens "rodovia", "br", "123".
const highwayCodeAfterType = (
  typed: string[],
): [prefix: string, digits: string] | undefined => {
  const [, prefix = '', digits = ''] = typed;
  const [match] = [...`${prefix}-${digits}`.matchAll(HIGHWAY_CODE_PATTERN)];

  return match && BRAZILIAN_HIGHWAY_PREFIXES.has(prefix.toUpperCase())
    ? [prefix, digits]
    : undefined;
};

const hasHighwayCode = (
  tokens: string[],
  [prefix, digits]: [string, string],
): boolean =>
  tokens.some((t, index) => t === prefix && tokens[index + 1] === digits);

// A highway code ("BR-123") anchors a typed rodovia or estrada that has no 3-letter name word.
const hasHighwayAnchor = (
  typed: string[],
  untypedStreet: string[],
): boolean => {
  const code = HIGHWAY_CODE_STREET_TYPES.has(typed[0]!)
    ? highwayCodeAfterType(typed)
    : undefined;

  return code !== undefined && hasHighwayCode(untypedStreet, code);
};

const canDropStreetType = (
  typed: string[],
  untyped: string[],
  untypedStreet: string[],
): boolean => {
  const firstNameWord = typed
    .slice(1)
    .find(
      (t) => t.length >= 3 && !isNumericToken(t) && !NAME_CONNECTORS.has(t),
    );

  return (
    STREET_TYPES.has(typed[0]!) &&
    !untyped.some((t) => STREET_TYPES.has(t)) &&
    ((firstNameWord !== undefined &&
      untypedStreet.some((t) => isTokenMatch(firstNameWord, t))) ||
      hasHighwayAnchor(typed, untypedStreet))
  );
};

// The street name precedes the first comma; an address without commas falls back to all its tokens.
const streetSegmentTokens = (value: string): string[] =>
  normalizeAddress(value.split(',')[0]!).split(' ');

const STREET_TYPES_FOR_NAME: ReadonlySet<string> = new Set([
  ...STREET_TYPES,
  'beco',
  'ladeira',
  'largo',
  'passagem',
  'tv',
  'via',
  'viela',
]);

const STREET_NAME_CONNECTORS: ReadonlySet<string> = new Set([
  ...NAME_CONNECTORS,
  'da',
  'de',
  'do',
]);

const STREET_TITLE_ABBREVIATIONS = new Map([
  ['cel', 'coronel'],
  ['dr', 'doutor'],
  ['dra', 'doutora'],
  ['eng', 'engenheiro'],
  ['pres', 'presidente'],
  ['prof', 'professor'],
]);

interface StreetNameSegment {
  canHaveInlineComplement: boolean;
  flat: boolean;
  houseNumber: string | undefined;
  remainder: string;
  separateNumber: string | undefined;
  standaloneType: string | undefined;
  streetType: string | undefined;
  tokens: string[];
}

const withoutTrailingNumber = (tokens: string[]): string[] =>
  tokens.length > 1 && isNumericToken(tokens.at(-1)!)
    ? tokens.slice(0, -1)
    : tokens;

const withoutTrailingStateCode = (tokens: string[]): string[] => {
  if (tokens.length < 2) {
    return tokens;
  }

  const suffix = tokens.at(-1)!;
  const beforeSuffix = tokens.slice(0, -1);

  // A state-like suffix can be the name itself, for example a word after "da".
  // Only a recognized Brazilian state code matches its ISO-prefixed form.
  return beforeSuffix.some((token) => !STREET_NAME_CONNECTORS.has(token)) &&
    isSameCountryState('BR', suffix, `BR-${suffix}`)
    ? beforeSuffix
    : tokens;
};

const beforeKilometerMarker = (tokens: string[]): string[] => {
  const marker = tokens.findIndex(
    (token, index) =>
      token === 'km' &&
      (isNumericToken(tokens.at(index + 1) ?? '') ||
        (index > 0 && isNumericToken(tokens.at(index - 1)!))),
  );

  return marker === -1
    ? tokens
    : withoutTrailingNumber(tokens.slice(0, marker));
};

const normalizeStreetNameTokens = (tokens: string[]): string[] =>
  normalizeAddressTokens(
    tokens.map((token) => STREET_TITLE_ABBREVIATIONS.get(token) ?? token),
    true,
  );

const NUMBER_LABEL_PATTERN =
  /(?<![\p{L}\p{N}])n(?:[°º.]|o\b|((?:ú|u\u0301?)mero)\b)\s*(?=\d)/giu;

const TRAILING_STATE_PATTERN = /[,\s](?:BR-)?([a-z]{2})$/i;

const streetNameAddressTokens = (
  value: string,
  leadingTypes: number,
  hasLocality: boolean,
  hasSeparateNumber: boolean,
): string[] => {
  const trimmed = value.trimEnd();
  const state = hasLocality ? TRAILING_STATE_PATTERN.exec(trimmed) : null;
  const code = state?.[1]?.toLowerCase() ?? '';

  // Keep the state out of street abbreviation expansion, where AL means Alameda.
  const hasState =
    state !== null && isSameCountryState('BR', code, `BR-${code}`);
  const address = hasState ? trimmed.slice(0, state.index) : trimmed;
  const withoutNumberLabels = address.replaceAll(
    NUMBER_LABEL_PATTERN,
    (label: string, spelledOut: string | undefined, offset: number) => {
      const beforeLabel = address.slice(0, offset);

      return (spelledOut === undefined ||
        !hasSeparateNumber ||
        beforeLabel.includes(',')) &&
        addressTokens(beforeLabel).length > leadingTypes
        ? ' '
        : label;
    },
  );
  const tokens = normalizeStreetNameTokens(
    addressTokens(withoutNumberLabels).slice(leadingTypes),
  );

  return hasState ? [...tokens, code] : tokens;
};

const streetNameOf = (address: string): StreetNameSegment => {
  const [street = '', next = ''] = address.split(',', 2);
  const [segment = ''] = street.split(NO_NUMBER_MARKER_PATTERN, 1);
  const tokens = addressTokens(segment);
  const [first = ''] = tokens;
  // A leading R. is a type. After the type, R. can be a name initial.
  const firstWord = BRAZILIAN_ADDRESS_ABBREVIATIONS.get(first) ?? first;
  const leadingTypes = STREET_TYPES_FOR_NAME.has(firstWord) ? 1 : 0;
  const nextSegment = next.trimStart();
  const rawSeparateNumber = /^\d+/.exec(
    nextSegment.replaceAll(
      NUMBER_LABEL_PATTERN,
      (label: string, _spelledOut: string | undefined, offset: number) =>
        offset === 0 ? '' : label,
    ),
  )?.[0];
  const separateNumber =
    rawSeparateNumber === undefined
      ? undefined
      : stripLeadingZeros(rawSeparateNumber);
  const hasSeparateNumber =
    separateNumber !== undefined ||
    nextSegment.search(NO_NUMBER_MARKER_PATTERN) === 0;
  const name = streetNameAddressTokens(
    segment,
    leadingTypes,
    segment === address && tokens.some((token) => isNumericToken(token)),
    hasSeparateNumber,
  );
  const beforeMarker = beforeKilometerMarker(name);
  const flat = segment === address && beforeMarker === name;
  const startsWithHighwayCode =
    BRAZILIAN_HIGHWAY_PREFIXES.has(name[0]?.toUpperCase() ?? '') &&
    isNumericToken(name[1] ?? '');
  const canHaveInlineComplement =
    !startsWithHighwayCode &&
    segment === street &&
    street !== address &&
    beforeMarker === name &&
    (!hasSeparateNumber || separateNumber !== undefined);
  let streetTokens = beforeMarker;

  // The numeric check already handles the number in a leading highway code.
  if (startsWithHighwayCode) {
    streetTokens = name.slice(0, 1);
  } else if (!flat && !hasSeparateNumber) {
    // An inline house number can end the street segment. Keep digits inside a name.
    streetTokens = withoutTrailingNumber(beforeMarker);
  }

  return {
    canHaveInlineComplement,
    flat,
    houseNumber:
      separateNumber ??
      (canHaveInlineComplement && streetTokens !== name
        ? name.at(-1)
        : undefined),
    remainder: streetNameAddressTokens(
      address,
      leadingTypes,
      street !== address,
      hasSeparateNumber,
    )
      .slice(streetTokens.length)
      .join(' '),
    separateNumber,
    standaloneType:
      tokens.length === 1 && leadingTypes === 1 ? firstWord : undefined,
    streetType: leadingTypes === 1 ? firstWord : undefined,
    tokens: streetTokens,
  };
};

// A number followed by words can belong to the street name. Check the other address's house number first.
const withoutInlineAddressComplement = (
  { canHaveInlineComplement, separateNumber, tokens }: StreetNameSegment,
  other: StreetNameSegment,
): string[] => {
  const { houseNumber } = other;

  if (
    !canHaveInlineComplement ||
    houseNumber === undefined ||
    (separateNumber !== undefined &&
      !numericTokensMatch([separateNumber], [houseNumber]))
  ) {
    return tokens;
  }

  const otherStreetNumbers = extractNumericTokens(other.tokens);
  const numberIndex = tokens.findIndex((token, index) => {
    if (
      index === 0 ||
      index === tokens.length - 1 ||
      !isNumericToken(token) ||
      !numericTokensMatch([token], [houseNumber])
    ) {
      return false;
    }

    // An earlier unmatched number may be a different house number.
    const streetNumbers = extractNumericTokens(tokens.slice(0, index));

    return (
      streetNumbers.length === otherStreetNumbers.length &&
      numericTokensMatch(streetNumbers, otherStreetNumbers)
    );
  });

  return numberIndex === -1 ? tokens : tokens.slice(0, numberIndex);
};

// A comma can move locality or complement words between the name and the rest of the address.
const nameIncludesAddressRemainder = (
  longer: StreetNameSegment,
  shorter: StreetNameSegment,
  threshold: number,
): boolean => {
  if (longer.tokens.length <= shorter.tokens.length) {
    return false;
  }

  const [number = '', ...locality] = shorter.remainder.split(' ');

  if (
    !shorter.tokens.every((token, index) => token === longer.tokens.at(index))
  ) {
    const numberIndex = longer.tokens.length - locality.length - 1;

    return (
      longer.flat &&
      numberIndex > 0 &&
      locality.length > 0 &&
      shorter.separateNumber === number &&
      longer.tokens.at(numberIndex) === number &&
      longer.tokens.slice(numberIndex + 1).join(' ') === locality.join(' ') &&
      streetNameTokensMatch(
        longer.tokens.slice(0, numberIndex),
        shorter.tokens,
        threshold,
      )
    );
  }

  const extraTokens = longer.tokens.slice(shorter.tokens.length);
  const [inlineNumber = '', ...afterInlineNumber] = extraTokens;

  // The shorter address delimits the house number. Use the same OCR tolerance as the numeric check.
  if (
    longer.flat &&
    isNumericToken(number) &&
    isNumericToken(inlineNumber) &&
    numericTokensMatch([number], [inlineNumber])
  ) {
    extraTokens[0] = number;
  }

  const extra = extraTokens.join(' ');
  const remainder = ` ${shorter.remainder} `;

  if (remainder.includes(` ${extra} `)) {
    return true;
  }

  if (!longer.flat) {
    return false;
  }

  if (` ${extra} `.startsWith(remainder)) {
    return true;
  }

  if (!isNumericToken(inlineNumber)) {
    return false;
  }

  const flatLocality = withoutTrailingStateCode(afterInlineNumber).join(' ');

  if (isNumericToken(number)) {
    const city = withoutTrailingStateCode(locality).join(' ');

    return (
      city !== '' &&
      numericTokensMatch([number], [inlineNumber]) &&
      (` ${flatLocality}`.endsWith(` ${city}`) ||
        (afterInlineNumber[0] === 'bairro' &&
          ` ${flatLocality} `.includes(` ${city} `)))
    );
  }

  // A missing house number is compatible when the remaining locality is the same.
  if (shorter.remainder !== '') {
    return (
      flatLocality === withoutTrailingStateCode([number, ...locality]).join(' ')
    );
  }

  return (
    afterInlineNumber.length === 0 &&
    shorter.tokens.some(
      (token) => token.length >= 3 && !isNumericToken(token),
    ) &&
    !shorter.tokens.some((token) => isNumericToken(token))
  );
};

// Both fields may place the same number and complement before the first comma.
const addsInlineComplementLabel = (
  longer: StreetNameSegment,
  shorter: StreetNameSegment,
): boolean => {
  if (
    !longer.canHaveInlineComplement ||
    !shorter.canHaveInlineComplement ||
    longer.tokens.length !== shorter.tokens.length + 1
  ) {
    return false;
  }

  const label = longer.tokens.findIndex(
    (token, index) =>
      token === 'complemento' &&
      index > 1 &&
      isNumericToken(longer.tokens[index - 1]!),
  );

  return (
    label !== -1 &&
    label < longer.tokens.length - 1 &&
    shorter.tokens.every(
      (token, index) =>
        token === longer.tokens[index < label ? index : index + 1],
    )
  );
};

const nameStartsWithOtherType = (
  explicit: StreetNameSegment,
  ambiguous: StreetNameSegment,
): boolean =>
  explicit.streetType !== undefined &&
  ambiguous.streetType === explicit.tokens[0] &&
  explicit.tokens.length === ambiguous.tokens.length + 1 &&
  ambiguous.tokens.every(
    (token, index) => token === explicit.tokens[index + 1],
  );

const matchStreetInitials = (first: string[], second: string[]): boolean =>
  first.length === second.length &&
  first.some(
    (token, index) => token.length > 1 && token === second.at(index),
  ) &&
  first.every((token, index) => {
    const otherToken = second.at(index)!;

    return (
      token === otherToken ||
      (token.length === 1 && isTokenMatch(token, otherToken)) ||
      (otherToken.length === 1 && isTokenMatch(otherToken, token))
    );
  });

const streetNameTokensMatch = (
  tokensA: string[],
  tokensB: string[],
  threshold: number,
): boolean => {
  const wordsA = tokensA.filter((token) => !STREET_NAME_CONNECTORS.has(token));
  const wordsB = tokensB.filter((token) => !STREET_NAME_CONNECTORS.has(token));

  return (
    wordsA.length > 0 &&
    wordsB.length > 0 &&
    (diceCoefficient(wordsA.join(' '), wordsB.join(' ')) >= threshold ||
      matchStreetInitials(wordsA, wordsB))
  );
};

const streetNamesMatchWithoutComplements = (
  first: StreetNameSegment,
  second: StreetNameSegment,
  threshold: number,
): boolean => {
  const trimmedA = withoutInlineAddressComplement(first, second);
  const trimmedB = withoutInlineAddressComplement(second, first);

  return (
    (trimmedA !== first.tokens || trimmedB !== second.tokens) &&
    streetNameTokensMatch(trimmedA, trimmedB, threshold)
  );
};

const flatStreetNamesMatch = (
  first: string[],
  second: string[],
  threshold: number,
): boolean => {
  const tokensA = withoutTrailingStateCode(first);
  const tokensB = withoutTrailingStateCode(second);

  // On a name-only line, keep the full-word anchors needed to match initials.
  if (
    tokensA === first &&
    tokensB === second &&
    !tokensA.some((token) => isNumericToken(token)) &&
    !tokensB.some((token) => isNumericToken(token)) &&
    matchStreetInitials(tokensA, tokensB)
  ) {
    return true;
  }

  let tail = 0;

  while (
    tokensA.length - tail > 1 &&
    tokensB.length - tail > 1 &&
    tokensA.at(-1 - tail) === tokensB.at(-1 - tail)
  ) {
    tail++;

    // The shared house number ends the locality, leaving name anchors intact.
    if (tail > 1 && isNumericToken(tokensA.at(-tail)!)) {
      break;
    }
  }

  return tail > 1
    ? streetNameTokensMatch(
        withoutTrailingNumber(tokensA.slice(0, -tail)),
        withoutTrailingNumber(tokensB.slice(0, -tail)),
        threshold,
      )
    : streetNameTokensMatch(tokensA, tokensB, threshold);
};

const streetNamesMatch = (
  a: string,
  b: string,
  comparedKilometers: boolean,
  sameNormalizedAddress: boolean,
  threshold: number,
): boolean => {
  const first = streetNameOf(a);
  const second = streetNameOf(b);

  if (first.tokens.length === 0 || second.tokens.length === 0) {
    // A word used as a type can also be the entire name, as in "Ladeira".
    const firstName = first.standaloneType ?? first.tokens.join(' ');
    const secondName = second.standaloneType ?? second.tokens.join(' ');

    return (
      (comparedKilometers && first.tokens.length === second.tokens.length) ||
      (firstName !== '' && firstName === secondName)
    );
  }

  if (
    sameNormalizedAddress ||
    nameStartsWithOtherType(first, second) ||
    nameStartsWithOtherType(second, first) ||
    addsInlineComplementLabel(first, second) ||
    addsInlineComplementLabel(second, first) ||
    nameIncludesAddressRemainder(first, second, threshold) ||
    nameIncludesAddressRemainder(second, first, threshold)
  ) {
    return true;
  }

  return (
    (first.flat && second.flat
      ? flatStreetNamesMatch(first.tokens, second.tokens, threshold)
      : streetNameTokensMatch(first.tokens, second.tokens, threshold)) ||
    streetNamesMatchWithoutComplements(first, second, threshold)
  );
};

// A document often omits the street type: drop it when the other side names no type and starts the same street name.
const dropUnmatchedStreetType = (
  tokensA: string[],
  tokensB: string[],
  streetA: string[],
  streetB: string[],
): void => {
  if (canDropStreetType(tokensA, tokensB, streetB)) {
    tokensA.shift();
  } else if (canDropStreetType(tokensB, tokensA, streetA)) {
    tokensB.shift();
  }
};

// Swapping "rua" for "avenida" is a clerical slip: when both sides lead with different street types, neither counts.
const dropConflictingStreetTypes = (
  tokensA: string[],
  tokensB: string[],
): void => {
  if (
    tokensA[0] !== tokensB[0] &&
    STREET_TYPES.has(tokensA[0]!) &&
    STREET_TYPES.has(tokensB[0]!)
  ) {
    tokensA.shift();
    tokensB.shift();
  }
};

// With a km marker on either side, a leading "rua", "estrada" or "rodovia" names the same road.
const alignHighwayStreetTypes = (
  tokensA: string[],
  tokensB: string[],
): void => {
  if (
    tokensA[0] !== tokensB[0] &&
    HIGHWAY_STREET_TYPES.has(tokensA[0]!) &&
    HIGHWAY_STREET_TYPES.has(tokensB[0]!)
  ) {
    tokensA[0] = 'rodovia';
    tokensB[0] = 'rodovia';
  }
};

const SPLIT_KILOMETER_FRACTION_PATTERN =
  /(?<![\p{L}_])(km\.?\s*\d+)\s+(\d{1,3})(?![\p{L}\p{N}])/giu;

const withoutHighwayCodes = (value: string): string =>
  value.replaceAll(HIGHWAY_CODE_PATTERN, (code: string, prefix: string) =>
    BRAZILIAN_HIGHWAY_PREFIXES.has(prefix.toUpperCase()) ? ' ' : code,
  );

const isHighwayCodeOptional = (streetType: string, other: string): boolean =>
  HIGHWAY_CODE_STREET_TYPES.has(streetType) &&
  numbersOutsideKilometerMarkers(other).length === 0;

const LEADING_HIGHWAY_TYPE_PATTERN = /^(?:estrada|est\.?|rodovia|rod\.?)\s+/i;
const HIGHWAY_CODE_DIGITS_PATTERN = /^\d{2,3}(?![\p{L}\p{N}])/u;

const withoutOptionalHighwayCode = (
  value: string,
  other: string,
  comparedKilometers: boolean,
  ignoreCode: boolean,
): string => {
  const trimmed = value.trimStart();
  const type = LEADING_HIGHWAY_TYPE_PATTERN.exec(trimmed)?.[0] ?? '';
  const street = trimmed.slice(type.length);
  const prefix = street.slice(0, 2).toUpperCase();
  const afterPrefix = street
    .slice(2)
    .trimStart()
    .replace(/^-/u, '')
    .trimStart();
  const digits = HIGHWAY_CODE_DIGITS_PATTERN.exec(afterPrefix)?.[0];

  if (
    !comparedKilometers ||
    !BRAZILIAN_HIGHWAY_PREFIXES.has(prefix) ||
    digits === undefined
  ) {
    return ignoreCode ? withoutHighwayCodes(value) : value;
  }

  const rest = afterPrefix.slice(digits.length);

  if (ignoreCode) {
    return withoutHighwayCodes(type + rest);
  }

  // An untyped code can name the whole street when the peer has only a road type and kilometre.
  const [otherType = '', marker = ''] = normalizeAddress(other).split(' ');

  return type === '' &&
    /^km\b/i.test(rest.trimStart().replace(/^,/, '').trimStart()) &&
    HIGHWAY_CODE_STREET_TYPES.has(otherType) &&
    marker === 'km' &&
    numbersOutsideKilometerMarkers(other).length === 0
    ? rest
    : value;
};

const withoutTypeBeforeKilometer = (value: string): string =>
  normalizeAddress(value).replace(/^(?:estrada|rodovia) (?=km\b)/, '');

const sameKilometerAddressWithoutCode = (
  a: string,
  b: string,
  highwayA: string,
  highwayB: string,
): boolean =>
  (highwayA !== a || highwayB !== b) &&
  withoutTypeBeforeKilometer(highwayA) === withoutTypeBeforeKilometer(highwayB);

const addressNumericTokens = (
  value: string,
  comparedKilometers: boolean,
  ignoreHighwayCode: boolean,
): string[] => {
  const source = comparedKilometers
    ? withoutKilometerDistances(value)
    : joinMeterOffsets(value);

  return extractNumericTokens(
    normalizeAddress(
      ignoreHighwayCode ? withoutHighwayCodes(source) : source,
    ).split(' '),
  );
};

// OCR can drop the comma of "km 26,4" and print "km 26 4"; it is read as a fraction only when the other side's marker says so.
const joinSplitKilometerFraction = (value: string, other: string): string => {
  const joined = value.replaceAll(SPLIT_KILOMETER_FRACTION_PATTERN, '$1,$2');

  if (joined === value) {
    return value;
  }

  const candidate = normalizeKilometerMarkers(joined);
  const target = normalizeKilometerMarkers(other);
  const availableNumbers = numbersOutsideKilometerMarkers(joined);
  // The digit may be a street number: joining must not hide one the other side contradicts.
  // Each number is consumed once, so a highway code cannot also stand in for a street number.
  const contradictsOtherNumber = numbersOutsideKilometerMarkers(other).some(
    (number_) => {
      if (number_ === '0') {
        return false;
      }

      const index = availableNumbers.indexOf(number_);

      if (index === -1) {
        return true;
      }

      availableNumbers.splice(index, 1);

      return false;
    },
  );

  return !candidate.invalid &&
    !contradictsOtherNumber &&
    candidate.distances.length > 0 &&
    candidate.distances.join(' ') === target.distances.join(' ')
    ? joined
    : value;
};

const OCR_LOOKALIKE_WORD_PATTERN = /\p{L}{3,}/gu;

/**
 * Folds the letters OCR reads interchangeably (capital "I", lowercase "l") into one,
 * in words of three letters or more so state codes and abbreviations are untouched.
 */
export const foldOcrLookalikes = (value: string): string =>
  value.replaceAll(OCR_LOOKALIKE_WORD_PATTERN, (word) =>
    word.replaceAll(/[Il]/g, 'i'),
  );

const foldAddressOcrLookalikes = (value: string): string => {
  const [leadingWord = ''] = /^\s*\p{L}+/u.exec(value) ?? [];
  const word = aggressiveNormalize(leadingWord);
  const streetType = BRAZILIAN_ADDRESS_ABBREVIATIONS.get(word) ?? word;

  return STREET_TYPES_FOR_NAME.has(streetType)
    ? leadingWord + foldOcrLookalikes(value.slice(leadingWord.length))
    : foldOcrLookalikes(value);
};

const matchAddresses = (
  a: string,
  b: string,
  threshold: number,
): { isMatch: boolean; score: number } => {
  const kilometersA = normalizeKilometerMarkers(a);
  const kilometersB = normalizeKilometerMarkers(b);
  const kilometersMatch =
    !kilometersA.invalid &&
    !kilometersB.invalid &&
    kilometerMarkersMatch(kilometersA, kilometersB);
  const hasKilometerMarker =
    kilometersA.distances.length > 0 || kilometersB.distances.length > 0;
  // A stretch's distances are compared as markers, so its km numbers must not count as missing words.
  const comparedKilometers =
    kilometersA.distances.length > 0 && kilometersB.distances.length > 0;
  const comparedCompactStretch =
    kilometersMatch &&
    kilometersA.hasCompactStretch &&
    kilometersB.hasCompactStretch;
  const comparedStretch =
    comparedKilometers &&
    (kilometersA.isRange || kilometersB.isRange || comparedCompactStretch);
  const tokensOf = (value: string): string[] =>
    normalizeAddress(
      comparedStretch ? withoutKilometerDistances(value) : value,
    ).split(' ');
  const tokensA = tokensOf(a);
  const tokensB = tokensOf(b);
  const ignoreHighwayCodeA = isHighwayCodeOptional(tokensA[0]!, b);
  const ignoreHighwayCodeB = isHighwayCodeOptional(tokensB[0]!, a);

  if (hasKilometerMarker) {
    alignHighwayStreetTypes(tokensA, tokensB);
  }

  dropUnmatchedStreetType(
    tokensA,
    tokensB,
    streetSegmentTokens(a),
    streetSegmentTokens(b),
  );
  dropConflictingStreetTypes(tokensA, tokensB);

  const normalizedA = tokensA.join(' ');
  const normalizedB = tokensB.join(' ');
  const score = diceCoefficient(normalizedA, normalizedB);

  // Kilometer distances cannot use the street-number OCR repetition tolerance.
  if (!kilometersMatch) {
    return { isMatch: false, score };
  }

  // Markers on both sides were compared above; their digits must not stand in for street numbers.
  // On a rodovia or estrada, a highway code ("SP-65") is not a street number when the other side has none besides its km marker.
  const numsA = addressNumericTokens(a, comparedKilometers, ignoreHighwayCodeA);
  const numsB = addressNumericTokens(b, comparedKilometers, ignoreHighwayCodeB);
  const [shorterNums, longerNums] =
    numsA.length <= numsB.length ? [numsA, numsB] : [numsB, numsA];

  if (shorterNums.length > 0 && !numericTokensMatch(shorterNums, longerNums)) {
    return { isMatch: false, score };
  }

  const highwayA = withoutOptionalHighwayCode(
    a,
    b,
    comparedKilometers,
    ignoreHighwayCodeA,
  );
  const highwayB = withoutOptionalHighwayCode(
    b,
    a,
    comparedKilometers,
    ignoreHighwayCodeB,
  );

  if (
    !streetNamesMatch(
      highwayA,
      highwayB,
      comparedKilometers,
      normalizedA === normalizedB,
      threshold,
    )
  ) {
    return { isMatch: false, score };
  }

  if (
    score >= threshold ||
    (comparedKilometers &&
      sameKilometerAddressWithoutCode(a, b, highwayA, highwayB))
  ) {
    return { isMatch: true, score };
  }

  const [shorter, longer] =
    tokensA.length <= tokensB.length ? [tokensA, tokensB] : [tokensB, tokensA];

  if (fuzzyTokenSubset(shorter, longer)) {
    return { isMatch: true, score };
  }

  return { isMatch: false, score };
};

/**
 * Checks whether two addresses match using address-specific normalization
 * (abbreviation expansion + OCR dedup) followed by Dice coefficient and
 * token subset matching. A match also needs street-name agreement and
 * compatible numeric tokens (street numbers and kilometer markers).
 * The returned score measures the whole address even when a separate check rejects it.
 * A pair that fails is retried once with OCR I/l look-alikes folded, so the
 * swap is tolerated only when every other part still matches.
 */
export const isAddressMatch = (
  a: string,
  b: string,
  threshold = DEFAULT_NAME_MATCH_THRESHOLD,
): { isMatch: boolean; score: number } => {
  const joinedA = joinNumberFieldKilometer(a, b);
  const joinedB = joinNumberFieldKilometer(b, a);
  const first = joinSplitKilometerFraction(joinedA, joinedB);
  const second = joinSplitKilometerFraction(joinedB, joinedA);
  const direct = matchAddresses(first, second, threshold);

  if (direct.isMatch) {
    return direct;
  }

  const folded = matchAddresses(
    foldAddressOcrLookalikes(first),
    foldAddressOcrLookalikes(second),
    threshold,
  );

  return folded.isMatch ? folded : direct;
};

/**
 * Normalizes a vehicle license plate by removing dashes, spaces, and uppercasing.
 */
export const normalizeVehiclePlate = (plate: string): string =>
  plate.replaceAll(/[-\s]/g, '').toUpperCase();

const PLATE_SHAPE = /^[A-Z]{3}\d[A-Z0-9]\d{2}$/;
const MERCOSUL_DIGIT_LETTERS = 'ABCDEFGHIJ';

const toOldFormatPlate = (plate: string): string =>
  plate.replace(
    /^(.{4})([A-J])/,
    (_match, prefix: string, letter: string) =>
      `${prefix}${MERCOSUL_DIGIT_LETTERS.indexOf(letter)}`,
  );

/**
 * True when both plates are the same vehicle written in the old format and in
 * the Mercosul format, whose 5th character maps letters A-J to digits 0-9.
 */
export const isMercosulEquivalentPlate = (
  plateA: string,
  plateB: string,
): boolean => {
  const a = normalizeVehiclePlate(plateA);
  const b = normalizeVehiclePlate(plateB);

  return (
    PLATE_SHAPE.test(a) &&
    PLATE_SHAPE.test(b) &&
    toOldFormatPlate(a) === toOldFormatPlate(b)
  );
};

const OCR_CONFUSABLE_PAIRS: ReadonlySet<string> = new Set([
  '0D',
  '0O',
  '1I',
  '2Z',
  '5S',
  '6G',
  '8B',
  '/I',
  'B8',
  'D0',
  'G6',
  'I1',
  'I/',
  'O0',
  'S5',
  'Z2',
]);

const GRAMMAR_BREAKING_GLYPH_READINGS: ReadonlyArray<
  readonly [read: string, glyph: string]
> = [
  ['.1', 'J'],
  ['A', '4'],
];

// Only a reading the plate grammar rejects is repaired, so a valid plate that differs still mismatches
const isGlyphMisreadOf = (misread: string, plate: string): boolean =>
  !PLATE_SHAPE.test(misread) &&
  PLATE_SHAPE.test(plate) &&
  GRAMMAR_BREAKING_GLYPH_READINGS.some(([read, glyph]) =>
    [...misread].some(
      (_char, index) =>
        misread.startsWith(read, index) &&
        `${misread.slice(0, index)}${glyph}${misread.slice(index + read.length)}` ===
          plate,
    ),
  );

export const isOcrPlausiblePlateMatch = (
  plateA: string,
  plateB: string,
): boolean => {
  const a = normalizeVehiclePlate(plateA);
  const b = normalizeVehiclePlate(plateB);

  if (
    a === b ||
    isMercosulEquivalentPlate(a, b) ||
    isGlyphMisreadOf(a, b) ||
    isGlyphMisreadOf(b, a)
  ) {
    return true;
  }

  if (a.length !== b.length) {
    return false;
  }

  let diffCount = 0;
  let isOcrDiff = true;

  for (const [index, charA] of [...a].entries()) {
    const charB = b[index];

    if (charA !== charB) {
      diffCount++;

      if (diffCount > 1) {
        return false;
      }

      if (!OCR_CONFUSABLE_PAIRS.has(`${charA}${charB}`)) {
        isOcrDiff = false;
      }
    }
  }

  return diffCount === 1 && isOcrDiff;
};

const BRAZILIAN_DATE_FORMATS = ['dd/MM/yyyy', 'dd-MM-yyyy'];

/**
 * Parses a date string (DD/MM/YYYY Brazilian format or ISO) to YYYY-MM-DD.
 * Returns undefined if unparseable.
 */
export const normalizeDateToISO = (value: string): string | undefined => {
  const trimmed = value.trim();

  // Try ISO format first (YYYY-MM-DD or ISO datetime)
  const isoDate = parseISO(trimmed);

  if (!Number.isNaN(isoDate.getTime())) {
    return format(isoDate, 'yyyy-MM-dd');
  }

  // Try Brazilian date formats
  for (const formatString of BRAZILIAN_DATE_FORMATS) {
    const parsed = parse(trimmed, formatString, new Date());

    if (!Number.isNaN(parsed.getTime())) {
      return format(parsed, 'yyyy-MM-dd');
    }
  }

  return undefined;
};

/**
 * Computes the signed difference in days (dateA minus dateB) between two date strings.
 * Accepts any format supported by normalizeDateToISO.
 * Returns undefined if either date is unparseable.
 */
export const dateDifferenceInDays = (
  dateA: string,
  dateB: string,
): number | undefined => {
  const isoA = normalizeDateToISO(dateA);
  const isoB = normalizeDateToISO(dateB);

  if (!isoA || !isoB) {
    return undefined;
  }

  return differenceInDays(parseISO(isoA), parseISO(isoB));
};
