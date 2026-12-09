import { MassIDOrganicSubtype } from '@carrot-fndn/shared/methodologies/bold/types';

import {
  findBrWasteClassification,
  getSubtypesByCdmCode,
  getWasteSubtypeClassificationEvidence,
} from './waste-classification.helpers';

describe('findBrWasteClassification', () => {
  it('should find the classification ignoring whitespace', () => {
    expect(findBrWasteClassification('020103')).toEqual({
      CDM_CODE: '8.3',
      description: 'Resíduos de tecidos vegetais',
      id: '02 01 03',
    });
  });

  it.each([undefined, '', '99 99 99', 42])(
    'should return undefined for %p',
    (localWasteClassificationId) => {
      expect(
        findBrWasteClassification(localWasteClassificationId),
      ).toBeUndefined();
    },
  );

  it.each([
    '04 01 04',
    '04 01 05',
    '04 01 06',
    '19 07 02',
    '19 12 10',
    '19 13 02',
    '19 13 04',
    '19 13 06',
    '19 13 08',
  ])(
    'should not accept the ineligible code %s',
    (localWasteClassificationId) => {
      expect(
        findBrWasteClassification(localWasteClassificationId),
      ).toBeUndefined();
    },
  );

  it.each(['04 02 21', '04 02 22'])(
    'should classify the textile fibre code %s as Textiles (8.4)',
    (localWasteClassificationId) => {
      expect(
        findBrWasteClassification(localWasteClassificationId),
      ).toMatchObject({ CDM_CODE: '8.4' });
    },
  );

  it.each([
    '02 02 04',
    '02 03 05',
    '02 04 03',
    '02 05 02',
    '02 06 03',
    '02 07 05',
    '03 03 11',
    '04 02 20',
    '07 01 12',
    '07 02 12',
    '07 03 12',
    '07 04 12',
    '07 05 12',
    '07 06 12',
    '07 07 12',
    '10 01 21',
    '10 11 20',
    '10 12 13',
    '19 11 06',
  ])(
    'should classify the industrial effluent treatment code %s as Industrial Sludge (8.7B)',
    (localWasteClassificationId) => {
      expect(
        findBrWasteClassification(localWasteClassificationId),
      ).toMatchObject({ CDM_CODE: '8.7B' });
    },
  );
});

describe('findBrWasteClassification for 19 08 12', () => {
  it('should classify 19 08 12 as Others (if organic) (8.7D), not Industrial Sludge', () => {
    expect(findBrWasteClassification('19 08 12')).toMatchObject({
      CDM_CODE: '8.7D',
    });
  });
});

describe('getSubtypesByCdmCode', () => {
  it('should return every subtype mapped to the CDM code', () => {
    expect(getSubtypesByCdmCode('8.3')).toEqual([
      MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
      MassIDOrganicSubtype.TOBACCO,
    ]);
  });

  it('should return the Textiles subtype for CDM 8.4', () => {
    expect(getSubtypesByCdmCode('8.4')).toEqual([
      MassIDOrganicSubtype.TEXTILES,
    ]);
  });

  it('should return no subtype when none maps to the CDM code', () => {
    expect(getSubtypesByCdmCode('8.6')).toEqual([]);
  });
});

describe('getWasteSubtypeClassificationEvidence', () => {
  it('should quote each subtype the classification code accepts as a separate option', () => {
    expect(
      getWasteSubtypeClassificationEvidence({
        localWasteClassificationId: '02 01 03',
        subtype: MassIDOrganicSubtype.WOOD_AND_WOOD_PRODUCTS,
      }),
    ).toEqual({
      cdmCode: '8.3',
      expectedSubtype: '“Food, Food Waste and Beverages” ou “Tobacco”',
      localWasteClassificationId: '02 01 03',
      subtype: MassIDOrganicSubtype.WOOD_AND_WOOD_PRODUCTS,
    });
  });

  it('should quote the only subtype the classification code accepts', () => {
    expect(
      getWasteSubtypeClassificationEvidence({
        localWasteClassificationId: '02 01 01',
        subtype: 'Paper',
      }),
    ).toMatchObject({
      cdmCode: '8.7B',
      expectedSubtype: '“Industrial Sludge”',
    });
  });

  it('should name the CDM category the methodology does not accept when it has no eligible subtype', () => {
    expect(
      getWasteSubtypeClassificationEvidence({
        localWasteClassificationId: '20 01 02',
        subtype: 'Paper',
      }),
    ).toEqual({
      cdmCode: '8.6',
      expectedSubtype:
        'nenhum: a categoria CDM 8.6 não é aceita pela metodologia',
      localWasteClassificationId: '20 01 02',
      subtype: 'Paper',
    });
  });

  it('should report the classification code in its canonical spelling', () => {
    expect(
      getWasteSubtypeClassificationEvidence({
        localWasteClassificationId: '020103',
        subtype: 'Paper',
      }),
    ).toMatchObject({ localWasteClassificationId: '02 01 03' });
  });

  it.each([
    { expected: { localWasteClassificationId: '99 99 99' }, id: '99 99 99' },
    { expected: {}, id: undefined },
  ])(
    'should omit the CDM code and say the Ibama code is not accepted when it is $id',
    ({ expected, id }) => {
      expect(
        getWasteSubtypeClassificationEvidence({
          localWasteClassificationId: id,
          subtype: undefined,
        }),
      ).toEqual({
        ...expected,
        expectedSubtype:
          'nenhum: o código Ibama não foi informado ou não é aceito',
      });
    },
  );
});
