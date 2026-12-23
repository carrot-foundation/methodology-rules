import type { EvaluateResultOutput } from '@carrot-fndn/shared/rule/standard-data-processor';

import { isNil } from '@carrot-fndn/shared/helpers';
import { getEventAttributeValue } from '@carrot-fndn/shared/methodologies/bold/getters';
import { eventNameIsAnyOf } from '@carrot-fndn/shared/methodologies/bold/predicates';
import { ParentDocumentRuleProcessor } from '@carrot-fndn/shared/methodologies/bold/processors';
import {
  BoldAttributeName,
  type BoldDocument,
  BoldDocumentCategory,
  BoldDocumentEventName,
  BoldDocumentType,
  MassIDOrganicSubtype,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { getWasteSubtypeClassificationEvidence } from '@carrot-fndn/shared/methodologies/bold/utils';
import {
  joinRenderedFindings,
  type RenderedRuleFinding,
} from '@carrot-fndn/shared/rule/result';
import { DocumentStatus, MeasurementUnit } from '@carrot-fndn/shared/types';

import { RESULT_COMMENTS } from './mass-id-qualifications.constants';
import { MASS_ID_QUALIFICATIONS_FINDINGS } from './mass-id-qualifications.findings';
import { getWasteTypeEvidence } from './mass-id-qualifications.helpers';

const ALLOWED_SUBTYPES: string[] = Object.values(MassIDOrganicSubtype);

const { MASS_ID } = BoldDocumentCategory;
const { KG } = MeasurementUnit;
const { ORGANIC } = BoldDocumentType;

export class MassIDQualificationsProcessor extends ParentDocumentRuleProcessor<BoldDocument> {
  protected override evaluateResult(
    document: BoldDocument,
  ): EvaluateResultOutput | Promise<EvaluateResultOutput> {
    const isCancelled = document.status === DocumentStatus.CANCELLED;
    const cancelledFinding = MASS_ID_QUALIFICATIONS_FINDINGS.render(
      'FAILED.CANCELLED_MASS_ID',
    );
    const requiredFieldFailure = this.getRequiredFieldFailure(document);

    if (requiredFieldFailure) {
      return {
        ...joinRenderedFindings([
          requiredFieldFailure,
          ...(isCancelled ? [cancelledFinding] : []),
        ]),
        resultStatus: 'FAILED',
      };
    }

    const isValidType = document.type === ORGANIC.valueOf();
    const isValidSubtype = this.isValidSubtype(document.subtype);
    const validationCriteria = [
      {
        failure: MASS_ID_QUALIFICATIONS_FINDINGS.render(
          'FAILED.INVALID_CATEGORY',
          document.category,
        ),
        isValid: document.category === MASS_ID.valueOf(),
      },
      {
        failure: MASS_ID_QUALIFICATIONS_FINDINGS.render(
          'FAILED.INVALID_TYPE',
          document.type!,
        ),
        isValid: isValidType,
      },
      {
        failure: MASS_ID_QUALIFICATIONS_FINDINGS.render(
          'FAILED.INVALID_MEASUREMENT_UNIT',
          document.measurementUnit,
        ),
        isValid: document.measurementUnit === KG.valueOf(),
      },
      {
        failure: MASS_ID_QUALIFICATIONS_FINDINGS.render(
          'FAILED.INVALID_VALUE',
          document.currentValue,
        ),
        isValid: document.currentValue > 0,
      },
      {
        failure: MASS_ID_QUALIFICATIONS_FINDINGS.render(
          'FAILED.INVALID_SUBTYPE',
          document.subtype,
        ),
        isValid: isValidSubtype,
      },
      {
        failure: cancelledFinding,
        isValid: !isCancelled,
      },
    ];

    const failures = validationCriteria
      .filter(({ isValid }) => !isValid)
      .map(({ failure }) => failure);

    if (failures.length === 0) {
      return {
        resultComment: RESULT_COMMENTS.passed.VALID_QUALIFICATIONS,
        resultStatus: 'PASSED',
      };
    }

    const localWasteClassificationId = getEventAttributeValue(
      document.externalEvents?.find(
        eventNameIsAnyOf([BoldDocumentEventName.PICK_UP]),
      ),
      BoldAttributeName.LOCAL_WASTE_CLASSIFICATION_ID,
    );

    return {
      ...joinRenderedFindings(failures),
      ...(!(isValidType && isValidSubtype) && {
        resultContent: {
          crossValidation: {
            ...(!isValidType &&
              getWasteTypeEvidence({
                localWasteClassificationId,
                type: document.type!,
              })),
            ...(!isValidSubtype &&
              getWasteSubtypeClassificationEvidence({
                localWasteClassificationId,
                subtype: document.subtype,
              })),
          },
        },
      }),
      resultStatus: 'FAILED',
    };
  }

  protected override getRuleSubject(
    document: BoldDocument,
  ): BoldDocument | undefined {
    return document;
  }

  private getRequiredFieldFailure(
    document: BoldDocument,
  ): RenderedRuleFinding | undefined {
    if (isNil(document.type)) {
      return MASS_ID_QUALIFICATIONS_FINDINGS.render(
        'ERROR.DOCUMENT_TYPE_NOT_FOUND',
      );
    }

    if (isNil(document.subtype)) {
      return MASS_ID_QUALIFICATIONS_FINDINGS.render(
        'ERROR.DOCUMENT_SUBTYPE_NOT_FOUND',
      );
    }

    return undefined;
  }

  private isValidSubtype(subtype: string | undefined): boolean {
    if (!subtype) {
      return false;
    }

    return ALLOWED_SUBTYPES.includes(subtype);
  }
}
