import type { EvaluateResultOutput } from '@carrot-fndn/shared/rule/standard-data-processor';

import {
  getOrUndefined,
  isNil,
  isNonEmptyString,
} from '@carrot-fndn/shared/helpers';
import { getEventAttributeValue } from '@carrot-fndn/shared/methodologies/bold/getters';
import {
  and,
  eventLabelIsAnyOf,
  eventNameIsAnyOf,
  getVehiclePlateRequirement,
} from '@carrot-fndn/shared/methodologies/bold/predicates';
import { ParentDocumentRuleProcessor } from '@carrot-fndn/shared/methodologies/bold/processors';
import {
  BoldAttributeName,
  type BoldDocument,
  type BoldDocumentEvent,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { mapToRuleOutput } from '@carrot-fndn/shared/rule/result';
import {
  type RuleInput,
  type RuleOutput,
} from '@carrot-fndn/shared/rule/types';
import {
  DocumentStatus,
  type NonEmptyString,
  stripLicensePlateSeparators,
} from '@carrot-fndn/shared/types';

import { RESULT_COMMENTS } from './waste-mass-is-unique.constants';
import { WasteMassIsUniqueProcessorErrors } from './waste-mass-is-unique.errors';
import { WASTE_MASS_IS_UNIQUE_FINDINGS } from './waste-mass-is-unique.findings';
import {
  createAuditApiService,
  type EventsData,
  fetchSimilarMassIDDocuments,
} from './waste-mass-is-unique.helpers';

const { ACTOR, DROP_OFF, PICK_UP } = BoldDocumentEventName;
const { RECYCLER, WASTE_GENERATOR } = BoldDocumentEventLabel;
const { VEHICLE_LICENSE_PLATE } = BoldAttributeName;
const MAX_CANDIDATE_EVIDENCE = 5;

interface RuleSubject {
  cancelledCount: number;
  candidateMassIDs?: NonEmptyString[];
  totalDuplicates: number;
  validDuplicatesCount: number;
}

export class WasteMassIsUniqueProcessor extends ParentDocumentRuleProcessor<RuleSubject> {
  protected readonly errorProcessor = new WasteMassIsUniqueProcessorErrors();

  override async process(ruleInput: RuleInput): Promise<RuleOutput> {
    try {
      const document = await this.loadDocument(ruleInput);

      if (isNil(document)) {
        return mapToRuleOutput(
          ruleInput,
          'FAILED',
          WASTE_MASS_IS_UNIQUE_FINDINGS.result(
            'ERROR.MASS_ID_DOCUMENT_NOT_FOUND',
          ),
        );
      }

      const ruleSubject = await this.getRuleSubject(document);

      const { resultComment, resultContent, resultFindings, resultStatus } =
        this.evaluateResult(ruleSubject);

      return mapToRuleOutput(ruleInput, resultStatus, {
        resultComment: getOrUndefined(resultComment),
        resultContent,
        resultFindings,
      });
    } catch (error: unknown) {
      return mapToRuleOutput(
        ruleInput,
        'FAILED',
        this.errorProcessor.getFailedResultFromError(error),
      );
    }
  }

  protected evaluateResult({
    cancelledCount,
    candidateMassIDs,
    totalDuplicates,
    validDuplicatesCount,
  }: RuleSubject): EvaluateResultOutput {
    // The duplicate endpoint returns IDs and statuses. The matching fields establish similarity only.
    if (candidateMassIDs !== undefined && validDuplicatesCount > 0) {
      return {
        ...WASTE_MASS_IS_UNIQUE_FINDINGS.result(
          'REVIEW_REQUIRED.AMBIGUOUS_PLATE_EXEMPT_MATCH',
          validDuplicatesCount,
        ),
        resultContent: {
          duplicateCandidates: {
            count: validDuplicatesCount,
            massIDs: candidateMassIDs,
          },
        },
        resultStatus: 'REVIEW_REQUIRED',
      };
    }

    if (validDuplicatesCount > 0) {
      return {
        ...WASTE_MASS_IS_UNIQUE_FINDINGS.result(
          'FAILED.VALID_DUPLICATE_FOUND',
          totalDuplicates,
          validDuplicatesCount,
        ),
        resultStatus: 'FAILED',
      };
    }

    if (cancelledCount > 0) {
      return {
        resultComment: RESULT_COMMENTS.passed.ONLY_CANCELLED_DUPLICATES(
          totalDuplicates,
          cancelledCount,
        ),
        resultStatus: 'PASSED',
      };
    }

    return {
      resultComment: RESULT_COMMENTS.passed.NO_DUPLICATES_FOUND,
      resultStatus: 'PASSED',
    };
  }

  protected async getRuleSubject(document: BoldDocument): Promise<RuleSubject> {
    const eventsData = this.collectRequiredEventsData(document);

    const duplicateDocuments = await fetchSimilarMassIDDocuments({
      auditApiService: createAuditApiService(),
      document,
      eventsData,
    });

    const activeByID = new Map<string, boolean>();

    for (const { id, status } of duplicateDocuments) {
      if (id === document.id) {
        continue;
      }

      // The queries are independent reads. An active result takes precedence
      // if they report different statuses for the same ID.
      activeByID.set(
        id,
        activeByID.get(id) === true || status !== DocumentStatus.CANCELLED,
      );
    }

    const activeMassIDs = [...activeByID]
      .filter(([, active]) => active)
      .map(([id]) => id);
    const validDuplicatesCount = activeMassIDs.length;

    return {
      ...(eventsData.vehicleLicensePlate === undefined && {
        candidateMassIDs: activeMassIDs.slice(0, MAX_CANDIDATE_EVIDENCE),
      }),
      cancelledCount: activeByID.size - validDuplicatesCount,
      totalDuplicates: activeByID.size,
      validDuplicatesCount,
    };
  }

  private collectRequiredEventsData(document: BoldDocument): EventsData {
    const dropOffEvent = this.getEventOrThrow(
      document,
      { name: [DROP_OFF] },
      'MISSING_DROP_OFF_EVENT',
    );

    const pickUpEvent = this.getEventOrThrow(
      document,
      { name: [PICK_UP] },
      'MISSING_PICK_UP_EVENT',
    );

    const recyclerEvent = this.getEventOrThrow(
      document,
      { label: [RECYCLER], name: [ACTOR] },
      'MISSING_RECYCLER_EVENT',
    );

    const wasteGeneratorEvent = this.getEventOrThrow(
      document,
      { label: [WASTE_GENERATOR], name: [ACTOR] },
      'MISSING_WASTE_GENERATOR_EVENT',
    );

    const requirement = getVehiclePlateRequirement(pickUpEvent);

    if (requirement === 'DESCRIPTION_REQUIRED') {
      throw this.errorProcessor.getKnownError(
        WASTE_MASS_IS_UNIQUE_FINDINGS.render(
          'ERROR.MISSING_VEHICLE_DESCRIPTION',
        ),
      );
    }

    const vehicleLicensePlate =
      requirement === 'PLATE_REQUIRED'
        ? this.getVehicleLicensePlate(pickUpEvent)
        : undefined;

    return {
      dropOffEvent,
      pickUpEvent,
      recyclerEvent,
      vehicleLicensePlate,
      wasteGeneratorEvent,
    };
  }

  private getEventOrThrow(
    document: BoldDocument,
    criteria: {
      label?: BoldDocumentEventLabel[];
      name: BoldDocumentEventName[];
    },
    errorKey: keyof WasteMassIsUniqueProcessorErrors['ERROR_MESSAGE'],
  ): BoldDocumentEvent {
    const { label, name } = criteria;

    const nameFilter = eventNameIsAnyOf(name);
    const labelFilter = label ? eventLabelIsAnyOf(label) : null;

    const event = document.externalEvents?.find(
      labelFilter ? and(nameFilter, labelFilter) : nameFilter,
    );

    if (isNil(event)) {
      throw this.errorProcessor.getKnownError(
        WASTE_MASS_IS_UNIQUE_FINDINGS.render(`ERROR.${errorKey}`),
      );
    }

    return event;
  }

  private getVehicleLicensePlate(
    pickUpEvent: BoldDocumentEvent,
  ): NonEmptyString {
    const vehicleLicensePlate = getEventAttributeValue(
      pickUpEvent,
      VEHICLE_LICENSE_PLATE,
    );

    if (
      !isNonEmptyString(vehicleLicensePlate) ||
      stripLicensePlateSeparators(vehicleLicensePlate) === ''
    ) {
      throw this.errorProcessor.getKnownError(
        WASTE_MASS_IS_UNIQUE_FINDINGS.render(
          'ERROR.MISSING_VEHICLE_LICENSE_PLATE',
        ),
      );
    }

    return vehicleLicensePlate;
  }
}
