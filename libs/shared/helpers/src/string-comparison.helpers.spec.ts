import {
  aggressiveNormalize,
  dateDifferenceInDays,
  DEFAULT_NAME_MATCH_THRESHOLD,
  diceCoefficient,
  isAddressMatch,
  isMercosulEquivalentPlate,
  isNameMatch,
  isOcrPlausiblePlateMatch,
  normalizeAddress,
  normalizeDateToISO,
  normalizeVehiclePlate,
} from './string-comparison.helpers';

describe('string-comparison.helpers', () => {
  describe('aggressiveNormalize', () => {
    it('should strip accents and diacritics', () => {
      expect(aggressiveNormalize('São Paulo')).toBe('sao paulo');
      expect(aggressiveNormalize('résumé')).toBe('resume');
      expect(aggressiveNormalize('Ação')).toBe('acao');
    });

    it('should lowercase and remove punctuation', () => {
      expect(aggressiveNormalize('HELLO, WORLD!')).toBe('hello world');
      expect(aggressiveNormalize('Company S.A.')).toBe('company sa');
    });

    it('should collapse whitespace', () => {
      expect(aggressiveNormalize('  hello   world  ')).toBe('hello world');
    });

    it('should split letter-digit boundaries', () => {
      expect(aggressiveNormalize('Bellegard,400')).toBe('bellegard 400');
      expect(aggressiveNormalize('ABC123')).toBe('abc 123');
      expect(aggressiveNormalize('123ABC')).toBe('123 abc');
      expect(aggressiveNormalize('test42value')).toBe('test 42 value');
    });

    it('should handle empty string', () => {
      expect(aggressiveNormalize('')).toBe('');
    });
  });

  describe('diceCoefficient', () => {
    it('should return 1 for identical strings', () => {
      expect(diceCoefficient('hello', 'hello')).toBe(1);
    });

    it('should return 0 for completely different strings', () => {
      expect(diceCoefficient('abc', 'xyz')).toBe(0);
    });

    it('should return 0 for strings shorter than 2 characters', () => {
      expect(diceCoefficient('a', 'b')).toBe(0);
      expect(diceCoefficient('', '')).toBe(1); // identical empty strings
    });

    it('should return a score between 0 and 1 for similar strings', () => {
      const score = diceCoefficient('night', 'nacht');

      expect(score).toBeGreaterThan(0);
      expect(score).toBeLessThan(1);
    });

    it('should return high score for very similar strings', () => {
      const score = diceCoefficient(
        'reciclagem verde ltda',
        'reciclagem verde ltda me',
      );

      expect(score).toBeGreaterThan(0.8);
    });
  });

  describe('isNameMatch', () => {
    it('should match identical names', () => {
      const result = isNameMatch('Company ABC', 'Company ABC');

      expect(result.isMatch).toBe(true);
      expect(result.score).toBe(1);
    });

    it('should match names with different casing and accents', () => {
      const result = isNameMatch(
        'RECICLAGEM VERDE LTDA',
        'Reciclagem Verde Ltda',
      );

      expect(result.isMatch).toBe(true);
    });

    it('should match names with minor differences above threshold', () => {
      const result = isNameMatch(
        'Reciclagem Verde Ltda',
        'Reciclagem Verde Ltda ME',
      );

      expect(result.isMatch).toBe(true);
      expect(result.score).toBeGreaterThan(0.6);
    });

    it('should not match completely different names', () => {
      const result = isNameMatch('Company A', 'Totally Different');

      expect(result.isMatch).toBe(false);
    });

    it('should respect custom threshold', () => {
      const result = isNameMatch('abc', 'abd', 0.9);

      expect(result.isMatch).toBe(false);
    });

    it('should not match when names differ only by extra business-type words and token subset is disabled', () => {
      const result = isNameMatch(
        'VERDE CAMPO DO BRASIL INDUSTRIA E COMERCIO LTDA',
        'VERDE CAMPO DO BRASIL LTDA',
      );

      expect(result.isMatch).toBe(false);
      expect(result.score).toBeGreaterThan(0.5);
      expect(result.score).toBeLessThan(DEFAULT_NAME_MATCH_THRESHOLD);
    });

    describe('with token subset enabled', () => {
      it('should match when one name has extra business-type words not present in the other', () => {
        const result = isNameMatch(
          'VERDE CAMPO DO BRASIL INDUSTRIA E COMERCIO LTDA',
          'VERDE CAMPO DO BRASIL LTDA',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(true);
      });

      it('should match when one name uses single-letter abbreviations for middle words', () => {
        const result = isNameMatch(
          'LEDA A B SHINE',
          'LEDA ABRACADABRA BAKED SHINE',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(true);
      });

      it('should match when abbreviated name uses dots that get stripped on normalization', () => {
        const result = isNameMatch(
          'LEDA A. B. SHINE',
          'LEDA ABRACADABRA BAKED SHINE',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(true);
      });

      it('should not treat single-digit tokens as prefixes (e.g. 1 should not match 10)', () => {
        const result = isNameMatch(
          'EMPRESA 1 LTDA',
          'EMPRESA 10 COMERCIO LTDA',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(false);
      });

      it('should match regardless of which argument has the extra words', () => {
        const result = isNameMatch(
          'VERDE CAMPO DO BRASIL LTDA',
          'VERDE CAMPO DO BRASIL INDUSTRIA E COMERCIO LTDA',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(true);
      });

      it('should not match when the shorter name has fewer than 2 meaningful tokens', () => {
        const result = isNameMatch(
          'LTDA',
          'VERDE CAMPO DO BRASIL LTDA',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(false);
      });

      it('should not match completely different names', () => {
        const result = isNameMatch(
          'Company Alpha Services',
          'Totally Different Corp',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(false);
      });

      it('should match addresses with merged number and extra locality', () => {
        const result = isNameMatch(
          'Rua Exemplo,400 Bairro Centro, Cidade, SP',
          'R Exemplo, 400, Cidade, SP',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(true);
      });

      it('should match when tokens have minor spelling differences', () => {
        const result = isNameMatch(
          'Rua Flores Amarelas, 2045, Cidade, PR',
          'Rua Florez Amarellas,2045 Bairro Norte, Cidade, PR',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(true);
      });

      it('should match when one side omits a street prefix token', () => {
        const result = isNameMatch(
          'Rua Girassol Dourado, 125, Cidade, PR',
          'Girassol Douraddo, 125 Bairro Central, Cidade, PR',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(true);
      });

      it('should not tolerate numeric token mismatches even with 4+ meaningful tokens', () => {
        const result = isNameMatch(
          'ACME Ind 100 Prod Servicos',
          'ACME Ind 200 Prod Servicos Ambientais Ltda',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(false);
      });

      it('should not allow tolerance when shorter has fewer than 4 meaningful tokens', () => {
        const result = isNameMatch(
          'Rua Exemplo, Cidade',
          'Avenida Diferente, Cidade',
          DEFAULT_NAME_MATCH_THRESHOLD,
          true,
        );

        expect(result.isMatch).toBe(false);
      });
    });
  });

  describe('normalizeAddress', () => {
    it('should expand "al" to "alameda"', () => {
      expect(normalizeAddress('Al Jacaranda, 1')).toBe('alameda jacaranda 1');
    });

    it('should expand "rod" to "rodovia"', () => {
      expect(normalizeAddress('Rod Exemplo, 100')).toBe('rodovia exemplo 100');
    });

    it('should expand "av" to "avenida"', () => {
      expect(normalizeAddress('Av Brasil, 500')).toBe('avenida brasil 500');
    });

    it('should expand "r" to "rua" only as standalone token', () => {
      expect(normalizeAddress('R Exemplo, 10')).toBe('rua exemplo 10');
    });

    it('should not expand tokens that are not abbreviations', () => {
      expect(normalizeAddress('Alameda Jacaranda, 1')).toBe(
        'alameda jacaranda 1',
      );
    });

    it('should deduplicate consecutive identical tokens', () => {
      expect(normalizeAddress('KM 5 KM 5 Bairro')).toBe('km 5 bairro');
    });

    it('should deduplicate longer consecutive runs', () => {
      expect(normalizeAddress('RODOVIA PR 423KM KM 24 3 KM 24 3 JARDIM')).toBe(
        'rodovia pr 423 km 24 3 jardim',
      );
    });

    it('should handle accents and punctuation like aggressiveNormalize', () => {
      expect(normalizeAddress('Av. São Paulo, 100')).toBe(
        'avenida sao paulo 100',
      );
    });

    it('should handle empty string', () => {
      expect(normalizeAddress('')).toBe('');
    });

    it('should split digit sequences separated by punctuation', () => {
      expect(normalizeAddress('BR-116,2007 Bairro')).toBe('br 116 2007 bairro');
    });

    it.each([
      'Rua Inventada, S/N',
      'Rua Inventada, S/Nº',
      'Rua Inventada, s / n',
      'Rua Inventada, S/SN',
      'Rua Inventada, SN',
    ])('should drop the no-number marker in %s', (address) => {
      expect(normalizeAddress(address)).toBe('rua inventada');
    });

    it('should keep words that only contain sn', () => {
      expect(normalizeAddress('Rua S/Nova, Snoopy, Sn2')).toBe(
        'rua snova snoopy sn 2',
      );
    });

    it('should split route and street number joined by comma', () => {
      expect(normalizeAddress('BR-376,22591 Miringuava')).toBe(
        'br 376 22591 miringuava',
      );
    });
  });

  describe('isAddressMatch', () => {
    it('rejects different street names when only the streets are available', () => {
      expect(isAddressMatch('Rua Zunva', 'Rua Kepno').isMatch).toBe(false);
    });

    it.each([
      {
        expected: true,
        first: 'Rua Pres. Zunva, 18',
        second: 'Rua Presidente Zunva, 18',
      },
      {
        expected: true,
        first: 'R. PRES. Zunva 18',
        second: 'Rua Presidente Zunva, 18',
      },
      {
        expected: false,
        first: 'Rua Pres. Zunva, 18',
        second: 'Rua Presidente Kepno, 18',
      },
    ])(
      'compares the street name with the Pres. title in $first and $second',
      ({ expected, first, second }) => {
        const locality = 'Cidade Inventada do Vale, PR';
        const left = `${first}, ${locality}`;
        const right = `${second}, ${locality}`;

        for (const result of [
          isAddressMatch(left, right),
          isAddressMatch(right, left),
        ]) {
          expect(result.score).toBeGreaterThanOrEqual(
            DEFAULT_NAME_MATCH_THRESHOLD,
          );
          expect(result.isMatch).toBe(expected);
        }
      },
    );

    it.each([
      [
        'Rua Zunva, 123, Cidade Fictícia, SP',
        'Avenida Kepno, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia, SP',
        'Rua Kepno, 123, Cidade Fictícia, SP',
      ],
      ['Rua Zunva 123, Cidade Fictícia, SP', 'Kepno 123, Cidade Fictícia, SP'],
      ['Rua Zunva 123 Cidade Fictícia SP', 'Rua Kepno 123 Cidade Fictícia SP'],
      [
        'Rua Zunva 123 Cidade Fictícia do Vale SP',
        'Rua Kepno 123 Cidade Fictícia do Vale',
      ],
      ['Rua Zunva Cidade Fictícia SP', 'Rua Kepno Cidade Fictícia SP'],
      [
        'Rua Zunva Km 90 Cidade Fictícia SP',
        'Avenida Kepno Km 90 Cidade Fictícia SP',
      ],
      [
        'Rua Linha 5 Zunva, 123, Cidade Fictícia, SP',
        'Rua Linha 5 Kepno, 123, Cidade Fictícia, SP',
      ],
      [
        'Estrada Linha 5 Zunva, Cidade Fictícia, SP',
        'Estrada Linha 5 Kepno, Cidade Fictícia, SP',
      ],
      [
        'Rua Linha 5 Zunva 123 Cidade Fictícia SP',
        'Rua Linha 5 Kepno 123 Cidade Fictícia SP',
      ],
      [
        'Rua Linha 5 Zunva Cidade Fictícia SP',
        'Rua Linha 5 Kepno Cidade Fictícia SP',
      ],
      ['Rua, 123, Cidade Fictícia, SP', 'Avenida, 123, Cidade Fictícia, SP'],
      [
        'Ladeira Zunva, 123, Cidade Fictícia, SP',
        'Passagem Kepno, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Ladeira Zunva, 123, Cidade Fictícia, SP',
        'Rua Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia, SP',
        'Rua Zunva Kepno, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia, SP',
        'Rua Kepno, 123, Distrito Industrial das Águas, Cidade Fictícia, SP',
      ],
    ])(
      'rejects different street names despite a shared number and locality: %s and %s',
      (first, second) => {
        expect(isAddressMatch(first, second).isMatch).toBe(false);
        expect(isAddressMatch(second, first).isMatch).toBe(false);
      },
    );

    it('matches the same short street name across street types and number formatting', () => {
      const first = 'Rua Zunva 123, Cidade Fictícia, SP';
      const second = 'Avenida Zunva, 123, Cidade Fictícia, SP';

      expect(isAddressMatch(first, second).isMatch).toBe(true);
      expect(isAddressMatch(second, first).isMatch).toBe(true);
    });

    it.each([
      [
        'Rua Zunva, 123, Cidade Fictícia do Vale, SP',
        'Rua Zunva 123 Galpão, Cidade Fictícia do Vale, SP',
      ],
      [
        'Rua Zunva 123, Cidade Fictícia do Vale, SP',
        'Rua Zunva 123 Complemento Galpão Industrial, Cidade Fictícia do Vale, SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia do Vale, SP',
        'Rua Zunva 123 Galpão, 123, Cidade Fictícia do Vale, SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia do Vale, SP',
        'Rua Zunva 123 Galpão 4, Cidade Fictícia do Vale, SP',
      ],
    ])('ignores words after the house number in %s and %s', (first, second) => {
      expect([
        isAddressMatch(first, second).isMatch,
        isAddressMatch(second, first).isMatch,
      ]).toEqual([true, true]);
    });

    it.each([
      [
        'Rua Linha 5 Zunva, 123, Cidade Fictícia do Vale, SP',
        'Rua Linha 5 Kepno 123 Galpão, Cidade Fictícia do Vale, SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia do Vale, SP',
        'Rua Zunva 124 Galpão, Cidade Fictícia do Vale, SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia do Vale, SP',
        'Rua Zunva 123 Galpão, 124, Cidade Fictícia do Vale, SP',
      ],
      [
        'Rua Zunvanna Palmeiral Cedro, 123, Cidade Fictícia do Vale, SP',
        'Rua Zunvanna Palmeiral Cedro 124 Bloco 123 Anexo, Cidade Fictícia do Vale, SP',
      ],
    ])(
      'still checks the street name and house number in %s and %s',
      (first, second) => {
        expect([
          isAddressMatch(first, second).isMatch,
          isAddressMatch(second, first).isMatch,
        ]).toEqual([false, false]);
      },
    );

    it.each([
      'Rua Linha 5 Zunva, Cidade Fictícia do Vale, SP',
      'Rua da Linha 5 Zunva, Cidade Fictícia do Vale, SP',
    ])(
      'keeps a number inside the street name when it also appears as a house number in %s',
      (first) => {
        const second = 'Rua Linha 5 Zunva, 5, Cidade Fictícia do Vale, SP';

        expect([
          isAddressMatch(first, second).isMatch,
          isAddressMatch(second, first).isMatch,
        ]).toEqual([true, true]);
      },
    );

    it('does not use differing lone street types as evidence of the same name', () => {
      const first = 'Rua, 123, Cidade Fictícia, SP';
      const second = 'Avenida, 123, Cidade Fictícia, SP';

      expect(isAddressMatch(first, second).isMatch).toBe(false);
      expect(isAddressMatch(second, first).isMatch).toBe(false);
    });

    it.each([
      ['Rua Zunva', 'Avenida Zunva'],
      ['Praça da Rô', 'Praça da Rô'],
      [
        'Rua Zunva Bairro Norte, Cidade Fictícia, SP',
        'Rua Zunva, Bairro Norte, Cidade Fictícia, SP',
      ],
      [
        'Rodovia Zunva SP-99, Cidade Fictícia, SP',
        'Rodovia Zunva, Km 90, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia, SP',
        'Via Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Ladeira Zunva, 123, Cidade Fictícia, SP',
        'Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Passagem Zunva, 123, Cidade Fictícia, SP',
        'Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Ladeira, 123, Cidade Fictícia, SP',
        'R. Ladeira, 123, Cidade Fictícia, SP',
      ],
      [
        'Ladeira, 123, Cidade Fictícia, SP',
        'Ladeira, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Ladeira, 123, Cidade Fictícia, SP',
        'Ladeira, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Ladeira Zunva, 123, Cidade Fictícia, SP',
        'Ladeira Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Rodovia Via Zunva, Km 90, Cidade Fictícia, SP',
        'Via Zunva, Km 90, Cidade Fictícia, SP',
      ],
      [
        'Tv. Zunva, 123, Cidade Fictícia, SP',
        'Travessa Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua J. Zunva, 123, Cidade Fictícia, SP',
        'Rua João Zunva, 123, Cidade Fictícia, SP',
      ],
      ['Rua J. Zunva', 'Rua João Zunva'],
      ['Rua Zunvanna Norte', 'Rua Zunvana Norte'],
      [
        'R. R. Zunva, 123, Cidade Fictícia, SP',
        'Rua Roberto Zunva, 123, Cidade Fictícia, SP',
      ],
      ['Rua J. Paulo Zunva', 'Rua João Paulo Zunva'],
      ['Rua Zunva 210210', 'Rua Zunva, 210'],
      ['Rua Zunva 210', 'Rua Zunva, 210'],
      [
        'Rua Dr. Zunva, 123, Cidade Fictícia, SP',
        'Rua Doutor Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Dra. Zunva, 123, Cidade Fictícia, SP',
        'Rua Doutora Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Eng. João Zunva, 123, Cidade Fictícia, SP',
        'Rua Engenheiro João Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua das Zunvas, 123, Cidade Fictícia, SP',
        'Rua Zunvas, 123, Cidade Fictícia, SP',
      ],
      [
        'Rodovia BR-999, Km 90, Cidade Fictícia, SP',
        'Rodovia, Km 90, Cidade Fictícia, SP',
      ],
      [
        'Estrada, Km 90, Cidade Fictícia, SP',
        'Rodovia, Km 90, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunva Bairro Norte, 123, Cidade Fictícia, SP',
        'Rua Zunva, Bairro Norte, 123, Cidade Fictícia',
      ],
      ['Rua Zunva Cidade Fictícia SP', 'Rua Zunva, 123, Cidade Fictícia, SP'],
      ['Rua Zunva 123 Cidade Fictícia SP', 'Rua Zunva, 123, Cidade Fictícia'],
      [
        'Rua Zunva 123 Bairro Norte Cidade Fictícia',
        'Rua Zunva, 123, Cidade Fictícia',
      ],
      [
        'Rua Zunva 123 Bairro Norte Cidade Fictícia',
        'Rua Zunva, 123, Cidade Fictícia, SP',
      ],
    ])('accepts equivalent street names in %s and %s', (first, second) => {
      expect(isAddressMatch(first, second).isMatch).toBe(true);
      expect(isAddressMatch(second, first).isMatch).toBe(true);
    });

    it.each(['BR-999', 'BR 999', 'BR999'])(
      'matches the same kilometre with or without the highway code %s',
      (code) => {
        const address = `Rodovia ${code}, Km 90, Cidade Fictícia`;
        const sameCode = 'Rodovia BR-999, Km 90, Cidade Fictícia';
        const withoutCode = 'Rodovia, Km 90, Cidade Fictícia';
        const markerOnly = 'Km 90, Cidade Fictícia';

        for (const other of [sameCode, withoutCode, markerOnly]) {
          expect(isAddressMatch(address, other).isMatch).toBe(true);
          expect(isAddressMatch(other, address).isMatch).toBe(true);
        }
      },
    );

    it('matches a code-only highway name to a road type at the same kilometre', () => {
      expect(isAddressMatch('BR-999 Km 90', 'Rodovia Km 90').isMatch).toBe(
        true,
      );
      expect(isAddressMatch('Rodovia Km 90', 'BR-999 Km 90').isMatch).toBe(
        true,
      );
    });

    it.each([
      [
        'Rua Zunva, 123, Cidade Fictícia, SP',
        'Rua Zunva 123 Galpão Cidade Fictícia SP',
      ],
      [
        'Rua Zun nº 123 Galpão, Cidade Fictícia',
        'Rua Zun, 123, Cidade Fictícia',
      ],
      ['Rua Zun nº 123, Cidade Fictícia', 'Rua Zun, 123, Cidade Fictícia'],
      [
        'Rua Zunva número 123, Cidade Fictícia, SP',
        'Rua Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunva numero 123, Cidade Fictícia, SP',
        'Rua Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        `Rua Zunva ${'número'.normalize('NFD')} 123, Cidade Fictícia, SP`,
        'Rua Zunva, 123, Cidade Fictícia, SP',
      ],
      ['Rua N. 123 Galpão, Cidade Fictícia', 'Rua N., 123, Cidade Fictícia'],
      [
        'Rua Zunva 123 Galpão, Cidade Fictícia',
        'Rua Zunva 123 Complemento Galpão, Cidade Fictícia',
      ],
      [
        'Rua Complemento Zunva 123 Galpão, Cidade Fictícia',
        'Rua Complemento Zunva 123 Complemento Galpão, Cidade Fictícia',
      ],
      [
        'Rua Ladeira Zunva, 123, Cidade Fictícia',
        'Ladeira Zunva, 123 Bairro Norte, Cidade Fictícia',
      ],
      [
        'Rua Prof. Zunva, 123, Cidade Fictícia',
        'Rua Professor Zunva, 123, Cidade Fictícia',
      ],
      [
        'Rua Cel. Zunva, 123, Cidade Fictícia',
        'Rua Coronel Zunva, 123, Cidade Fictícia',
      ],
      [
        'Alameda Zunla, 123, Cidade Fictícia',
        'Al. ZunIa, 123, Cidade Fictícia',
      ],
      [
        'Rua Zunva 123 Bairro Norte Cidade Fictícia do Vale',
        'Rua Zunva, 123, Cidade Fictícia do Vale, AL',
      ],
      [
        'Rua Zunva 123 Bairro Norte Cidade Fictícia do Vale',
        'Rua Zunva, 123, Cidade Fictícia do Vale, BR-SP',
      ],
      [
        'Rua Zunva 123 Bairro Norte Cidade Fictícia SP Brasil',
        'Rua Zunva, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua J. Zunva 123 Cidade Fictícia SP',
        'Rua João Zunva 123 Cidade Fictícia SP',
      ],
      [
        'Rua Zunvana 123 Cidade Fictícia SP',
        'Rua Zunvanna, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunvana 123 Cidade Fictícia SP',
        'Rua das Zunvanna, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunvana 123 Cidade Fictícia SP',
        'Rua Zunvanna, número 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunva 123 Cidade Fictícia do Vale SP',
        'Rua Zunva, Cidade Fictícia do Vale, SP',
      ],
      ['Rua Zunva', 'Rua Zunva 123'],
    ])('matches equivalent address layouts in %s and %s', (first, second) => {
      expect(isAddressMatch(first, second).isMatch).toBe(true);
      expect(isAddressMatch(second, first).isMatch).toBe(true);
    });

    it.each([
      [
        'Rua Setor Número 25, 10, Cidade Fictícia, SP',
        'Rua Setor 25, 10, Cidade Fictícia, SP',
      ],
      [
        'Rua Setor Número 25, número 10, Cidade Fictícia, SP',
        'Rua Setor 25, número 10, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunvana 123 Cidade Fictícia SP',
        'Rua Kepno, 123, Cidade Fictícia, SP',
      ],
      [
        'Rua Zunvana 123 Cidade Fictícia Norte SP',
        'Rua Zunvanna, 123, Cidade Fictícia Sul, SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia, SP',
        'Rua Kepno 123 Galpão Cidade Fictícia SP',
      ],
      [
        'Rua Zunva, 123, Cidade Fictícia, SP',
        'Rua Zunva 124 Galpão Cidade Fictícia SP',
      ],
      [
        'Rua Zunva 123 Galpão, Cidade Fictícia',
        'Rua Zunva 124 Complemento Galpão, Cidade Fictícia',
      ],
      [
        'Rua Prof. Zunva, 123, Cidade Fictícia',
        'Rua Professor Kepno, 123, Cidade Fictícia',
      ],
      [
        'Rua Cel. Zunva, 123, Cidade Fictícia',
        'Rua Coronel Kepno, 123, Cidade Fictícia',
      ],
      ['Rodovia BR 999, Km 91, Cidade Fictícia', 'Km 90, Cidade Fictícia'],
      ['Rodovia BR999, Km 90, Cidade Fictícia', 'Km 90, 123, Cidade Fictícia'],
      ['XX-999 Km 90', 'Rodovia Km 90'],
      ['Rua Zunva Kepno', 'Rua Zunva'],
      ['123', '456'],
    ])(
      'retains different street or number information in %s and %s',
      (first, second) => {
        expect(isAddressMatch(first, second).isMatch).toBe(false);
        expect(isAddressMatch(second, first).isMatch).toBe(false);
      },
    );

    it('reports the whole-address score when the street names do not match', () => {
      const { isMatch, score } = isAddressMatch(
        'Rua Zunva, 123, Cidade Fictícia, SP',
        'Avenida Kepno, 123, Cidade Fictícia, SP',
      );

      expect(isMatch).toBe(false);
      expect(score).toBeGreaterThanOrEqual(DEFAULT_NAME_MATCH_THRESHOLD);
    });

    it.each([
      [
        'Rua Inventada Norte, 10, Cidade, SP',
        'Avenida Inventada Norte, 10, Cidade, SP',
      ],
      [
        'R. Inventada Norte, 10, Cidade, SP',
        'Av. Inventada Norte, 10, Cidade, SP',
      ],
      [
        'Travessa Inventada Norte, 10, Cidade, SP',
        'Alameda Inventada Norte, 10, Cidade, SP',
      ],
    ])(
      'scores different street types on both sides without the type: %s and %s',
      (first, second) => {
        const untyped = isAddressMatch(
          first.replace(/^\S+\s/, ''),
          second.replace(/^\S+\s/, ''),
        );

        expect(isAddressMatch(first, second)).toEqual(untyped);
        expect(isAddressMatch(second, first)).toEqual(untyped);
        expect(untyped.score).toBe(1);
      },
    );

    it('keeps the street type in the score when both sides name the same type', () => {
      const first = 'Rua Inventada Norte, 10, Cidade, SP';
      const second = 'Rua Inventada Sul, 10, Cidade, SP';

      expect(isAddressMatch(first, second).score).toBe(
        diceCoefficient(normalizeAddress(first), normalizeAddress(second)),
      );
    });

    it.each([
      [
        'Rodovia BR-123, Vila Inventada',
        'BR 123, Km 45,6, S/N, Vila Inventada',
      ],
      ['Estrada BR-123, Vila Inventada', 'BR 123, Km 45,6, Vila Inventada'],
      ['Rodovia SP-065, Vila Inventada', 'SP 65, Km 45,6, Vila Inventada'],
      ['Rod. BR-123, Vila Inventada', 'BR 123, Km 45,6, Vila Inventada'],
    ])(
      'drops a leading highway type before the highway code when the other side has none: %s and %s',
      (typed, untyped) => {
        const withoutType = typed.replace(/^\S+\s/, '');

        expect(isAddressMatch(typed, untyped, 0.75).score).toBe(
          isAddressMatch(withoutType, untyped, 0.75).score,
        );
        expect(isAddressMatch(untyped, typed, 0.75).score).toBe(
          isAddressMatch(untyped, withoutType, 0.75).score,
        );
        expect(
          isAddressMatch(typed, untyped, 0.75).score,
        ).toBeGreaterThanOrEqual(0.75);
      },
    );

    it('does not drop a "rodovia" that is not at the start of the address', () => {
      const first = 'BR-123 Rodovia, Vila Inventada';
      const second = 'BR 123, Km 45,6, Vila Inventada';

      expect(isAddressMatch(first, second).score).toBe(
        diceCoefficient(normalizeAddress(first), normalizeAddress(second)),
      );
    });

    it('does not drop a highway type before a code with an unknown prefix', () => {
      const typed = 'Rodovia XX-123, Vila Inventada';
      const untyped = 'XX 123, Km 45,6, Vila Inventada';

      expect(isAddressMatch(typed, untyped, 0.75).score).toBe(
        diceCoefficient(normalizeAddress(typed), normalizeAddress(untyped)),
      );
    });

    it('does not drop a highway type when the highway codes differ', () => {
      const typed = 'Rodovia BR-123, Vila Inventada';
      const untyped = 'BR 124, Km 45,6, Vila Inventada';

      expect(isAddressMatch(typed, untyped, 0.75).score).toBe(
        diceCoefficient(normalizeAddress(typed), normalizeAddress(untyped)),
      );
    });

    it('leaves a different city on the same highway and km to the score gate once the highway type is dropped', () => {
      const typed = 'ROD BR 100 KM 200,5, S/N, Itaúna, RS';
      const untyped = 'BR 100 km 200,5, n° S/N Bairro Industrial, Itapeva, RS';

      expect(isAddressMatch(typed, untyped, 0.75).score).toBeLessThan(0.75);
      expect(isAddressMatch(untyped, typed, 0.75).score).toBeLessThan(0.75);
    });

    it('does not match a highway address with a different street number', () => {
      expect(
        isAddressMatch(
          'Rodovia BR-123, 10, Vila Inventada',
          'BR 123, 20, Vila Inventada',
          0.75,
        ).isMatch,
      ).toBe(false);
    });

    it('keeps the highway alignment for a km marker with different highway types', () => {
      expect(
        isAddressMatch(
          'Rodovia Inventada BR-999, Km 42, Cidade, SP',
          'Estrada Inventada BR-999, Km 42, Cidade, SP',
        ).isMatch,
      ).toBe(true);
    });

    it.each([
      [
        'road prefix, n° marker, one-sided district and OCR l/I swap in the city',
        'ROD BR 100 KM 200,5, S/N, Ijau, RS',
        'BR 100 km 200,5, n° S/N Bairro Industrial, ljau, RS',
      ],
      [
        'road prefix without a state code, one-sided district and OCR l/I swap in the city',
        'ROD XX 100 KM 200,5, S/N, Ijau, RS',
        'XX 100 km 200,5, n° S/N Bairro Industrial, ljau, RS',
      ],
      [
        'road prefix, split km digits and placeholder number',
        'Est RST 100  KM26 4, Alfa do Sul, RS',
        'RST 100 km 26,40, n° 000, Alfa do Sul, RS',
      ],
      [
        'split km digits against another fraction of the same km',
        'Rodovia Inventada, Km 26 4, Alfa do Sul, RS',
        'Rodovia Inventada, Km 26,5, Alfa do Sul, RS',
      ],
      [
        'km fraction written with and without the leading zero',
        'Rodovia BR-999 Km 148,07, s/n, Alfa do Sul, RS',
        'Rodovia BR-999 Km 148,7, n° S/N, Alfa do Sul, RS',
      ],
    ])(
      'matches the same place written differently: %s',
      (_name, first, second) => {
        expect(isAddressMatch(first, second).isMatch).toBe(true);
        expect(isAddressMatch(second, first).isMatch).toBe(true);
      },
    );

    it.each([
      [
        'same city, different street and number',
        'Rua Alfa do Rio Verde, 335, Itaúna, RS',
        'Rua A, n° 45, Itaúna, RS',
      ],
      [
        'same city, different street type, name and number',
        'Av. Joao Exemplo, 171, Itaúna, RS',
        'Rua Pedro Modelo n° 2516, Itaúna, RS',
      ],
      [
        'same highway, different km',
        'ROD BR 100 KM 200,5, S/N, Itaúna, RS',
        'BR 100 km 201,5, n° S/N Bairro Industrial, Itaúna, RS',
      ],
      [
        'split km digit left as a street number the other side does not have',
        'Est RST 100 KM26 4, Alfa do Sul, RS',
        'RST 100 km 26,50, n° 000, Alfa do Sul, RS',
      ],
      [
        'digit after a whole km that is a street number the other side contradicts',
        'BR 100 km 26 4, Alfa do Sul, RS',
        'BR 100 km 26,4, n° 99, Alfa do Sul, RS',
      ],
      [
        'street number equal to the highway code that the joined digit would hide',
        'BR 100 km 26 4, Alfa do Sul, RS',
        'BR 100 km 26,4, n° 100, Alfa do Sul, RS',
      ],
      [
        'OCR l/I swap in the city but a different street number',
        'Rua Lima, 10, Ijau, RS',
        'Rua Lima, 11, ljau, RS',
      ],
      [
        'different highway code, same km',
        'Est RST 100 KM26 4, Alfa do Sul, RS',
        'RST 101 km 26,40, n° 000, Alfa do Sul, RS',
      ],
    ])('keeps a different place mismatched: %s', (_name, first, second) => {
      expect(isAddressMatch(first, second).isMatch).toBe(false);
      expect(isAddressMatch(second, first).isMatch).toBe(false);
    });

    it.each([
      { expected: true, first: 'BR-999, KM, 42', second: 'BR-999, KM 42 Vila' },
      { expected: true, first: 'BR-999, km 4, 2', second: 'BR-999, km 4,2' },
      { expected: false, first: 'BR-999, KM, 42', second: 'BR-999, KM 43' },
      { expected: false, first: 'BR-999, KM, 42', second: 'BR-998, KM 42' },
      { expected: false, first: 'BR-999, km 4, 5', second: 'BR-999, km 4, 6' },
      { expected: false, first: 'BR-999, KM, 1.234', second: 'BR-999, KM 1' },
      {
        expected: false,
        first: 'Estrada Alta, KM, 9',
        second: 'Estrada Baixa, km 9',
      },
      { expected: false, first: 'BR-999, km 3, 4', second: 'Rua Alfa, km 3,4' },
    ])(
      'reads a km in the street number field only on the same highway: $first / $second',
      ({ expected, first, second }) => {
        const left = `${first}, Cidade Inventada, PR`;
        const right = `${second}, Cidade Inventada, PR`;

        expect(isAddressMatch(left, right).isMatch).toBe(expected);
        expect(isAddressMatch(right, left).isMatch).toBe(expected);
      },
    );

    it.each([
      { expected: true, first: 'Km 42,3', second: 'KM 42+300' },
      { expected: true, first: 'Km 42.03', second: 'km42+030' },
      { expected: true, first: 'Km 42,003', second: 'Km 42+3' },
      { expected: true, first: 'Km 00042,300', second: 'Km 42+300' },
      { expected: true, first: 'Km 42,0', second: 'Km 42' },
      { expected: true, first: 'Km 42.000', second: 'Km 42+000' },
      { expected: true, first: 'Km. 42,3', second: 'Km 42+300' },
      { expected: true, first: 'Km 42,3', second: 'Km 42+400' },
      { expected: true, first: 'Km 42+3', second: 'Km 42+333' },
      { expected: false, first: 'Km 42+300', second: 'Km 4242+300' },
      { expected: false, first: 'Km 42+300', second: 'Km 300+42' },
      { expected: false, first: 'Km 42+300', second: 'Km 42+300 Km 43+300' },
      { expected: false, first: 'Km 42,3001', second: 'Km 42+300' },
      { expected: false, first: 'Km 42+1000', second: 'Km 43' },
      { expected: false, first: 'Km 42,3+00', second: 'Km 42+300' },
      { expected: false, first: 'Km 42,3,00', second: 'Km 42+300' },
      { expected: false, first: 'Km 42+300.0', second: 'Km 42+300' },
      { expected: false, first: 'Km -42,3', second: 'Km 42+300' },
      { expected: false, first: 'Km 42,3abc', second: 'Km 42+300' },
      { expected: false, first: 'Km + 42+300', second: 'Km 42+300' },
      { expected: false, first: 'Km .42+300', second: 'Km 42+300' },
      { expected: false, first: 'Km 42 +300', second: 'Km 42+300' },
      { expected: false, first: 'Km 42/300', second: 'Km 42+300' },
      { expected: false, first: 'Km 42:300', second: 'Km 42' },
      { expected: false, first: 'Km 42:300', second: 'Km 42:300' },
      { expected: false, first: 'Km 42 :300', second: 'Km 42' },
      { expected: false, first: 'Km:42+300', second: 'Km 42+300' },
      { expected: false, first: 'Km 42*300', second: 'Km 42' },
      { expected: false, first: 'Km 42=300', second: 'Km 42' },
      { expected: false, first: 'Km~42+300', second: 'Km 42+300' },
      { expected: false, first: 'Km 42%300', second: 'Km 42' },
      { expected: false, first: 'Km 42 : * 300', second: 'Km 42' },
      { expected: false, first: 'Km : * 42+300', second: 'Km 42+300' },
      { expected: false, first: 'Km 42;300', second: 'Km 42' },
      { expected: false, first: 'Km(42+300)', second: 'Km 42+300' },
      { expected: false, first: 'Km 42 /300', second: 'Km 42' },
      { expected: false, first: 'Km 42 .300', second: 'Km 42' },
      { expected: false, first: 'Km 42 -300', second: 'Km 42' },
      { expected: false, first: 'Km/42+300', second: 'Km 42,3' },
      { expected: true, first: 'BR-999KM 42+3', second: 'BR-999 Km 42+33' },
      { expected: true, first: 'BR-999KM42+3', second: 'BR-999 Km 42+33' },
      { expected: true, first: 'BR-999KM42+300', second: 'BR-999 Km 42,3' },
      {
        expected: false,
        first: 'Km 42+300 Km 43+300',
        second: 'Km 42,3 Km 43,3',
      },
      { expected: true, first: '(Km 42,3)', second: '(Km 42+300)' },
      { expected: true, first: 'Km 42,3,S/N', second: 'Km 42+300,S/N' },
      { expected: true, first: 'Km 42+300,S/N', second: 'Km 42+300,S/N' },
      { expected: true, first: '[Km 42,3]', second: '[Km 42+300]' },
      { expected: true, first: 'Km 42-Bairro', second: 'Km 42-Bairro' },
      { expected: true, first: 'Km 42/S/N', second: 'Km 42/S/N' },
      { expected: false, first: 'Km 42-300', second: 'Km 42+300' },
      { expected: true, first: 'Km 42, 10', second: 'Km 42.0, 10' },
      { expected: true, first: 'Km 42', second: 'Km 42,3' },
      { expected: true, first: 'Km 42', second: 'Km 42.3' },
      { expected: true, first: 'Km 42', second: 'Km 42+300' },
      { expected: true, first: 'Km 42,3', second: 'Km 42,3' },
      { expected: false, first: 'Km 42', second: 'Km 43' },
      { expected: false, first: 'Km 42', second: 'Km 43,3' },
      { expected: true, first: 'Km 148,07', second: 'Km 148,7' },
      { expected: true, first: 'Km 157,3', second: 'Km 157+300' },
      { expected: false, first: 'Km 148,7', second: 'Km 149,7' },
      { expected: false, first: 'Km 148', second: 'Km 149' },
      { expected: false, first: 'Km 42,3 Km 42,5', second: 'Km 42,4' },
      { expected: true, first: 'Km 42,3', second: 'Km 42,5' },
      { expected: true, first: 'Km 42,0', second: 'Km 42,3' },
      { expected: true, first: 'Km 42, 300', second: 'Km 42,3, 300' },
      { expected: false, first: 'Km 42, 300', second: 'Km 42,3, 400' },
    ])(
      'should compare $first and $second with match $expected',
      ({ expected, first, second }) => {
        const firstAddress = `Rodovia Ficticia BR-999, ${first}, Vila Inventada, SP`;
        const secondAddress = `Rodovia Ficticia BR-999, ${second}, Vila Inventada, SP`;

        expect(isAddressMatch(firstAddress, secondAddress).isMatch).toBe(
          expected,
        );
        expect(isAddressMatch(secondAddress, firstAddress).isMatch).toBe(
          expected,
        );
      },
    );

    it.each([
      ['BR-998, Km 42+300, 10', 'BR-999, Km 42,3, 10'],
      ['BR-999, Km 42+300, 10', 'BR-999, Km 42,3, 11'],
      ['BR-999, 42,3', 'BR-999, 42+300'],
    ])(
      'should preserve unrelated numeric refusals for %s and %s',
      (first, second) => {
        expect(
          isAddressMatch(
            `${first}, Vila Inventada, SP`,
            `${second}, Vila Inventada, SP`,
          ).isMatch,
        ).toBe(false);
      },
    );

    it('should match a whole kilometer marker against the same kilometer with decimals and a district', () => {
      expect(
        isAddressMatch(
          'Rodovia Ficticia Joao Inventado, KM 42, Cidade Inventada, SP',
          'Rodovia Ficticia Joao Inventado, KM 42,3 Vila Nova, Cidade Inventada, SP',
        ).isMatch,
      ).toBe(true);
    });

    it.each([
      [
        'RUA KENJI TANAKA, KM 57 VILA ALTA, CIDADELA, SP',
        'RODOVIA KENJI TANAKA, S/N, CIDADELA, SP',
      ],
      [
        'RUA INVENTADA, KM 52 + 350 MTS. BAIRRO NORTE, CIDADE INVENTADA, SP',
        'RODOVIA INVENTADA, KM 52, CIDADE INVENTADA, SP',
      ],
      [
        'RODOVIA FICTICIA DOM INVENTADO I SP-99,, CIDADE INVENTADA, SP',
        'RODOVIA FICTICIA DOM INVENTADO I, KM 90, CIDADE INVENTADA, SP',
      ],
      [
        'ESTRADA KENJI TANAKA, KM 57 VILA ALTA, CIDADELA, SP',
        'RODOVIA KENJI TANAKA, S/N, CIDADELA, SP',
      ],
      [
        'Rodovia Inventada, Km 52 + 350 m, Cidade, SP',
        'Rodovia Inventada, Km 52,35, Cidade, SP',
      ],
      [
        'BR 999 km 147 Colonia Inventada, Cidade Inventada, PR',
        'BR, 999, Cidade Inventada, PR',
      ],
      [
        'PRESIDENTE INVENTADO BRANCO, 32501 Km 32,5 BAIRRO NORTE, CIDADE INVENTADA, SP',
        'RODOVIA PRESIDENTE INVENTADO BRANCO, S/N, CIDADE INVENTADA, SP',
      ],
      [
        'TAPIR INVENTADO, KM 26 + 900 METROS VILA NOVA, CIDADE INVENTADA, SP',
        'RODOVIA TAPIR INVENTADO, S/N, CIDADE INVENTADA, SP',
      ],
    ])('should match the same highway address %s and %s', (first, second) => {
      expect(isAddressMatch(first, second).isMatch).toBe(true);
      expect(isAddressMatch(second, first).isMatch).toBe(true);
    });

    it.each([
      ['Rua Inventada, 740, Cidade, SP', 'Avenida Inventada, 759, Cidade, SP'],
      ['Rua Alfa, 52', 'Rua Beta, 52'],
      [
        'Rua Girassol Dourado, Km 52, Cidade Inventada, SP',
        'Rodovia Pedro Inventado, Km 52, Cidade Inventada, SP',
      ],
      [
        'RUA INVENTADA, KM 52 + 350 MTS., CIDADE INVENTADA, SP',
        'RODOVIA INVENTADA, KM 57, CIDADE INVENTADA, SP',
      ],
      [
        'Rodovia Inventada, Km 52 + 350, Cidade, SP',
        'Rodovia Inventada, Km 52, Cidade, SP',
      ],
      [
        'RODOVIA INVENTADA SP-99, 100, CIDADE INVENTADA, SP',
        'RODOVIA INVENTADA, 200, CIDADE INVENTADA, SP',
      ],
      [
        'Rodovia BR-101, Cidade Inventada, SC',
        'Rodovia 116, Cidade Inventada, SC',
      ],
      ['Rodovia SP-65, km 10, Cidade, SP', 'Rodovia 330, km 10, Cidade, SP'],
      ['Al 100, Cidade, SP', 'Alameda, Km 5, Cidade, SP'],
      ['Rodovia Inventada XY-12, Cidade', 'Rodovia Inventada, Km 5, Cidade'],
      [
        'Rua das Flores, AP 12, Bairro Norte, Cidade, SP',
        'Rua das Flores, 300, Bairro Norte, Cidade, SP',
      ],
      [
        'RODOVIA INVENTADA SP-98, CIDADE INVENTADA, SP',
        'RODOVIA INVENTADA SP-99, CIDADE INVENTADA, SP',
      ],
      ['Rua das Flores, AP-12, Cidade, SP', 'Rua das Flores, Km 5, Cidade, SP'],
    ])(
      'should not match the different addresses %s and %s',
      (first, second) => {
        expect(isAddressMatch(first, second).isMatch).toBe(false);
        expect(isAddressMatch(second, first).isMatch).toBe(false);
      },
    );

    it.each([
      [
        'PAPA INVENTADO II, 06 JARDIM NORTE, CIDADE INVENTADA, SP',
        'RUA PAPA INVENTADO II, 6, CIDADE INVENTADA, SP',
      ],
      [
        'RODOVIA JORN. JOSE INVENTADO SILVA, ROD. SP 999 KM 09 CHACARA NORTE, CIDADE INVENTADA, SP',
        'RODOVIA JORNALISTA JOSÉ INVENTADO SILVA, s/n, CIDADE INVENTADA, SP',
      ],
      [
        'NUCLEO VILA INVENTADA DE CIMA, 0 BAIRRO NORTE, CIDADE INVENTADA, SP',
        'RUA VILA INVENTADA DE CIMA, s/n, CIDADE INVENTADA, SP',
      ],
    ])(
      'should match the same street without a street type, leading zeros or a number %s and %s',
      (first, second) => {
        expect(isAddressMatch(first, second).isMatch).toBe(true);
        expect(isAddressMatch(second, first).isMatch).toBe(true);
      },
    );

    it.each([
      ['Rua Inventada, 278, Cidade, SP', 'Rua Inventada, 268, Cidade, SP'],
      ['Rua Inventada, 2872, Cidade, SP', 'Rua Inventada, 2782, Cidade, SP'],
      ['Rua Inventada, 1900, Cidade, SP', 'Rua Inventada, 1090, Cidade, SP'],
      ['Rua Inventada, 1, Cidade, SP', 'Rua Inventada, 2629, Cidade, SP'],
      ['Rua Inventada, 0, Cidade, SP', 'Rua Inventada, 120, Cidade, SP'],
      ['Inventada, 06, Cidade, SP', 'Rua Inventada, 60, Cidade, SP'],
      [
        'RUA PASSEIO DO CEDRO, 52, CIDADE INVENTADA, SP',
        'RUA VINTE DE ABRIL, 52, CIDADE INVENTADA, SP',
      ],
      [
        'Rua das Acacias, 52, Cidade, SP',
        'Via de Acesso das Palmeiras, 52, Cidade, SP',
      ],
      [
        'Rua dos Ipes, 52, Cidade, SP',
        'Via de Acesso dos Cedros, 52, Cidade, SP',
      ],
      [
        'INVENTADA BARRETO, 42 BAIRRO NORTE, SAO PAULO, SP',
        'AVENIDA INVENTADA BARRETO, 42, SANTO ANDRÉ, SP',
      ],
      [
        'Rua Pinheiros, 52, Pinheiros, SP',
        'Via de Acesso Palmeiras, 52, Pinheiros, SP',
      ],
      [
        'Rua Curitiba, 52, Curitiba, PR',
        'Via de Acesso das Palmeiras, 52, Curitiba, PR',
      ],
      ['Rua 01, 1, Cidade, SP', 'Rua 01, 2, Cidade, SP'],
    ])(
      'should keep the different addresses %s and %s apart',
      (first, second) => {
        expect(isAddressMatch(first, second).isMatch).toBe(false);
        expect(isAddressMatch(second, first).isMatch).toBe(false);
      },
    );

    it.each([
      {
        expected: true,
        first:
          'BR-999 do km 10,000 ao km 13,000 (trecho anterior pertence a(o) Vila Vizinha), 1801 Bairro Norte, Cidade Inventada, PR',
        second: 'BR-999 - do km 10, Cidade Inventada, PR',
      },
      {
        expected: true,
        first: 'Rodovia Inventada, Km 10 a Km 13, Cidade Inventada, SP',
        second: 'Rodovia Inventada, Km 12,5, Cidade Inventada, SP',
      },
      {
        expected: true,
        first: 'Rodovia Inventada, Km 13 até Km 10, Cidade Inventada, SP',
        second: 'Rodovia Inventada, Km 13, Cidade Inventada, SP',
      },
      {
        expected: true,
        first:
          'RODOVIA PR 999KM,S/N SN, KM 24,3 KM 24,3 JARDIM DAS PALMAS, Vila Nova, PR',
        second: 'RODOVIA PR 999KM,S/SN, KM 24, 3, Vila Nova, PR',
      },
      {
        expected: true,
        first:
          'Rodovia Inventada, Km 10,000 ao Km 13,000, Cidade Inventada, SP',
        second: 'Rodovia Inventada, Km 10 ate Km 13, Cidade Inventada, SP',
      },
      {
        expected: false,
        first: 'BR-999 do km 10,000 ao km 13,000, Cidade Inventada, PR',
        second: 'BR-999 - do km 20, Cidade Inventada, PR',
      },
      {
        expected: false,
        first: 'Rodovia Inventada, Km 10 a Km 13, Cidade Inventada, SP',
        second: 'Rodovia Inventada, Km 9,5, Cidade Inventada, SP',
      },
      {
        expected: false,
        first: 'Rodovia Inventada, Km 10 a Km 13, Cidade Inventada, SP',
        second: 'Rodovia Inventada, Km 13,5, Cidade Inventada, SP',
      },
      {
        expected: false,
        first: 'BR-999 do km 10,000 ao km 13,000, Cidade Inventada, PR',
        second: 'BR-998 - do km 10, Cidade Inventada, PR',
      },
      {
        expected: false,
        first: 'Rodovia Inventada, Km 10 a Km 13, Cidade Inventada, SP',
        second: 'Rodovia Inventada, Km 10 a Km 14, Cidade Inventada, SP',
      },
      {
        expected: false,
        first: 'Rodovia Inventada, Km 10 a Km 13, Cidade Inventada, SP',
        second: 'Rodovia Inventada, Km 10,5 a Km 13,5, Cidade Inventada, SP',
      },
      {
        expected: true,
        first: 'Rodovia Inventada, Km 13 ao Km 10, Cidade Inventada, SP',
        second: 'Rodovia Inventada, Km 10 ao Km 13, Cidade Inventada, SP',
      },
      {
        expected: true,
        first:
          'BR-999 do km 10 ao km 13 (trecho anterior pertence a(o) Vila Vizinha), 1801 Bairro Norte, Cidade Inventada, PR',
        second: 'BR-999 - do km 12, Cidade Inventada, PR',
      },
      {
        expected: false,
        first:
          'BR-999 do km 10 ao km 13 (trecho anterior pertence a(o) Vila Vizinha), 1801 Bairro Norte, Cidade Inventada, PR',
        second: 'BR-999 - do km 14, Cidade Inventada, PR',
      },
      {
        expected: false,
        first: 'Rodovia Inventada, Km 10 Km 13, Cidade Inventada, SP',
        second: 'Rodovia Inventada, Km 12, Cidade Inventada, SP',
      },
    ])(
      'should compare a kilometer stretch $first and $second with match $expected',
      ({ expected, first, second }) => {
        expect(isAddressMatch(first, second).isMatch).toBe(expected);
        expect(isAddressMatch(second, first).isMatch).toBe(expected);
      },
    );

    it.each([
      { expected: true, first: '91/92', second: '91/92' },
      { expected: true, first: '91/92', second: '91-92' },
      { expected: false, first: '91/92', second: '91-93' },
      { expected: false, first: '91/92', second: '92-91' },
      { expected: false, first: '91/92', second: '91' },
      { expected: false, first: '91', second: '92' },
    ])(
      'should compare compact kilometer stretches ($first vs $second: $expected)',
      ({ expected, first, second }) => {
        const firstAddress = `Rodovia Inventada, S/N, Km ${first}, Vila Inventada, SP`;
        const secondAddress = `Rodovia Inventada, S/N, Km ${second}, Vila Inventada, SP`;

        expect(isAddressMatch(firstAddress, secondAddress).isMatch).toBe(
          expected,
        );
        expect(isAddressMatch(secondAddress, firstAddress).isMatch).toBe(
          expected,
        );
      },
    );

    it('should reject different roads with the same compact kilometer stretch', () => {
      expect(
        isAddressMatch('Rodovia Alfa, Km 91/92', 'Rodovia Beta, Km 91-92')
          .isMatch,
      ).toBe(false);
    });

    it('should deduplicate repeated equivalent kilometer markers from OCR', () => {
      expect(
        isAddressMatch(
          'Rodovia Ficticia BR-999, Km 42,3 Km 42,3, Vila Inventada, SP',
          'Rodovia Ficticia BR-999, Km 42+300, Vila Inventada, SP',
        ).isMatch,
      ).toBe(true);
    });

    it('should match when one side uses street abbreviation and other uses full name', () => {
      const result = isAddressMatch(
        'Al Jacaranda, 1, Cidade dos Pinheiros, SP',
        'Alameda Jacaranda, 01 Bairro Norte, Cidade dos Pinheiros, SP',
      );

      expect(result.isMatch).toBe(true);
    });

    it('should match when OCR produces duplicate tokens', () => {
      const result = isAddressMatch(
        'Rod Exemplo, 423, Cidade Nova, PR',
        'RODOVIA EXEMPLO 423KM,S/N SN,KM 24,3 KM 24,3 JARDIM, Cidade Nova, PR',
      );

      expect(result.isMatch).toBe(true);
    });

    it('should match identical addresses', () => {
      const result = isAddressMatch(
        'Rua Exemplo, 100, Cidade, SP',
        'Rua Exemplo, 100, Cidade, SP',
      );

      expect(result.isMatch).toBe(true);
      expect(result.score).toBe(1);
    });

    it('should not match truly different addresses', () => {
      const result = isAddressMatch(
        'Avenida Alpha, 100, Cidade, SP',
        'Rua Beta, 200, Cidade, SP',
      );

      expect(result.isMatch).toBe(false);
    });

    it('should not match addresses with different street numbers', () => {
      const result = isAddressMatch(
        'Rua Exemplo, 100, Cidade, SP',
        'Rua Exemplo, 200, Cidade, SP',
      );

      expect(result.isMatch).toBe(false);
    });

    it('should match when "Rod" abbreviation is used for "Rodovia"', () => {
      const result = isAddressMatch(
        'Rod Brasil, 100, Cidade, PR',
        'Rodovia Brasil, 100, Cidade, PR',
      );

      expect(result.isMatch).toBe(true);
    });

    it('should not match addresses with same number but completely different names', () => {
      const result = isAddressMatch(
        'Rua Alpha, 100, Cidade, SP',
        'Avenida Beta, 100, Metropole, RJ',
      );

      expect(result.isMatch).toBe(false);
    });

    it('should match addresses where street number has leading zeros', () => {
      const result = isAddressMatch(
        'Rua Exemplo, 001, Cidade, SP',
        'Rua Exemplo, 1, Cidade, SP',
      );

      expect(result.isMatch).toBe(true);
    });

    it('should match addresses where street number is all zeros', () => {
      const result = isAddressMatch(
        'Rua Exemplo, 000, Cidade, SP',
        'Rua Exemplo, 0, Cidade, SP',
      );

      expect(result.isMatch).toBe(true);
    });

    it('should match when first address has more numeric tokens than the second', () => {
      const result = isAddressMatch(
        'Rua Exemplo, 100, Lote 50, Cidade, SP',
        'Rua Exemplo, 100, Cidade, SP',
      );

      expect(result.isMatch).toBe(true);
    });

    it('should match via token subset when first address has more tokens and dice score is low', () => {
      const result = isAddressMatch(
        'Rua Exemplo, Complemento Lote B, 100, Cidade Grande, Estado, SP',
        'R Exemplo, 100, SP',
      );

      expect(result.isMatch).toBe(true);
    });

    it('should match when extracted address has route and number joined by comma', () => {
      const result = isAddressMatch(
        'BR-376,22591 Miringuava, Sao Jose dos Pinhais, PR',
        'Rod Br-376, 22591, São José dos Pinhais, PR',
      );

      expect(result.isMatch).toBe(true);
    });

    it('should match when source document has duplicated street number', () => {
      const result = isAddressMatch(
        'RUA Exemplo, 210210 Bairro Norte, Cidade, SP',
        'RUA Exemplo, 210, Cidade, SP',
      );

      expect(result.isMatch).toBe(true);
    });
  });

  describe('isOcrPlausiblePlateMatch', () => {
    it('should return true for I/1 OCR confusion', () => {
      expect(isOcrPlausiblePlateMatch('XYZ1I23', 'XYZ1123')).toBe(true);
    });

    it('should return true for B/8 OCR confusion', () => {
      expect(isOcrPlausiblePlateMatch('FAK3B99', 'FAK3899')).toBe(true);
    });

    it('should return true for O/0 OCR confusion', () => {
      expect(isOcrPlausiblePlateMatch('ABC0D23', 'ABCOD23')).toBe(true);
    });

    it('should return true for S/5 OCR confusion', () => {
      expect(isOcrPlausiblePlateMatch('AB5CD23', 'ABSCD23')).toBe(true);
    });

    it('should return true for Z/2 OCR confusion', () => {
      expect(isOcrPlausiblePlateMatch('ABZ1D23', 'AB21D23')).toBe(true);
    });

    it('should return true for D/0 OCR confusion', () => {
      expect(isOcrPlausiblePlateMatch('ABC1D23', 'ABC1023')).toBe(true);
    });

    it('should return true for G/6 OCR confusion', () => {
      expect(isOcrPlausiblePlateMatch('ABG1D23', 'AB61D23')).toBe(true);
    });

    it('should return true for I/slash OCR confusion (extractor reads I as /)', () => {
      expect(isOcrPlausiblePlateMatch('ABC1I23', 'ABC1/23')).toBe(true);
      expect(isOcrPlausiblePlateMatch('ABC1/23', 'ABC1I23')).toBe(true);
    });

    it('should return true for exact match after normalization', () => {
      expect(isOcrPlausiblePlateMatch('ABC-1D23', 'abc 1d23')).toBe(true);
    });

    it('should return false for non-OCR single char difference', () => {
      expect(isOcrPlausiblePlateMatch('ABC1D23', 'ABC1D24')).toBe(false);
    });

    it('should return false when more than 1 character differs', () => {
      expect(isOcrPlausiblePlateMatch('ABC1D23', 'XYZ1D23')).toBe(false);
    });

    it('should return false for different length plates', () => {
      expect(isOcrPlausiblePlateMatch('ABC1D23', 'ABC1D234')).toBe(false);
    });

    it('should return false when two OCR-confusable chars differ', () => {
      expect(isOcrPlausiblePlateMatch('XYZ1I23', 'X1Z1123')).toBe(false);
    });

    it.each([
      ['XYZ 4.156', 'XYZ4J56', 'J read as .1'],
      ['XYZAJ56', 'XYZ4J56', '4 read as A where a digit is required'],
      ['XYZ4J56', 'XYZ 4.156', 'misread on either side'],
    ])(
      'should match %s and %s when a glyph misread breaks the plate grammar (%s)',
      (plateA, plateB) => {
        expect(isOcrPlausiblePlateMatch(plateA, plateB)).toBe(true);
      },
    );

    it.each([
      ['XYZ 4.156', 'XYZ4K56', 'repaired plate still differs'],
      ['XYZAJ57', 'XYZ4J56', 'repair stacked on another difference'],
      ['XYZ4456', 'XYZ4A56', 'old-format reading is already a valid plate'],
      ['XYZ4156', 'XYZ4J56', 'old-format reading is already a valid plate'],
    ])('should not match %s and %s (%s)', (plateA, plateB) => {
      expect(isOcrPlausiblePlateMatch(plateA, plateB)).toBe(false);
    });
  });

  describe('isMercosulEquivalentPlate', () => {
    it.each([
      ['XYZ1I45', 'XYZ1845'],
      ['XYZ1845', 'XYZ1I45'],
      ['XYZ1A45', 'XYZ1045'],
      ['XYZ1J45', 'XYZ1945'],
      ['xyz-1i45', 'XYZ 1845'],
      ['XYZ1I45', 'XYZ1I45'],
    ])('should treat %s and %s as the same plate', (plateA, plateB) => {
      expect(isMercosulEquivalentPlate(plateA, plateB)).toBe(true);
      expect(isOcrPlausiblePlateMatch(plateA, plateB)).toBe(true);
    });

    it.each([
      ['XYZ1K45', 'XYZ1045'],
      ['XYZ1Z45', 'XYZ1245'],
      ['XYZ1I45', 'XYZ1945'],
      ['XYZ1I45', 'ABC1845'],
      ['XYZ1I45', 'XYZ1845A'],
      ['XYZII45', 'XYZ8845'],
    ])('should not treat %s and %s as the same plate', (plateA, plateB) => {
      expect(isMercosulEquivalentPlate(plateA, plateB)).toBe(false);
    });

    it('should not stack an OCR confusion on the mapped character', () => {
      expect(isOcrPlausiblePlateMatch('XYZ1145', 'XYZ1845')).toBe(false);
    });

    it.each([
      ['XYZ1I23', 'XYZ1123'],
      ['ABC1D23', 'ABC1023'],
      ['ABC1I23', 'ABC1/23'],
      ['ABC-1D23', 'abc 1d23'],
    ])('should keep matching %s and %s', (plateA, plateB) => {
      expect(isOcrPlausiblePlateMatch(plateA, plateB)).toBe(true);
    });
  });

  describe('normalizeVehiclePlate', () => {
    it('should strip dashes and spaces and uppercase', () => {
      expect(normalizeVehiclePlate('abc-1d23')).toBe('ABC1D23');
      expect(normalizeVehiclePlate('ABC 1234')).toBe('ABC1234');
      expect(normalizeVehiclePlate('abc1d23')).toBe('ABC1D23');
    });
  });

  describe('normalizeDateToISO', () => {
    it('should parse DD/MM/YYYY format', () => {
      expect(normalizeDateToISO('25/12/2024')).toBe('2024-12-25');
      expect(normalizeDateToISO('01/01/2025')).toBe('2025-01-01');
    });

    it('should parse ISO format', () => {
      expect(normalizeDateToISO('2024-12-25')).toBe('2024-12-25');
    });

    it('should parse ISO datetime format', () => {
      expect(normalizeDateToISO('2024-12-25T10:30:00Z')).toBe('2024-12-25');
    });

    it('should return undefined for unparseable dates', () => {
      expect(normalizeDateToISO('not-a-date')).toBeUndefined();
    });
  });

  describe('dateDifferenceInDays', () => {
    it('should return 0 for same date', () => {
      expect(dateDifferenceInDays('2024-12-25', '2024-12-25')).toBe(0);
    });

    it('should return the signed difference of the first date minus the second', () => {
      expect(dateDifferenceInDays('2024-12-25', '2024-12-28')).toBe(-3);
      expect(dateDifferenceInDays('2024-12-28', '2024-12-25')).toBe(3);
    });

    it('should handle mixed formats', () => {
      expect(dateDifferenceInDays('28/12/2024', '2024-12-25')).toBe(3);
    });

    it('should handle ISO datetime vs Brazilian date', () => {
      expect(dateDifferenceInDays('2024-12-25T10:30:00Z', '25/12/2024')).toBe(
        0,
      );
    });

    it('should return undefined for unparseable dates', () => {
      expect(dateDifferenceInDays('invalid', '2024-12-25')).toBeUndefined();
    });
  });
});
