import type { NonEmptyString } from '@carrot-fndn/shared/types';

import type { BaseExtractedData } from './document-extractor.types';

import {
  blankFieldReviewReason,
  createBlankField,
  createHighConfidenceField,
  createLowConfidenceField,
  lowConfidenceReviewReason,
} from './confidence.helpers';
import {
  applyTextLayerMerge,
  mergeTextLayerFields,
} from './text-layer-merge.helpers';

type StubData = BaseExtractedData & Record<string, unknown>;

const stubData = (
  fields: Record<string, unknown>,
  lowConfidenceFields: string[] = [],
): StubData => ({
  documentType: 'transportManifest',
  extractionConfidence: 'low',
  lowConfidenceFields,
  rawText: 'stub text' as NonEmptyString,
  ...fields,
});

const entity = (taxId: string, name = 'ACME LTDA') => ({
  name: name ? createHighConfidenceField(name) : createLowConfidenceField(''),
  taxId: taxId
    ? createHighConfidenceField(taxId)
    : createLowConfidenceField(''),
});

describe('mergeTextLayerFields', () => {
  it('should fill empty, low and absent fields when a high-confidence anchor agrees', () => {
    const primary = stubData(
      {
        documentNumber: createHighConfidenceField('MTR-001'),
        driverName: createLowConfidenceField('JOH'),
        generator: entity(''),
        wasteTypes: [{ code: createLowConfidenceField('') }],
      },
      ['driverName', 'generator.taxId', 'wasteTypes[0].code'],
    );
    const textLayer = stubData({
      documentNumber: createHighConfidenceField('mtr 001'),
      driverName: createHighConfidenceField('JOHN DOE'),
      generator: entity('12.345.678/0001-90', 'OTHER NAME'),
      hauler: entity('', 'HAULER LTDA'),
      issueDate: createHighConfidenceField('01/02/2024'),
      wasteTypes: [{ code: createHighConfidenceField('200108') }],
    });

    const result = mergeTextLayerFields(primary, textLayer);

    expect(result).toEqual({
      data: {
        ...primary,
        driverName: createHighConfidenceField('JOHN DOE'),
        generator: {
          name: createHighConfidenceField('ACME LTDA'),
          taxId: createHighConfidenceField('12.345.678/0001-90'),
        },
        hauler: entity('', 'HAULER LTDA'),
        issueDate: createHighConfidenceField('01/02/2024'),
        lowConfidenceFields: ['wasteTypes[0].code', 'hauler.taxId'],
      },
      outcome: 'filled',
    });
  });

  it('should take the text layer entries when OCR read none', () => {
    const documentNumber = createHighConfidenceField('MTR-001');
    const wasteTypes = [
      {
        code: createHighConfidenceField('200108'),
        quantity: createLowConfidenceField(undefined),
      },
    ];

    expect(
      mergeTextLayerFields(
        stubData({ documentNumber }),
        stubData({ documentNumber, wasteTypes }),
      ),
    ).toEqual({
      data: stubData({ documentNumber, wasteTypes }, [
        'wasteTypes[0].quantity',
      ]),
      outcome: 'filled',
    });
  });

  it('should not fill from a low or empty text layer value', () => {
    const primary = stubData(
      {
        documentNumber: createHighConfidenceField('MTR-001'),
        driverName: createLowConfidenceField('JOH'),
      },
      ['driverName'],
    );
    const textLayer = stubData({
      documentNumber: createHighConfidenceField('MTR-001'),
      driverName: createLowConfidenceField('JOHN'),
      issueDate: createHighConfidenceField(undefined),
    });

    expect(mergeTextLayerFields(primary, textLayer)).toEqual({
      outcome: 'unverified',
    });
  });

  it('should leave the output unverified when nothing would be filled, even on a disagreement', () => {
    expect(
      mergeTextLayerFields(
        stubData({ documentNumber: createHighConfidenceField('MTR-001') }),
        stubData({ documentNumber: createHighConfidenceField('MTR-002') }),
      ),
    ).toEqual({ outcome: 'unverified' });
  });

  it('should keep a primary value that is not an entity group', () => {
    const primary = stubData({
      documentNumber: createHighConfidenceField('MTR-001'),
      generator: 'unexpected',
    });
    const textLayer = stubData({
      documentNumber: createHighConfidenceField('MTR-001'),
      driverName: createHighConfidenceField('JOHN DOE'),
      generator: entity('12.345.678/0001-90'),
    });

    expect(mergeTextLayerFields(primary, textLayer)).toMatchObject({
      data: { generator: 'unexpected' },
      outcome: 'filled',
    });
  });

  it.each([
    {
      description: 'an anchor disagrees',
      expected: { mismatchedField: 'documentNumber', outcome: 'disagreement' },
      primary: stubData({
        documentNumber: createHighConfidenceField('MTR-001'),
      }),
    },
    {
      description: 'OCR read an empty entry list',
      expected: { outcome: 'unverified' },
      primary: stubData({
        documentNumber: createHighConfidenceField('MTR-002'),
        wasteTypes: [],
      }),
    },
  ])(
    'should not take the text layer entries when $description',
    ({ expected, primary }) => {
      expect(
        mergeTextLayerFields(
          primary,
          stubData({
            documentNumber: createHighConfidenceField('MTR-002'),
            wasteTypes: [{ code: createHighConfidenceField('200108') }],
          }),
        ),
      ).toEqual(expected);
    },
  );

  it('should report the first disagreeing anchor', () => {
    const primary = stubData({
      documentNumber: createHighConfidenceField('MTR-001'),
      generator: entity('12.345.678/0001-90'),
    });
    const textLayer = stubData({
      documentNumber: createHighConfidenceField('MTR-001'),
      driverName: createHighConfidenceField('JOHN DOE'),
      generator: entity('99.345.678/0001-90'),
    });

    expect(mergeTextLayerFields(primary, textLayer)).toEqual({
      mismatchedField: 'generator.taxId',
      outcome: 'disagreement',
    });
  });

  it.each([
    {
      description: 'OCR read no anchor with high confidence',
      primary: stubData({ documentNumber: createLowConfidenceField('MTR') }),
      textLayer: stubData({
        documentNumber: createHighConfidenceField('MTR-001'),
      }),
    },
    {
      description: 'the only anchors hold no letters or digits',
      primary: stubData({ documentNumber: createHighConfidenceField('-') }),
      textLayer: stubData({
        documentNumber: createHighConfidenceField('.'),
        driverName: createHighConfidenceField('JOHN DOE'),
      }),
    },
    {
      description: 'the text layer lacks the anchor OCR read',
      primary: stubData({ generator: entity('12.345.678/0001-90') }),
      textLayer: stubData({
        driverName: createHighConfidenceField('JOHN DOE'),
        generator: entity(''),
      }),
    },
  ])(
    'should leave the output unverified when $description',
    ({ primary, textLayer }) => {
      expect(mergeTextLayerFields(primary, textLayer)).toEqual({
        outcome: 'unverified',
      });
    },
  );
});

describe('mergeTextLayerFields with blank fields', () => {
  const documentNumber = createHighConfidenceField('MTR-001');
  const blankTransportDate = stubData({
    documentNumber,
    transportDate: createBlankField(''),
  });

  it('should confirm an explicitly blank field opted into text-layer reconciliation', () => {
    const primary = stubData(
      { documentNumber, transportDate: createLowConfidenceField('') },
      ['transportDate'],
    );

    expect(
      mergeTextLayerFields(primary, blankTransportDate, ['transportDate']),
    ).toEqual({
      data: { ...blankTransportDate, blankFields: ['transportDate'] },
      outcome: 'filled',
    });
  });

  it.each([
    { date: undefined, field: 'absent' },
    { date: createBlankField(''), field: 'already blank' },
    {
      date: createHighConfidenceField('15/03/2024'),
      field: 'read with high confidence',
    },
    {
      date: createLowConfidenceField('15/03/2024'),
      field: 'read with low confidence',
    },
    {
      date: createLowConfidenceField('', '1S/O3/2024'),
      field: 'read without a parsed value',
    },
  ])('should retain a primary field that is $field', ({ date }) => {
    expect(
      mergeTextLayerFields(
        stubData({ documentNumber, transportDate: date }),
        blankTransportDate,
        ['transportDate'],
      ),
    ).toEqual({ outcome: 'unverified' });
  });

  it('should leave a low-confidence field alone when the text layer has no explicit blank', () => {
    const date = {
      documentNumber,
      transportDate: createLowConfidenceField(''),
    };

    expect(
      mergeTextLayerFields(stubData(date), stubData(date), ['transportDate']),
    ).toEqual({ outcome: 'unverified' });
  });

  it('should keep a blank field the text layer cannot fill and drop one it fills', () => {
    const primary = {
      ...stubData({
        documentNumber: createHighConfidenceField('MTR-001'),
        issueDate: createBlankField(''),
        transportDate: createBlankField(''),
      }),
      blankFields: ['issueDate', 'transportDate'],
    };
    const textLayer = stubData({
      documentNumber: createHighConfidenceField('MTR-001'),
      issueDate: createHighConfidenceField('01/02/2024'),
      transportDate: createBlankField(''),
    });

    const result = mergeTextLayerFields(primary, textLayer);

    expect(result).toMatchObject({
      data: {
        blankFields: ['transportDate'],
        issueDate: createHighConfidenceField('01/02/2024'),
        lowConfidenceFields: [],
      },
      outcome: 'filled',
    });
  });
});

describe('applyTextLayerMerge', () => {
  const otherReason = { code: 'LOW_LAYOUT_MATCH_SCORE', description: 'other' };
  const output = {
    data: stubData({}, ['driverName', 'issueDate']),
    reviewReasons: [
      lowConfidenceReviewReason('driverName'),
      otherReason,
      lowConfidenceReviewReason('issueDate'),
    ],
    reviewRequired: true,
  };

  it('should keep other reasons, drop cleared ones and add new ones', () => {
    const data = stubData({}, ['issueDate', 'hauler.taxId']);

    expect(applyTextLayerMerge(output, { data, outcome: 'filled' })).toEqual({
      data,
      reviewReasons: [
        otherReason,
        lowConfidenceReviewReason('issueDate'),
        lowConfidenceReviewReason('hauler.taxId'),
      ],
      reviewRequired: true,
    });
  });

  it('should clear review when every reason is resolved', () => {
    const resolved = {
      ...output,
      reviewReasons: [lowConfidenceReviewReason('driverName')],
    };
    const data = stubData({});

    expect(
      applyTextLayerMerge(resolved, { data, outcome: 'filled' }),
    ).toMatchObject({ data, reviewReasons: [], reviewRequired: false });
  });

  it('should rebuild blank field reasons from the merged data', () => {
    const blankOutput = {
      ...output,
      reviewReasons: [
        blankFieldReviewReason('issueDate'),
        blankFieldReviewReason('transportDate'),
      ],
    };
    const data = { ...stubData({}), blankFields: ['transportDate'] };

    expect(
      applyTextLayerMerge(blankOutput, { data, outcome: 'filled' }),
    ).toMatchObject({
      reviewReasons: [blankFieldReviewReason('transportDate')],
      reviewRequired: true,
    });
  });

  it('should return the output unchanged when unverified', () => {
    expect(applyTextLayerMerge(output, { outcome: 'unverified' })).toBe(output);
  });
});
