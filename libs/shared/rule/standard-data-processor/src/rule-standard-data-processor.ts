import type { AnyObject } from '@carrot-fndn/shared/types';

import { RuleDataProcessor } from '@carrot-fndn/shared/app/types';
import { isNil } from '@carrot-fndn/shared/helpers';
import {
  mapToRuleOutput,
  SHARED_FINDINGS,
} from '@carrot-fndn/shared/rule/result';
import {
  type RuleExecutionContext,
  type RuleFinding,
  type RuleInput,
  type RuleOutput,
  type RuleOutputStatus,
} from '@carrot-fndn/shared/rule/types';

export interface EvaluateResultOutput {
  resultComment?: string | undefined;
  resultContent?: AnyObject;
  resultFindings?: RuleFinding[] | undefined;
  resultStatus: RuleOutputStatus;
}

export abstract class RuleStandardDataProcessor<
  InputDocument,
  RuleSubject,
> extends RuleDataProcessor {
  async process(
    ruleInput: RuleInput,
    execution?: RuleExecutionContext,
  ): Promise<RuleOutput> {
    const document = await this.loadDocument(ruleInput);

    if (isNil(document)) {
      return mapToRuleOutput(
        ruleInput,
        'FAILED',
        SHARED_FINDINGS.result(
          'ERROR.DOCUMENT_NOT_LOADED',
          ruleInput.parentDocumentId as string,
        ),
      );
    }

    const ruleSubject = await this.getRuleSubject(document);

    if (isNil(ruleSubject)) {
      return mapToRuleOutput(ruleInput, 'PASSED', {
        resultComment: this.getMissingRuleSubjectResultComment(),
      });
    }

    const { resultComment, resultContent, resultFindings, resultStatus } =
      await this.evaluateResult(ruleSubject, execution);

    return mapToRuleOutput(ruleInput, resultStatus, {
      ...(resultComment && {
        resultComment,
      }),
      ...(resultContent && {
        resultContent,
      }),
      resultFindings,
    });
  }

  protected abstract evaluateResult(
    data: RuleSubject,
    execution?: RuleExecutionContext,
  ): EvaluateResultOutput | Promise<EvaluateResultOutput>;

  protected getMissingRuleSubjectResultComment(): string {
    return 'Rule not applicable';
  }

  protected abstract getRuleSubject(
    document: InputDocument,
  ): Promise<RuleSubject | undefined> | RuleSubject | undefined;

  protected abstract loadDocument(
    ruleInput: RuleInput,
  ): Promise<InputDocument | undefined>;
}
