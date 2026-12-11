import { loadDocument } from '@carrot-fndn/shared/methodologies/bold/io-helpers';
import {
  expectRuleFindings,
  stubBoldMassIDDocument,
} from '@carrot-fndn/shared/methodologies/bold/testing';
import { type RuleOutput } from '@carrot-fndn/shared/rule/types';
import { stubRuleInput } from '@carrot-fndn/shared/testing';
import { differenceInDays, parseISO } from 'date-fns';

import { RESULT_COMMENTS } from './composting-cycle-timeframe.constants';
import { COMPOSTING_CYCLE_TIMEFRAME_FINDINGS } from './composting-cycle-timeframe.findings';
import { CompostingCycleTimeframeProcessor } from './composting-cycle-timeframe.processor';
import {
  compostingCycleTimeframeTestCases,
  stubCompostingCycleEvents,
} from './composting-cycle-timeframe.test-cases';

vi.mock('@carrot-fndn/shared/methodologies/bold/io-helpers');

describe('CompostingCycleTimeframeProcessor', () => {
  const ruleDataProcessor = new CompostingCycleTimeframeProcessor();

  const documentLoaderService = vi.mocked(loadDocument);

  it.each(
    compostingCycleTimeframeTestCases.map((testCase) => {
      let resultComment: string;

      if (!testCase.dropOffEventDate) {
        resultComment = RESULT_COMMENTS.failed.MISSING_DROP_OFF_EVENT;
      } else if (testCase.recycledEventDate) {
        const days = differenceInDays(
          parseISO(testCase.recycledEventDate),
          parseISO(testCase.dropOffEventDate),
        );

        resultComment =
          testCase.resultStatus === 'PASSED'
            ? RESULT_COMMENTS.passed.TIMEFRAME_WITHIN_RANGE(days)
            : RESULT_COMMENTS.failed.TIMEFRAME_OUT_OF_RANGE(days);
      } else {
        resultComment = RESULT_COMMENTS.failed.MISSING_RECYCLED_EVENT;
      }

      return {
        ...testCase,
        resultComment,
      };
    }),
  )(
    `should validate time interval between events - $scenario`,
    async (testCase) => {
      const { resultComment, resultStatus } = testCase;
      const ruleInput = stubRuleInput();
      const document = stubBoldMassIDDocument({
        externalEventsMap: stubCompostingCycleEvents(testCase),
      });

      documentLoaderService.mockResolvedValueOnce(document);

      const ruleOutput = await ruleDataProcessor.process(ruleInput);

      const expectedRuleOutput: RuleOutput = {
        requestId: ruleInput.requestId,
        responseToken: ruleInput.responseToken,
        responseUrl: ruleInput.responseUrl,
        resultComment,
        resultStatus,
      };

      expect(
        expectRuleFindings(ruleOutput, COMPOSTING_CYCLE_TIMEFRAME_FINDINGS),
      ).toEqual(expectedRuleOutput);
    },
  );
});
