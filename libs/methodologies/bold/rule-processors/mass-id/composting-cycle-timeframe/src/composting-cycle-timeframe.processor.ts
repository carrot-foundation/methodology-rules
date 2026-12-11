import type { EvaluateResultOutput } from '@carrot-fndn/shared/rule/standard-data-processor';

import { isNil } from '@carrot-fndn/shared/helpers';
import { getFinalDropOff } from '@carrot-fndn/shared/methodologies/bold/getters';
import {
  and,
  eventLabelIsAnyOf,
  eventNameIsAnyOf,
} from '@carrot-fndn/shared/methodologies/bold/predicates';
import { ParentDocumentRuleProcessor } from '@carrot-fndn/shared/methodologies/bold/processors';
import {
  type BoldDocument,
  type BoldDocumentEvent,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { differenceInDays, differenceInMilliseconds, parseISO } from 'date-fns';
import { millisecondsInDay, millisecondsInHour } from 'date-fns/constants';

import {
  COMPOSTING_CYCLE_MAX_DAYS,
  COMPOSTING_CYCLE_MIN_DAYS,
  RESULT_COMMENTS,
} from './composting-cycle-timeframe.constants';
import { COMPOSTING_CYCLE_TIMEFRAME_FINDINGS } from './composting-cycle-timeframe.findings';

const { ACTOR, RECYCLED } = BoldDocumentEventName;
const { RECYCLER } = BoldDocumentEventLabel;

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

    const parsedRecycledDate = parseISO(recycledDate);
    const parsedDropOffDate = parseISO(dropOffDate);
    const elapsedMs = differenceInMilliseconds(
      parsedRecycledDate,
      parsedDropOffDate,
    );
    const difference = differenceInDays(parsedRecycledDate, parsedDropOffDate);

    // The tolerance intentionally relaxes the limits for timestamp jitter between recorded events.
    const meetsMinimum =
      elapsedMs >=
      COMPOSTING_CYCLE_MIN_DAYS * millisecondsInDay - millisecondsInHour;
    const meetsMaximum =
      elapsedMs <=
      COMPOSTING_CYCLE_MAX_DAYS * millisecondsInDay + millisecondsInHour;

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
    const recycler = document.externalEvents?.find(
      and(eventLabelIsAnyOf([RECYCLER]), eventNameIsAnyOf([ACTOR])),
    );
    const { event, isAtRecycler } = getFinalDropOff(document, recycler);
    const recycledEvent = document.externalEvents?.find(
      eventNameIsAnyOf([RECYCLED]),
    );

    return {
      dropOffEvent: isAtRecycler ? event : undefined,
      recycledEvent,
    };
  }
}
