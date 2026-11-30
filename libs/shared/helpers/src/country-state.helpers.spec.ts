import { isSameCountryState } from './country-state.helpers';

describe('isSameCountryState', () => {
  describe('for Brazil', () => {
    it.each([
      ['RS', 'Rio Grande do Sul'],
      ['Rio Grande do Sul', 'RS'],
      ['BR-RS', 'RS'],
      ['br-rs', 'Rio Grande do Sul'],
      ['SP', 'São Paulo'],
      ['SP', 'sao paulo'],
      ['SÃO PAULO', 'são paulo'],
      ['  RS  ', 'rs'],
      ['Rio  Grande   do Sul', ' rio grande do sul '],
      ['DF', 'Distrito Federal'],
    ])('treats %j and %j as the same state', (stateA, stateB) => {
      expect(isSameCountryState('BR', stateA, stateB)).toBe(true);
    });

    it.each([
      ['RS', 'SC'],
      ['RS', 'Santa Catarina'],
      ['BR-RS', 'BR-SC'],
      ['Rio Grande do Sul', 'Rio Grande do Norte'],
      ['Mato Grosso', 'Mato Grosso do Sul'],
    ])('treats %j and %j as different states', (stateA, stateB) => {
      expect(isSameCountryState('BR', stateA, stateB)).toBe(false);
    });

    it('resolves states whatever the case of the country code', () => {
      expect(isSameCountryState(' br ', 'RS', 'Rio Grande do Sul')).toBe(true);
    });

    it('treats an unrecognized value as equal only to the same text', () => {
      expect(isSameCountryState('BR', 'Unknown State', 'unknown  state')).toBe(
        true,
      );
      expect(isSameCountryState('BR', 'Unknown State', 'Other State')).toBe(
        false,
      );
    });

    it('never treats an unrecognized value as a recognized state', () => {
      expect(isSameCountryState('BR', 'Rio Grande', 'RS')).toBe(false);
      expect(isSameCountryState('BR', 'R.S.', 'RS')).toBe(false);
    });
  });

  describe('for other countries', () => {
    it('ignores case, accents and whitespace', () => {
      expect(isSameCountryState('XX', ' Région  Nord ', 'region nord')).toBe(
        true,
      );
    });

    it('does not resolve Brazilian state codes', () => {
      expect(isSameCountryState('XX', 'RS', 'Rio Grande do Sul')).toBe(false);
    });

    it('keeps different values different', () => {
      expect(isSameCountryState('XX', 'Norte', 'Sul')).toBe(false);
    });
  });

  describe('with a blank side', () => {
    it.each([
      ['', ''],
      ['', '   '],
      ['', 'RS'],
      ['   ', 'RS'],
    ])('compares %j and %j strictly', (stateA, stateB) => {
      expect(isSameCountryState('BR', stateA, stateB)).toBe(stateA === stateB);
    });
  });
});
