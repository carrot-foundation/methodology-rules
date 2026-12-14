import type { EvaluateResultOutput } from '@carrot-fndn/shared/rule/standard-data-processor';
import type {
  RuleExecutionContext,
  RuleInput,
} from '@carrot-fndn/shared/rule/types';

import {
  getOrDefault,
  isNil,
  isNonEmptyArray,
  isNonEmptyObject,
  isNonEmptyString,
  toDocumentKey,
} from '@carrot-fndn/shared/helpers';
import {
  getDocumentEventAttachmentByLabel,
  getEventAttributeByName,
  getEventAttributeValue,
} from '@carrot-fndn/shared/methodologies/bold/getters';
import {
  getApprovedExceptions,
  getParticipantAccreditationDocumentByParticipantId,
} from '@carrot-fndn/shared/methodologies/bold/helpers';
import {
  DocumentQueryService,
  loadDocument,
  PARTICIPANT_ACCREDITATION_DOCUMENT_QUERY_CRITERIA,
} from '@carrot-fndn/shared/methodologies/bold/io-helpers';
import { PARTICIPANT_ACCREDITATION_PARTIAL_MATCH } from '@carrot-fndn/shared/methodologies/bold/matchers';
import {
  and,
  eventLabelIsAnyOf,
  eventNameIsAnyOf,
} from '@carrot-fndn/shared/methodologies/bold/predicates';
import {
  BoldApprovedExceptionType,
  BoldAttributeName,
  type BoldDocument,
  type BoldDocumentEvent,
  type BoldDocumentEventAttribute,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
  BoldDocumentSubtype,
  BoldReportType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import { mapDocumentRelation } from '@carrot-fndn/shared/methodologies/bold/utils';
import {
  joinRenderedFindings,
  type RenderedRuleFinding,
} from '@carrot-fndn/shared/rule/result';
import { RuleStandardDataProcessor } from '@carrot-fndn/shared/rule/standard-data-processor';
import {
  type ApprovedException,
  type DocumentEventAttachment,
  DocumentEventAttributeFormat,
} from '@carrot-fndn/shared/types';

import { RESULT_COMMENTS } from './document-manifest-data.constants';
import { crossValidateWithTextract } from './document-manifest-data.extractor';
import {
  DOCUMENT_MANIFEST_DATA_FINDINGS,
  toCrossValidationFinding,
} from './document-manifest-data.findings';
import {
  type DocumentManifestEventSubject,
  type EventAttributeValueType,
  getAttachmentInfos,
  hasRecyclingManifestException,
  isValidDeclaredIssueDate,
  type ManifestAttachments,
} from './document-manifest-data.helpers';

const {
  ACTOR,
  DROP_OFF,
  PICK_UP,
  RECYCLING_MANIFEST,
  TRANSPORT_MANIFEST,
  WEIGHING,
} = BoldDocumentEventName;
const { DOCUMENT_NUMBER, DOCUMENT_TYPE, EXEMPTION_JUSTIFICATION, ISSUE_DATE } =
  BoldAttributeName;
const { HAULER, RECYCLER, WASTE_GENERATOR } = BoldDocumentEventLabel;
const { DATE } = DocumentEventAttributeFormat;

export type DocumentManifestType =
  | typeof RECYCLING_MANIFEST
  | typeof TRANSPORT_MANIFEST;

const VALID_MANIFEST_TYPES: ReadonlySet<string> = new Set<string>([
  RECYCLING_MANIFEST,
  TRANSPORT_MANIFEST,
]);

interface ManifestDocuments {
  approvedExceptions: ApprovedException[];
  document: BoldDocument;
}

type RuleSubject = ManifestAttachments & {
  document: BoldDocument;
  dropOffEvent: BoldDocumentEvent | undefined;
  haulerEvent: BoldDocumentEvent | undefined;
  mtrEventDocumentNumbers: string[];
  pickUpEvent: BoldDocumentEvent | undefined;
  recyclerEvent: BoldDocumentEvent | undefined;
  recyclingManifests?: ManifestAttachments | undefined;
  wasteGeneratorEvent: BoldDocumentEvent | undefined;
  weighingEvents: BoldDocumentEvent[];
};

const DOCUMENT_TYPE_MAPPING = {
  [RECYCLING_MANIFEST]: BoldReportType.CDF.toString(),
  [TRANSPORT_MANIFEST]: BoldReportType.MTR.toString(),
} as const;

interface ManifestEventValidation {
  failures: RenderedRuleFinding[];
  passMessage?: string;
}

export class DocumentManifestDataProcessor extends RuleStandardDataProcessor<
  ManifestDocuments,
  RuleSubject
> {
  private readonly documentManifestType: DocumentManifestType;

  constructor({
    documentManifestType,
  }: {
    documentManifestType: DocumentManifestType;
  }) {
    super();

    if (!VALID_MANIFEST_TYPES.has(documentManifestType)) {
      const accepted = [...VALID_MANIFEST_TYPES].join(', ');

      throw new Error(
        `Invalid documentManifestType "${String(documentManifestType)}". Accepted values: ${accepted}`,
      );
    }

    this.documentManifestType = documentManifestType;
  }

  protected override async evaluateResult(
    ruleSubject: RuleSubject,
    execution?: RuleExecutionContext,
  ): Promise<EvaluateResultOutput> {
    if (!isNonEmptyArray(ruleSubject.documentManifestEvents)) {
      return {
        ...DOCUMENT_MANIFEST_DATA_FINDINGS.result(
          'RESULT.MISSING_EVENT',
          this.documentManifestType,
        ),
        resultStatus: 'FAILED',
      };
    }

    if (isNil(ruleSubject.recyclerEvent)) {
      return {
        ...DOCUMENT_MANIFEST_DATA_FINDINGS.result(
          'RESULT.MISSING_RECYCLER_EVENT',
        ),
        resultStatus: 'FAILED',
      };
    }

    const validationResults = ruleSubject.documentManifestEvents.map(
      (subject) =>
        this.validateDocumentManifestEvents(
          subject,
          ruleSubject.recyclerEvent as BoldDocumentEvent,
          ruleSubject.document.currentValue,
        ),
    );
    const allFailures = validationResults.flatMap(
      (validationResult) => validationResult.failures,
    );
    const passMessages = validationResults
      .map((v) => v.passMessage)
      .filter(Boolean) as string[];

    if (allFailures.length > 0) {
      return {
        ...joinRenderedFindings(allFailures),
        resultStatus: 'FAILED',
      };
    }

    const crossValidationResult = await crossValidateWithTextract({
      attachmentInfos: ruleSubject.attachmentInfos,
      deadlineMs: execution?.textractDeadlineMs,
      documentManifestEvents: ruleSubject.documentManifestEvents,
      dropOffEvent: ruleSubject.dropOffEvent,
      haulerEvent: ruleSubject.haulerEvent,
      mtrEventDocumentNumbers: ruleSubject.mtrEventDocumentNumbers,
      pickUpEvent: ruleSubject.pickUpEvent,
      recyclerEvent: ruleSubject.recyclerEvent,
      recyclingManifests: ruleSubject.recyclingManifests,
      wasteGeneratorEvent: ruleSubject.wasteGeneratorEvent,
      weighingEvents: ruleSubject.weighingEvents,
    });

    const { crossValidation, crossValidationByAttachment, extractionMetadata } =
      crossValidationResult;
    const resultContent = {
      crossValidation,
      ...(crossValidationByAttachment && { crossValidationByAttachment }),
      extractionMetadata,
    };

    if (crossValidationResult.failMessages.length > 0) {
      const { failReasons, reviewReasons } = crossValidationResult;

      return {
        resultComment:
          reviewReasons.length > 0
            ? `${crossValidationResult.failMessages.join(' ')} Review required: ${reviewReasons.map((r) => r.description).join('; ')}`
            : crossValidationResult.failMessages.join(' '),
        resultContent: {
          ...resultContent,
          failReasons,
          ...(reviewReasons.length > 0 && { reviewReasons }),
        },
        resultFindings: [...failReasons, ...reviewReasons].map((reason) =>
          toCrossValidationFinding(reason),
        ),
        resultStatus: 'FAILED',
      };
    }

    const resultComment =
      crossValidationResult.passMessages.length > 0
        ? crossValidationResult.passMessages.join(' ')
        : passMessages.join(' ');

    if (crossValidationResult.reviewRequired) {
      return {
        resultComment: `${resultComment} Review required: ${crossValidationResult.reviewReasons.map((r) => r.description).join('; ')}`,
        resultContent: {
          ...resultContent,
          reviewReasons: crossValidationResult.reviewReasons,
        },
        resultFindings: crossValidationResult.reviewReasons.map((reason) =>
          toCrossValidationFinding(reason),
        ),
        resultStatus: 'REVIEW_REQUIRED',
      };
    }

    // An exemption without attachment extracts nothing; an empty resultContent is stored as an attribute without a value
    const passedResultContent = {
      ...(isNonEmptyObject(crossValidation) && { crossValidation }),
      ...(isNonEmptyObject(crossValidationByAttachment) && {
        crossValidationByAttachment,
      }),
      ...(isNonEmptyObject(extractionMetadata) && { extractionMetadata }),
    };

    return {
      resultComment,
      ...(isNonEmptyObject(passedResultContent) && {
        resultContent: passedResultContent,
      }),
      resultFindings: crossValidationResult.observations.map((reason) =>
        toCrossValidationFinding(reason),
      ),
      resultStatus: 'PASSED',
    };
  }

  protected override getRuleSubject({
    approvedExceptions,
    document,
  }: ManifestDocuments): RuleSubject {
    const recyclerEvent = document.externalEvents?.find(
      and(eventNameIsAnyOf([ACTOR]), eventLabelIsAnyOf([RECYCLER])),
    );
    const wasteGeneratorEvent = document.externalEvents?.find(
      and(eventNameIsAnyOf([ACTOR]), eventLabelIsAnyOf([WASTE_GENERATOR])),
    );
    const haulerEvent = document.externalEvents?.find(
      and(eventNameIsAnyOf([ACTOR]), eventLabelIsAnyOf([HAULER])),
    );
    const pickUpEvent = document.externalEvents?.find(
      eventNameIsAnyOf([PICK_UP]),
    );
    const dropOffEvent = document.externalEvents?.find(
      eventNameIsAnyOf([DROP_OFF]),
    );
    const weighingEvents = getOrDefault(
      document.externalEvents?.filter(eventNameIsAnyOf([WEIGHING])),
      [],
    );

    const toManifestEventSubjects = (
      manifestType: DocumentManifestType,
    ): DocumentManifestEventSubject[] =>
      getOrDefault(
        document.externalEvents
          ?.filter(eventNameIsAnyOf([manifestType]))
          .map((event) => {
            const correctLabelAttachment = getDocumentEventAttachmentByLabel(
              event,
              manifestType,
            );

            const hasWrongLabelAttachment =
              !correctLabelAttachment && isNonEmptyArray(event.attachments);

            return {
              approvedExceptions,
              attachment: correctLabelAttachment,
              documentNumber: getEventAttributeValue(event, DOCUMENT_NUMBER),
              documentType: getEventAttributeValue(event, DOCUMENT_TYPE),
              eventAddressId: event.address.id,
              eventValue: event.value,
              exemptionJustification: getEventAttributeValue(
                event,
                EXEMPTION_JUSTIFICATION,
              ),
              hasWrongLabelAttachment,
              issueDateAttribute: getEventAttributeByName(event, ISSUE_DATE),
              recyclerCountryCode: recyclerEvent?.address.countryCode,
            };
          }),
        [],
      );

    const documentManifestEvents = toManifestEventSubjects(
      this.documentManifestType,
    );

    const mtrEventDocumentNumbers =
      this.documentManifestType === RECYCLING_MANIFEST
        ? getOrDefault(
            document.externalEvents
              ?.filter(eventNameIsAnyOf([TRANSPORT_MANIFEST]))
              .map((event) =>
                getEventAttributeValue(event, DOCUMENT_NUMBER)?.toString(),
              )
              .filter((v): v is string => isNonEmptyString(v)),
            [],
          )
        : [];

    const toManifestAttachments = (
      events: DocumentManifestEventSubject[],
    ): ManifestAttachments => ({
      attachmentInfos: getAttachmentInfos({
        documentId: document.id,
        events,
      }),
      documentManifestEvents: events,
    });

    return {
      ...toManifestAttachments(documentManifestEvents),
      document,
      dropOffEvent,
      haulerEvent,
      mtrEventDocumentNumbers,
      pickUpEvent,
      ...(this.documentManifestType === TRANSPORT_MANIFEST && {
        recyclingManifests: toManifestAttachments(
          toManifestEventSubjects(RECYCLING_MANIFEST).filter(
            ({ documentType }) =>
              documentType?.toString() === BoldReportType.CDF.toString(),
          ),
        ),
      }),
      recyclerEvent,
      wasteGeneratorEvent,
      weighingEvents,
    };
  }

  protected override async loadDocument(
    ruleInput: RuleInput,
  ): Promise<ManifestDocuments | undefined> {
    const document = await loadDocument(
      this.context.documentLoaderService,
      toDocumentKey({
        documentId: ruleInput.parentDocumentId,
        documentKeyPrefix: ruleInput.documentKeyPrefix,
      }),
    );

    if (!document) {
      return undefined;
    }

    const approvedExceptions: ApprovedException[] = [];

    if (this.documentManifestType === RECYCLING_MANIFEST) {
      const query = await new DocumentQueryService(
        this.context.documentLoaderService,
      ).load({
        context: { s3KeyPrefix: ruleInput.documentKeyPrefix },
        criteria: PARTICIPANT_ACCREDITATION_DOCUMENT_QUERY_CRITERIA,
        documentId: ruleInput.documentId,
      });
      const accreditationDocuments: BoldDocument[] = [];

      await query.iterator().each(({ document: relatedDocument }) => {
        if (
          PARTICIPANT_ACCREDITATION_PARTIAL_MATCH.matches(
            mapDocumentRelation(relatedDocument),
          ) &&
          relatedDocument.subtype === BoldDocumentSubtype.RECYCLER
        ) {
          accreditationDocuments.push(relatedDocument);
        }
      });

      const recyclerEvent = document.externalEvents?.find(
        and(eventNameIsAnyOf([ACTOR]), eventLabelIsAnyOf([RECYCLER])),
      );
      const accreditation =
        recyclerEvent &&
        getParticipantAccreditationDocumentByParticipantId({
          accreditationDocuments,
          participantId: recyclerEvent.participant.id,
        });

      if (accreditation) {
        approvedExceptions.push(
          ...(getApprovedExceptions(
            accreditation,
            BoldDocumentEventName.ACCREDITATION_RESULT,
          ) ?? []),
        );
      }
    }

    return { approvedExceptions, document };
  }

  private validateDocumentAttributes(
    documentType: EventAttributeValueType,
    documentNumber: EventAttributeValueType,
    recyclerCountryCode: string | undefined,
  ): ManifestEventValidation {
    const failures: RenderedRuleFinding[] = [];

    const documentTypeString = documentType?.toString();
    const documentNumberString = documentNumber?.toString();

    if (!isNonEmptyString(documentTypeString)) {
      failures.push(
        DOCUMENT_MANIFEST_DATA_FINDINGS.render('RESULT.MISSING_DOCUMENT_TYPE'),
      );
    }

    if (
      isNonEmptyString(documentTypeString) &&
      recyclerCountryCode === 'BR' &&
      documentTypeString !== DOCUMENT_TYPE_MAPPING[this.documentManifestType]
    ) {
      failures.push(
        DOCUMENT_MANIFEST_DATA_FINDINGS.render(
          'RESULT.INVALID_BR_DOCUMENT_TYPE',
          documentTypeString,
        ),
      );
    }

    if (!isNonEmptyString(documentNumberString)) {
      failures.push(
        DOCUMENT_MANIFEST_DATA_FINDINGS.render(
          'RESULT.MISSING_DOCUMENT_NUMBER',
        ),
      );
    }

    return { failures };
  }

  private validateDocumentManifestEvents(
    subject: DocumentManifestEventSubject,
    recyclerEvent: BoldDocumentEvent,
    documentCurrentValue: number,
  ): ManifestEventValidation {
    const {
      attachment,
      documentNumber,
      documentType,
      eventAddressId,
      exemptionJustification,
      hasWrongLabelAttachment,
      issueDateAttribute,
      recyclerCountryCode,
    } = subject;

    if (
      eventAddressId !== recyclerEvent.address.id &&
      this.documentManifestType === RECYCLING_MANIFEST
    ) {
      return {
        failures: [
          DOCUMENT_MANIFEST_DATA_FINDINGS.render('RESULT.ADDRESS_MISMATCH'),
        ],
      };
    }

    const exemptionResult = this.validateExemptionAndAttachment(
      attachment,
      exemptionJustification,
      hasWrongLabelAttachment,
    );

    if (exemptionResult.passMessage) {
      return exemptionResult;
    }

    if (exemptionResult.failures.length > 0) {
      return exemptionResult;
    }

    const validations = [
      exemptionResult,
      this.validateDocumentAttributes(
        documentType,
        documentNumber,
        recyclerCountryCode,
      ),
      !issueDateAttribute &&
      hasRecyclingManifestException(
        subject.approvedExceptions,
        ISSUE_DATE,
        BoldApprovedExceptionType.MANDATORY_ATTRIBUTE,
      )
        ? { failures: [] }
        : this.validateIssueDate(issueDateAttribute),
    ];

    const failures = validations.flatMap((validation) => validation.failures);

    if (failures.length > 0) {
      return { failures };
    }

    return {
      failures: [],
      passMessage: RESULT_COMMENTS.VALID_ATTACHMENT_DECLARATION({
        documentNumber: documentNumber as string,
        documentType: documentType as string,
        issueDate: issueDateAttribute?.value?.toString() ?? '',
        value: documentCurrentValue,
      }),
    };
  }

  private validateExemptionAndAttachment(
    attachment: DocumentEventAttachment | undefined,
    exemptionJustification: EventAttributeValueType,
    hasWrongLabelAttachment: boolean,
  ): ManifestEventValidation {
    const justificationString = exemptionJustification?.toString();

    if (hasWrongLabelAttachment) {
      return {
        failures: [
          DOCUMENT_MANIFEST_DATA_FINDINGS.render(
            'RESULT.INCORRECT_ATTACHMENT_LABEL',
            this.documentManifestType,
          ),
        ],
      };
    }

    if (isNil(attachment) && isNonEmptyString(justificationString)) {
      return {
        failures: [],
        passMessage: RESULT_COMMENTS.PROVIDE_EXEMPTION_JUSTIFICATION(
          this.documentManifestType,
        ),
      };
    }

    if (isNil(attachment) && !isNonEmptyString(justificationString)) {
      return {
        failures: [
          DOCUMENT_MANIFEST_DATA_FINDINGS.render(
            'RESULT.MISSING_ATTRIBUTES',
            this.documentManifestType,
          ),
        ],
      };
    }

    if (isNonEmptyString(justificationString) && !isNil(attachment)) {
      return {
        failures: [
          DOCUMENT_MANIFEST_DATA_FINDINGS.render(
            'RESULT.ATTACHMENT_AND_JUSTIFICATION_PROVIDED',
            this.documentManifestType,
          ),
        ],
      };
    }

    return { failures: [] };
  }

  private validateIssueDate(
    issueDateAttribute: BoldDocumentEventAttribute | undefined,
  ): ManifestEventValidation {
    const failures: RenderedRuleFinding[] = [];

    if (!isNonEmptyString(issueDateAttribute?.name)) {
      failures.push(
        DOCUMENT_MANIFEST_DATA_FINDINGS.render('RESULT.MISSING_ISSUE_DATE'),
      );
    } else if (issueDateAttribute.format !== DATE) {
      failures.push(
        DOCUMENT_MANIFEST_DATA_FINDINGS.render(
          'RESULT.INVALID_ISSUE_DATE_FORMAT',
          issueDateAttribute.format as string,
        ),
      );
    } else if (!isValidDeclaredIssueDate(issueDateAttribute.value)) {
      failures.push(
        DOCUMENT_MANIFEST_DATA_FINDINGS.render(
          'RESULT.INVALID_ISSUE_DATE_VALUE',
        ),
      );
    }

    return { failures };
  }
}
