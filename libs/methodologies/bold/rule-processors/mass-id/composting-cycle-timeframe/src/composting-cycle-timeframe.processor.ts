import type { EvaluateResultOutput } from '@carrot-fndn/shared/rule/standard-data-processor';

import { isNil } from '@carrot-fndn/shared/helpers';
import { eventNameIsAnyOf } from '@carrot-fndn/shared/methodologies/bold/predicates';
import { ParentDocumentRuleProcessor } from '@carrot-fndn/shared/methodologies/bold/processors';
import {
  type BoldDocument,
  type BoldDocumentEvent,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { differenceInMilliseconds, parseISO } from 'date-fns';
import { millisecondsInDay } from 'date-fns/constants';

import {
  COMPOSTING_CYCLE_MAX_DAYS,
  COMPOSTING_CYCLE_MIN_DAYS,
  RESULT_COMMENTS,
} from './composting-cycle-timeframe.constants';
import { COMPOSTING_CYCLE_TIMEFRAME_FINDINGS } from './composting-cycle-timeframe.findings';

const { DROP_OFF, RECYCLED } = BoldDocumentEventName;

type Subject = {
  dropOffEvent?: BoldDocumentEvent | undefined;
  recycledEvent?: BoldDocumentEvent | undefined;
};

export class CompostingCycleTimeframeProcessor extends ParentDocumentRuleProcessor<Subject> {
  protected override evaluateResult({
    dropOffEvent,
    recycledEvent,
  }: Subject): EvaluateResultOutput {
    const dropOffDate = dropOffEvent?.externalCreatedAt;
    const recycledDate = recycledEvent?.externalCreatedAt;

    if (isNil(dropOffDate)) {
      return {
        ...COMPOSTING_CYCLE_TIMEFRAME_FINDINGS.result(
          'FAILED.MISSING_DROP_OFF_EVENT',
        ),
        resultStatus: 'FAILED',
      };
    }

    if (isNil(recycledDate)) {
      return {
        ...COMPOSTING_CYCLE_TIMEFRAME_FINDINGS.result(
          'FAILED.MISSING_RECYCLED_EVENT',
        ),
        resultStatus: 'FAILED',
      };
    }

    const elapsedMs = differenceInMilliseconds(
      parseISO(recycledDate),
      parseISO(dropOffDate),
    );
    const difference = Number((elapsedMs / millisecondsInDay).toFixed(8));
    const meetsMinimum =
      elapsedMs >= COMPOSTING_CYCLE_MIN_DAYS * millisecondsInDay;
    const meetsMaximum =
      elapsedMs <= COMPOSTING_CYCLE_MAX_DAYS * millisecondsInDay;

    if (meetsMinimum && meetsMaximum) {
      return {
        resultComment:
          RESULT_COMMENTS.passed.TIMEFRAME_WITHIN_RANGE(difference),
        resultStatus: 'PASSED',
      };
    }

    return {
      ...COMPOSTING_CYCLE_TIMEFRAME_FINDINGS.result(
        'FAILED.TIMEFRAME_OUT_OF_RANGE',
        difference,
      ),
      resultStatus: 'FAILED',
    };
  }

  protected override getRuleSubject(
    document: BoldDocument,
  ): Subject | undefined {
    const dropOffEvent = document.externalEvents?.find(
      eventNameIsAnyOf([DROP_OFF]),
    );
    const recycledEvent = document.externalEvents?.find(
      eventNameIsAnyOf([RECYCLED]),
    );

    return {
      dropOffEvent,
      recycledEvent,
    };
  }
}
