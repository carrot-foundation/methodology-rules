import {
  findCanonicalValue,
  getNonEmptyString,
  isNonEmptyString,
} from './string.helpers';

describe('string helpers', () => {
  describe('isNonEmptyString', () => {
    it('should return true if the value is a non empty string', () => {
      expect(isNonEmptyString('test')).toBe(true);
    });

    it('should return false if the value is an empty string', () => {
      expect(isNonEmptyString('')).toBe(false);
    });

    it('should return false if the value is not a string', () => {
      expect(isNonEmptyString(123)).toBe(false);
    });
  });

  describe('getNonEmptyString', () => {
    it('should return value if the value is a non empty string', () => {
      expect(getNonEmptyString('test')).toEqual('test');
    });

    it('should return undefined if the value is an empty string', () => {
      expect(getNonEmptyString('')).toBe(undefined);
    });

    it('should return undefined if the value is not a string', () => {
      expect(getNonEmptyString(123)).toBe(undefined);
    });
  });

  describe('findCanonicalValue', () => {
    const canonicalValues = ['First Sample Value', 'Second (Other Sample)'];

    it.each([
      ['First Sample Value', 'First Sample Value'],
      ['First sample value', 'First Sample Value'],
      ['Second (other sample)', 'Second (Other Sample)'],
    ])('should resolve "%s" to "%s"', (value, expected) => {
      expect(findCanonicalValue(value, canonicalValues)).toBe(expected);
    });

    it.each([
      'first sample value',
      'FIRST SAMPLE VALUE',
      'First Sample value',
      ' First sample value',
      'Unknown value',
      '',
      undefined,
      123,
    ])('should return undefined for %j', (value) => {
      expect(findCanonicalValue(value, canonicalValues)).toBeUndefined();
    });
  });
});
