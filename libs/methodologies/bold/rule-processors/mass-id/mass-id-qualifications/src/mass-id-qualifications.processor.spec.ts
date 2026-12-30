import { loadDocument } from '@carrot-fndn/shared/methodologies/bold/io-helpers';
import {
  BoldStubsBuilder,
  expectRuleFindings,
  stubBoldMassIDPickUpEvent,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import {
  BoldAttributeName,
  BoldDocumentEventName,
  MassIDOrganicSubtype,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { type RuleOutput } from '@carrot-fndn/shared/rule/types';
import { stubEnumValue, stubRuleInput } from '@carrot-fndn/shared/testing';
import { DocumentStatus } from '@carrot-fndn/shared/types';

import { MASS_ID_QUALIFICATIONS_FINDINGS } from './mass-id-qualifications.findings';
import { MassIDQualificationsProcessor } from './mass-id-qualifications.processor';
import { massIDQualificationsTestCases } from './mass-id-qualifications.test-cases';

vi.mock('@carrot-fndn/shared/methodologies/bold/io-helpers');

describe('MassIDQualificationsProcessor', () => {
  const ruleDataProcessor = new MassIDQualificationsProcessor();

  const documentLoaderService = vi.mocked(loadDocument);

  describe('isValidSubtype', () => {
    it('should return false when subtype is undefined', () => {
      const result = ruleDataProcessor['isValidSubtype'](undefined);

      expect(result).toBe(false);
    });

    it('should return true when subtype is in MassIDOrganicSubtype enum', () => {
      const validSubtype = stubEnumValue(MassIDOrganicSubtype);
      const result = ruleDataProcessor['isValidSubtype'](validSubtype);

      expect(result).toBe(true);
    });

    it('should return false when subtype is not in MassIDOrganicSubtype enum', () => {
      const result = ruleDataProcessor['isValidSubtype'](
        'THIS_IS_DEFINITELY_NOT_IN_MASS_SUBTYPE_ENUM',
      );

      expect(result).toBe(false);
    });
  });

  it.each(massIDQualificationsTestCases)(
    'should return $resultStatus when $scenario',
    async ({
      expectedFindingCodes,
      massIDDocument,
      resultComment,
      resultContent,
      resultStatus,
    }) => {
      const ruleInput = stubRuleInput();

      documentLoaderService.mockResolvedValueOnce(massIDDocument);

      const ruleOutput = await ruleDataProcessor.process(ruleInput);

      const expectedRuleOutput: RuleOutput = {
        requestId: ruleInput.requestId,
        responseToken: ruleInput.responseToken,
        responseUrl: ruleInput.responseUrl,
        resultComment,
        resultStatus,
        ...(resultContent && { resultContent }),
      };

      expect(
        expectRuleFindings(ruleOutput, MASS_ID_QUALIFICATIONS_FINDINGS),
      ).toEqual(expectedRuleOutput);

      const findings = expectedFindingCodes?.map((code) =>
        expect.objectContaining({ code }),
      );

      expect(ruleOutput).toMatchObject({
        resultStatus,
        ...(findings && { resultContent: { findings } }),
      });
    },
  );

  it.each([
    {
      cdmCode: '8.3',
      expectedSubtype: '“Food, Food Waste and Beverages” ou “Tobacco”',
      localWasteClassificationId: '02 01 03',
      scenario: 'the subtype the classification code expects',
    },
    {
      cdmCode: '8.6',
      expectedSubtype:
        'nenhum: a categoria CDM 8.6 não é aceita pela metodologia',
      localWasteClassificationId: '20 01 02',
      scenario: 'no eligible subtype for a non-organic CDM category',
    },
  ])(
    'should report $scenario as evidence of an invalid subtype',
    async ({ cdmCode, expectedSubtype, localWasteClassificationId }) => {
      const { massIDDocument } = new BoldStubsBuilder()
        .createMassIDDocuments({
          externalEventsMap: {
            [BoldDocumentEventName.PICK_UP]: stubBoldMassIDPickUpEvent({
              metadataAttributes: [
                [
                  BoldAttributeName.LOCAL_WASTE_CLASSIFICATION_ID,
                  localWasteClassificationId,
                ],
              ],
            }),
          },
        })
        .build();

      documentLoaderService.mockResolvedValueOnce({
        ...massIDDocument,
        subtype: 'Unlisted Subtype',
      });

      const ruleOutput = await ruleDataProcessor.process(stubRuleInput());

      expect(ruleOutput.resultContent?.['crossValidation']).toEqual({
        cdmCode,
        expectedSubtype,
        localWasteClassificationId,
        subtype: 'Unlisted Subtype',
      });
    },
  );

  it('should say the Ibama code is missing when the pick-up has no classification code', async () => {
    const { massIDDocument } = new BoldStubsBuilder()
      .createMassIDDocuments()
      .build();

    documentLoaderService.mockResolvedValueOnce({
      ...massIDDocument,
      externalEvents: massIDDocument.externalEvents?.filter(
        ({ name }) => name !== BoldDocumentEventName.PICK_UP.toString(),
      ),
      subtype: 'Unlisted Subtype',
    });

    const ruleOutput = await ruleDataProcessor.process(stubRuleInput());

    expect(ruleOutput.resultContent?.['crossValidation']).toStrictEqual({
      expectedSubtype:
        'nenhum: o código Ibama não foi informado ou não é aceito',
      subtype: 'Unlisted Subtype',
    });
  });

  it('should report the sent type and Ibama code, without subtype evidence, when only the type is invalid', async () => {
    const { massIDDocument } = new BoldStubsBuilder()
      .createMassIDDocuments({
        externalEventsMap: {
          [BoldDocumentEventName.PICK_UP]: stubBoldMassIDPickUpEvent({
            metadataAttributes: [
              [BoldAttributeName.LOCAL_WASTE_CLASSIFICATION_ID, '02 01 03'],
            ],
          }),
        },
      })
      .build();

    documentLoaderService.mockResolvedValueOnce({
      ...massIDDocument,
      subtype: MassIDOrganicSubtype.TOBACCO,
      type: 'Loss',
    });

    const ruleOutput = await ruleDataProcessor.process(stubRuleInput());

    expect(ruleOutput.resultContent?.['crossValidation']).toStrictEqual({
      localWasteClassificationId: '02 01 03',
      type: 'Loss',
    });
  });

  it('should report only the sent type when the pick-up has no classification code', async () => {
    const { massIDDocument } = new BoldStubsBuilder()
      .createMassIDDocuments()
      .build();

    documentLoaderService.mockResolvedValueOnce({
      ...massIDDocument,
      externalEvents: massIDDocument.externalEvents?.filter(
        ({ name }) => name !== BoldDocumentEventName.PICK_UP.toString(),
      ),
      type: 'Loss',
    });

    const ruleOutput = await ruleDataProcessor.process(stubRuleInput());

    expect(ruleOutput.resultContent?.['crossValidation']).toStrictEqual({
      type: 'Loss',
    });
  });

  it('should attach no cross-validation when only the measurement unit is invalid', async () => {
    const { massIDDocument } = new BoldStubsBuilder()
      .createMassIDDocuments()
      .build();

    documentLoaderService.mockResolvedValueOnce({
      ...massIDDocument,
      measurementUnit: 'INVALID_UNIT',
    });

    const ruleOutput = await ruleDataProcessor.process(stubRuleInput());

    expect(ruleOutput.resultContent).not.toHaveProperty('crossValidation');
  });

  it('should declare the type and Ibama code as the invalid type evidence', () => {
    const declaration = MASS_ID_QUALIFICATIONS_FINDINGS.declarations.find(
      ({ finding }) =>
        finding.code === 'mass-id-qualifications.FAILED.INVALID_TYPE',
    );

    expect(declaration?.meta.evidence).toStrictEqual([
      { field: 'type', label: 'Tipo enviado', source: 'CROSS_VALIDATION' },
      {
        field: 'localWasteClassificationId',
        label: 'Código Ibama',
        source: 'CROSS_VALIDATION',
      },
    ]);
  });

  it('should return one finding per joined failure message in the same order', async () => {
    const { massIDDocument } = new BoldStubsBuilder()
      .createMassIDDocuments()
      .build();

    documentLoaderService.mockResolvedValueOnce({
      ...massIDDocument,
      status: DocumentStatus.OPEN,
      subtype: 'INVALID_SUBTYPE',
      type: 'INVALID_TYPE',
    });

    const ruleOutput = await ruleDataProcessor.process(stubRuleInput());

    expect(ruleOutput.resultContent?.['findings']).toEqual([
      MASS_ID_QUALIFICATIONS_FINDINGS.finding('FAILED.INVALID_TYPE'),
      MASS_ID_QUALIFICATIONS_FINDINGS.finding('FAILED.INVALID_SUBTYPE'),
    ]);
  });
});
