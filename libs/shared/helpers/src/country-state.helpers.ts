import { isNonEmptyString } from './string.helpers';

const BRAZIL_COUNTRY_CODE = 'BR';

const BRAZILIAN_STATES: ReadonlyArray<readonly [code: string, name: string]> = [
  ['AC', 'Acre'],
  ['AL', 'Alagoas'],
  ['AM', 'Amazonas'],
  ['AP', 'Amapá'],
  ['BA', 'Bahia'],
  ['CE', 'Ceará'],
  ['DF', 'Distrito Federal'],
  ['ES', 'Espírito Santo'],
  ['GO', 'Goiás'],
  ['MA', 'Maranhão'],
  ['MG', 'Minas Gerais'],
  ['MS', 'Mato Grosso do Sul'],
  ['MT', 'Mato Grosso'],
  ['PA', 'Pará'],
  ['PB', 'Paraíba'],
  ['PE', 'Pernambuco'],
  ['PI', 'Piauí'],
  ['PR', 'Paraná'],
  ['RJ', 'Rio de Janeiro'],
  ['RN', 'Rio Grande do Norte'],
  ['RO', 'Rondônia'],
  ['RR', 'Roraima'],
  ['RS', 'Rio Grande do Sul'],
  ['SC', 'Santa Catarina'],
  ['SE', 'Sergipe'],
  ['SP', 'São Paulo'],
  ['TO', 'Tocantins'],
];

/**
 * Folds case, accents and whitespace only. Punctuation is kept on purpose so
 * that an unrecognized state never matches a different value by accident.
 */
const foldStateText = (value: string): string =>
  value
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036F]/g, '')
    .toLowerCase()
    .replaceAll(/\s+/g, ' ')
    .trim();

const BRAZILIAN_STATE_CODE_BY_FOLDED_SPELLING = new Map<string, string>(
  BRAZILIAN_STATES.flatMap(([code, name]) => [
    [foldStateText(code), code],
    [foldStateText(`${BRAZIL_COUNTRY_CODE}-${code}`), code],
    [foldStateText(name), code],
  ]),
);

/**
 * Resolves a Brazilian state written as its two-letter code, its ISO 3166-2
 * code or its name (any case, with or without accents) to the two-letter code.
 */
export const resolveBrazilianStateCode = (value: string): string | undefined =>
  BRAZILIAN_STATE_CODE_BY_FOLDED_SPELLING.get(foldStateText(value));

/**
 * Tells whether two state values of the same country name one state.
 *
 * For Brazil, the two-letter code, the ISO 3166-2 code and the name resolve to
 * one state. Any other value, and any value of another country, compares
 * ignoring only case, accents and surrounding or repeated whitespace. A blank
 * side keeps the strict comparison.
 */
export const isSameCountryState = (
  countryCode: string,
  stateA: string,
  stateB: string,
): boolean => {
  if (!isNonEmptyString(stateA) || !isNonEmptyString(stateB)) {
    return stateA === stateB;
  }

  if (countryCode.trim().toUpperCase() === BRAZIL_COUNTRY_CODE) {
    const codeA = resolveBrazilianStateCode(stateA);
    const codeB = resolveBrazilianStateCode(stateB);

    if (codeA !== undefined || codeB !== undefined) {
      return codeA === codeB;
    }
  }

  return foldStateText(stateA) === foldStateText(stateB);
};
