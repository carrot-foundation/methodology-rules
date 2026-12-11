import { PREVENTED_EMISSIONS_FINDINGS } from './prevented-emissions.findings';

describe('PREVENTED_EMISSIONS_FINDINGS report sections', () => {
  it('should tag the carbon fraction findings with their report sections', () => {
    expect(
      PREVENTED_EMISSIONS_FINDINGS.declarations
        .filter(({ meta }) => meta.reportSection !== undefined)
        .map(({ finding, meta }) => [finding.code, meta.reportSection]),
    ).toStrictEqual([
      [
        'prevented-emissions.ERROR.INVALID_CLASSIFICATION_ID',
        'CARBON_FRACTION_INVALID',
      ],
      [
        'prevented-emissions.ERROR.SUBTYPE_CDM_CODE_MISMATCH',
        'CARBON_FRACTION_INVALID',
      ],
      [
        'prevented-emissions.FAILED.OTHERS_IF_ORGANIC_NO_CARBON_FRACTION',
        'CARBON_FRACTION_MISSING',
      ],
    ]);
  });
});
