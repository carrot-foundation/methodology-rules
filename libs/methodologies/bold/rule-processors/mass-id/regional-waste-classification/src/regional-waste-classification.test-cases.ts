import type { RuleTestCase } from '@carrot-fndn/shared/rule/types';
import type { PartialDeep } from 'type-fest';

import {
  type BoldExternalEventsObject,
  stubAddress,
  stubBoldMassIDPickUpEvent,
  stubDocumentEvent,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  type BoldDocument,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
  MassIDOrganicSubtype,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { WASTE_CLASSIFICATION_CODES } from '@carrot-fndn/shared/methodologies/bold/utils';
import { type AnyObject } from '@carrot-fndn/shared/types';
import { faker } from '@faker-js/faker';

import { RESULT_COMMENTS } from './regional-waste-classification.constants';

const {
  LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
  LOCAL_WASTE_CLASSIFICATION_ID,
} = BoldAttributeName;

const { ACTOR, PICK_UP } = BoldDocumentEventName;
const { RECYCLER } = BoldDocumentEventLabel;

const randomId = faker.lorem.word();
const randomDescription = faker.lorem.sentence();
const brazilianRecyclerEvent = stubDocumentEvent({
  address: stubAddress({
    countryCode: 'BR',
  }),
  label: RECYCLER,
  name: ACTOR,
});
const americanRecyclerEvent = stubDocumentEvent({
  address: stubAddress({
    countryCode: 'US',
  }),
  label: RECYCLER,
  name: ACTOR,
});

interface RegionalWasteClassificationTestCase extends RuleTestCase {
  events: BoldExternalEventsObject;
  partialDocument: PartialDeep<BoldDocument>;
  resultContent: AnyObject | undefined;
}

const subtypeEvidenceCase = ({
  cdmCode,
  expectedSubtype,
  localWasteClassificationId,
  resultComment,
  scenario,
  subtype,
}: {
  cdmCode: string;
  expectedSubtype: string;
  localWasteClassificationId: keyof typeof WASTE_CLASSIFICATION_CODES.BR;
  resultComment: string;
  scenario: string;
  subtype: string;
}): RegionalWasteClassificationTestCase => {
  const { description } =
    WASTE_CLASSIFICATION_CODES.BR[localWasteClassificationId];

  return {
    events: {
      [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
      [PICK_UP]: stubBoldMassIDPickUpEvent({
        metadataAttributes: [
          [LOCAL_WASTE_CLASSIFICATION_ID, localWasteClassificationId],
          [LOCAL_WASTE_CLASSIFICATION_DESCRIPTION, description],
        ],
      }),
    },
    partialDocument: { subtype },
    resultComment,
    resultContent: {
      crossValidation: {
        cdmCode,
        expectedSubtype,
        localWasteClassificationId,
        subtype,
      },
      description,
      id: localWasteClassificationId,
      recyclerCountryCode: 'BR',
      subtype,
    },
    resultStatus: 'FAILED',
    scenario,
  };
};

export const regionalWasteClassificationTestCases: RegionalWasteClassificationTestCase[] =
  [
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 01'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description,
            ],
          ],
        }),
      },
      manifestExample: true,
      partialDocument: {
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description,
        id: '02 01 01',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultStatus: 'PASSED',
      scenario:
        'The local waste classification ID and description match a local waste classification code with matching subtype',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '19 08 12'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['19 08 12'].description,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.OTHERS_IF_ORGANIC,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['19 08 12'].description,
        id: '19 08 12',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.OTHERS_IF_ORGANIC,
      },
      resultStatus: 'PASSED',
      scenario:
        'The Others (if organic) subtype matches the 19 08 12 classification code (CDM 8.7D)',
    },
    subtypeEvidenceCase({
      cdmCode: '8.7D',
      expectedSubtype: '“Others (if organic)”',
      localWasteClassificationId: '19 08 12',
      resultComment: RESULT_COMMENTS.failed.INVALID_SUBTYPE_CDM_CODE_MISMATCH,
      scenario:
        'The Industrial Sludge subtype does not match the 19 08 12 classification code (CDM 8.7D)',
      subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
    }),
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '020101'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description,
        id: '020101',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultStatus: 'PASSED',
      scenario:
        'The local waste classification ID and description match the local waste classification code without spaces with matching subtype',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 01'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              `***${WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description} - (*)`,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: `***${WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description} - (*)`,
        id: '02 01 01',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultStatus: 'PASSED',
      scenario:
        'The local waste classification description has leading/trailing special characters but matches after normalization with matching subtype',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, undefined],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultComment: RESULT_COMMENTS.failed.CLASSIFICATION_ID_MISSING,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description,
        id: undefined,
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultStatus: 'FAILED',
      scenario: 'The local waste classification ID is missing',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 01'],
            [LOCAL_WASTE_CLASSIFICATION_DESCRIPTION, undefined],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultComment: RESULT_COMMENTS.failed.CLASSIFICATION_DESCRIPTION_MISSING,
      resultContent: {
        description: undefined,
        id: '02 01 01',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultStatus: 'FAILED',
      scenario: 'The local waste classification description is missing',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 02'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              'Residuos de tecidos animais',
            ],
          ],
        }),
      },
      manifestExample: true,
      partialDocument: {
        subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: 'Residuos de tecidos animais',
        id: '02 01 02',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
      },
      resultStatus: 'PASSED',
      scenario:
        'The local waste classification description matches after normalization (accent stripped)',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 01'],
            [LOCAL_WASTE_CLASSIFICATION_DESCRIPTION, randomDescription],
          ],
        }),
      },
      manifestExample: true,
      partialDocument: {
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultComment: RESULT_COMMENTS.failed.INVALID_CLASSIFICATION_DESCRIPTION,
      resultContent: {
        crossValidation: {
          expectedDescription:
            WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description,
          localWasteClassificationId: '02 01 01',
        },
        description: randomDescription,
        id: '02 01 01',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultStatus: 'FAILED',
      scenario:
        'The local waste classification description does not match the expected local waste classification code',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '20 01 25'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              'Óleos e gorduras vegetais alimentares',
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: 'Óleos e gorduras vegetais alimentares',
        id: '20 01 25',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
      },
      resultStatus: 'PASSED',
      scenario:
        'The local waste classification description is a SINIR-MTR variant of the CONAMA entry (Dice 0.857 >= 0.85 threshold)',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: americanRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 01'],
            [LOCAL_WASTE_CLASSIFICATION_DESCRIPTION, randomDescription],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultComment: RESULT_COMMENTS.failed.UNSUPPORTED_COUNTRY('US'),
      resultContent: {
        description: randomDescription,
        id: '02 01 01',
        recyclerCountryCode: 'US',
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultStatus: 'FAILED',
      scenario: 'The recycler is not from Brazil',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, randomId],
            [LOCAL_WASTE_CLASSIFICATION_DESCRIPTION, randomDescription],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultComment: RESULT_COMMENTS.failed.INVALID_CLASSIFICATION_ID,
      resultContent: {
        description: randomDescription,
        id: randomId,
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.INDUSTRIAL_SLUDGE,
      },
      resultStatus: 'FAILED',
      scenario: 'The local waste classification ID is not valid',
    },
    subtypeEvidenceCase({
      cdmCode: '8.7B',
      expectedSubtype: '“Industrial Sludge”',
      localWasteClassificationId: '02 01 01',
      resultComment: RESULT_COMMENTS.failed.INVALID_SUBTYPE_CDM_CODE_MISMATCH,
      scenario:
        'The subtype does not match the CDM_CODE for the provided classification ID',
      subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
    }),
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '20 01 01'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['20 01 01'].description,
            ],
          ],
        }),
      },
      partialDocument: { subtype: 'Pulp, Paper and Cardboard' },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['20 01 01'].description,
        id: '20 01 01',
        recyclerCountryCode: 'BR',
        subtype: 'Pulp, Paper and Cardboard',
      },
      resultStatus: 'PASSED',
      scenario:
        'The Pulp, Paper and Cardboard subtype matches the 20 01 01 classification code (CDM 8.2)',
    },
    subtypeEvidenceCase({
      cdmCode: '8.2',
      expectedSubtype: '“Pulp, Paper and Cardboard”',
      localWasteClassificationId: '20 01 01',
      resultComment: RESULT_COMMENTS.failed.INVALID_SUBTYPE_CDM_CODE_MISMATCH,
      scenario:
        'The paper classification code requires the Pulp, Paper and Cardboard subtype',
      subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
    }),
    ...(['04 02 21', '04 02 22', '20 01 11'] as const).map(
      (textilesId): RegionalWasteClassificationTestCase => ({
        events: {
          [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
          [PICK_UP]: stubBoldMassIDPickUpEvent({
            metadataAttributes: [
              [LOCAL_WASTE_CLASSIFICATION_ID, textilesId],
              [
                LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
                WASTE_CLASSIFICATION_CODES.BR[textilesId].description,
              ],
            ],
          }),
        },
        partialDocument: { subtype: 'Textiles' },
        resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
        resultContent: {
          description: WASTE_CLASSIFICATION_CODES.BR[textilesId].description,
          id: textilesId,
          recyclerCountryCode: 'BR',
          subtype: 'Textiles',
        },
        resultStatus: 'PASSED',
        scenario: `The Textiles subtype matches the ${textilesId} classification code (CDM 8.4)`,
      }),
    ),
    subtypeEvidenceCase({
      cdmCode: '8.4',
      expectedSubtype: '“Textiles”',
      localWasteClassificationId: '20 01 11',
      resultComment: RESULT_COMMENTS.failed.INVALID_SUBTYPE_CDM_CODE_MISMATCH,
      scenario:
        'The textiles classification code requires the Textiles subtype',
      subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
    }),
    subtypeEvidenceCase({
      cdmCode: '8.6',
      expectedSubtype:
        'nenhum: a categoria CDM 8.6 não é aceita pela metodologia',
      localWasteClassificationId: '20 01 02',
      resultComment: RESULT_COMMENTS.failed.INVALID_SUBTYPE_CDM_CODE_MISMATCH,
      scenario:
        'The classification ID belongs to a CDM category with no eligible subtype',
      subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
    }),
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 02'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['02 01 02'].description,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['02 01 02'].description,
        id: '02 01 02',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.FOOD_FOOD_WASTE_AND_BEVERAGES,
      },
      resultStatus: 'PASSED',
      scenario:
        'The subtype matches the CDM_CODE for the provided classification ID',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 07'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['02 01 07'].description,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.WOOD_AND_WOOD_PRODUCTS,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['02 01 07'].description,
        id: '02 01 07',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.WOOD_AND_WOOD_PRODUCTS,
      },
      resultStatus: 'PASSED',
      scenario:
        'The subtype matches the CDM_CODE 8.1 for Wood and Wood Products',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '20 03 04'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['20 03 04'].description,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.DOMESTIC_SLUDGE,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['20 03 04'].description,
        id: '20 03 04',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.DOMESTIC_SLUDGE,
      },
      resultStatus: 'PASSED',
      scenario: 'The subtype matches the CDM_CODE 8.7C for Domestic Sludge',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 99'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['02 01 99'].description,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.OTHERS_IF_ORGANIC,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['02 01 99'].description,
        id: '02 01 99',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.OTHERS_IF_ORGANIC,
      },
      resultStatus: 'PASSED',
      scenario:
        'The Others (if organic) subtype matches the 02 01 99 classification code (CDM 8.7D)',
    },
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 02 03'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['02 02 03'].description,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: MassIDOrganicSubtype.TOBACCO,
      },
      resultComment: RESULT_COMMENTS.passed.VALID_CLASSIFICATION,
      resultContent: {
        description: WASTE_CLASSIFICATION_CODES.BR['02 02 03'].description,
        id: '02 02 03',
        recyclerCountryCode: 'BR',
        subtype: MassIDOrganicSubtype.TOBACCO,
      },
      resultStatus: 'PASSED',
      scenario: 'The Tobacco subtype matches the CDM_CODE 8.3',
    },
    subtypeEvidenceCase({
      cdmCode: '8.7B',
      expectedSubtype: '“Industrial Sludge”',
      localWasteClassificationId: '02 01 01',
      resultComment: RESULT_COMMENTS.failed.INVALID_SUBTYPE_MAPPING,
      scenario: 'The subtype does not map to a valid CDM_CODE',
      subtype: 'Unmapped Subtype',
    }),
    {
      events: {
        [`${ACTOR}-${RECYCLER}`]: brazilianRecyclerEvent,
        [PICK_UP]: stubBoldMassIDPickUpEvent({
          metadataAttributes: [
            [LOCAL_WASTE_CLASSIFICATION_ID, '02 01 01'],
            [
              LOCAL_WASTE_CLASSIFICATION_DESCRIPTION,
              WASTE_CLASSIFICATION_CODES.BR['02 01 01'].description,
            ],
          ],
        }),
      },
      partialDocument: {
        subtype: undefined,
      },
      resultComment: 'Rule not applicable',
      resultContent: undefined,
      resultStatus: 'PASSED',
      scenario: 'The document does not have a subtype (rule not applicable)',
    },
  ];
