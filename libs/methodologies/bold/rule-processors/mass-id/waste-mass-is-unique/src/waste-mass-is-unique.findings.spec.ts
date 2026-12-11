import { WASTE_MASS_IS_UNIQUE_FINDINGS } from './waste-mass-is-unique.findings';

describe('WASTE_MASS_IS_UNIQUE_FINDINGS report sections', () => {
  it('should tag only the valid duplicate finding for the duplicate cancellation section', () => {
    expect(
      WASTE_MASS_IS_UNIQUE_FINDINGS.declarations
        .filter(({ meta }) => meta.reportSection !== undefined)
        .map(({ finding, meta }) => [finding.code, meta.reportSection]),
    ).toStrictEqual([
      [
        'waste-mass-is-unique.FAILED.VALID_DUPLICATE_FOUND',
        'DUPLICATE_CANCELLATION',
      ],
    ]);
  });
});
