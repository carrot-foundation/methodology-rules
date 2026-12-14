import type { ReviewReason } from '@carrot-fndn/shared/document-extractor';

import {
  BoldAttributeName,
  BoldDocumentEventLabel,
  BoldDocumentEventName,
  BoldReportType,
} from '@carrot-fndn/shared/methodologies/bold/types';
import {
  DocumentEventAttributeFormat,
  MeasurementUnit,
} from '@carrot-fndn/shared/types';

const { DOCUMENT_NUMBER, DOCUMENT_TYPE, EXEMPTION_JUSTIFICATION, ISSUE_DATE } =
  BoldAttributeName;
const { RECYCLING_MANIFEST } = BoldDocumentEventName;
const { DATE } = DocumentEventAttributeFormat;
const { HAULER, RECYCLER, WASTE_GENERATOR } = BoldDocumentEventLabel;
const { MTR } = BoldReportType;

export const RESULT_COMMENTS = {
  ADDRESS_MISMATCH: `The "${RECYCLING_MANIFEST}" event address does not match the "${RECYCLER}" ACTOR event address.`,
  ATTACHMENT_AND_JUSTIFICATION_PROVIDED: (manifestType: string) =>
    `The "${EXEMPTION_JUSTIFICATION}" should not be provided when a "${manifestType}" attachment is present.`,
  INCORRECT_ATTACHMENT_LABEL: (manifestType: string) =>
    `Expected an attachment with the "${manifestType}" label, but none was found.`,
  INVALID_BR_DOCUMENT_TYPE: (documentType: string) =>
    `The "${DOCUMENT_TYPE}" must be "${MTR}" for recyclers in Brazil, but "${documentType}" was provided.`,
  INVALID_ISSUE_DATE_FORMAT: (dateFormat: string) =>
    `The "${ISSUE_DATE}" format must be "${DATE}", but the declared format is "${dateFormat}".`,
  INVALID_ISSUE_DATE_VALUE: `The "${ISSUE_DATE}" value must contain a valid calendar date or ISO timestamp.`,
  MISSING_ATTRIBUTES: (manifestType: string) =>
    `Either the "${manifestType}" attachment or an "${EXEMPTION_JUSTIFICATION}" must be provided.`,
  MISSING_DOCUMENT_NUMBER: `The "${DOCUMENT_NUMBER}" was not provided.`,
  MISSING_DOCUMENT_TYPE: `The "${DOCUMENT_TYPE}" was not provided.`,
  MISSING_EVENT: (manifestType: string) =>
    `At least one "${manifestType}" event must be provided.`,
  MISSING_ISSUE_DATE: `The "${ISSUE_DATE}" was not provided.`,
  MISSING_RECYCLER_EVENT: `The "${RECYCLER}" ACTOR event was not provided.`,
  PROVIDE_EXEMPTION_JUSTIFICATION: (manifestType: string) =>
    `The "${manifestType}" attachment was not provided, but an "${EXEMPTION_JUSTIFICATION}" was declared.`,
  VALID_ATTACHMENT_DECLARATION: ({
    documentNumber,
    documentType,
    issueDate,
    value,
  }: {
    documentNumber: string;
    documentType: string;
    issueDate: string;
    value: number;
  }) =>
    `The ${documentType} attachment (No. ${documentNumber}), issued on ${issueDate}, with a value of ${value}${MeasurementUnit.KG}, was provided.`,
} as const;

export const CROSS_VALIDATION_COMMENTS = {
  DOCUMENT_EXTRACTION_CONFIDENCE_LOW: ({
    confidence,
  }: {
    confidence: string;
  }) =>
    `Extraction confidence is low (${confidence}). Cross-validation skipped; manual review required.`,
  DOCUMENT_NUMBER_MISMATCH: ({
    eventDocumentNumber,
    extractedDocumentNumber,
  }: {
    eventDocumentNumber: string;
    extractedDocumentNumber: string;
  }) =>
    `The "${DOCUMENT_NUMBER}" declared in the event ("${eventDocumentNumber}") does not match the extracted value from the document ("${extractedDocumentNumber}").`,
  DRIVER_NAME_BLANK:
    'The driver name is blank on the MTR, accepted because the Pick-up event carries a driver identifier exemption justification.',
  DROP_OFF_DATE_OUTSIDE_PERIOD: ({
    dropOffDate,
    periodEnd,
    periodStart,
  }: {
    dropOffDate: string;
    periodEnd: string;
    periodStart: string;
  }) =>
    `The Drop-off event date ("${dropOffDate}") falls outside the recycling manifest processing period ("${periodStart}" to "${periodEnd}").`,
  FIELD_NOT_EXTRACTED: ({
    context,
    field,
  }: {
    context?: string;
    field: string;
  }) => {
    const suffix = context ? ` with the ${context}` : '';

    return `The ${field} could not be extracted from the document for cross-validation${suffix}.`;
  },
  GENERATOR_ADDRESS_MISMATCH: ({ score }: { score: number }) =>
    `The generator address extracted from the document does not match the "${WASTE_GENERATOR}" ACTOR event address. Similarity: ${(score * 100).toFixed(0)}%.`,
  GENERATOR_TAX_ID_MISMATCH: `The generator tax ID extracted from the document does not match the "${WASTE_GENERATOR}" participant tax ID.`,
  HAULER_TAX_ID_MISMATCH: `The hauler tax ID extracted from the document does not match the "${HAULER}" participant tax ID.`,
  ISSUE_DATE_MISMATCH: ({
    eventIssueDate,
    extractedIssueDate,
  }: {
    eventIssueDate: string;
    extractedIssueDate: string;
  }) =>
    `The "${ISSUE_DATE}" declared in the event ("${eventIssueDate}") does not match the extracted value from the document ("${extractedIssueDate}").`,
  MTR_NUMBER_NOT_IN_CDF: ({ mtrNumber }: { mtrNumber: string }) =>
    `The MTR number ("${mtrNumber}") from this mass-id was not found in the CDF's transport manifests list.`,
  RECEIVER_ADDRESS_MISMATCH: ({ score }: { score: number }) =>
    `The receiver address extracted from the document does not match the "${RECYCLER}" ACTOR event address. Similarity: ${(score * 100).toFixed(0)}%.`,
  RECEIVER_TAX_ID_MISMATCH: `The receiver tax ID extracted from the document does not match the "${RECYCLER}" participant tax ID.`,
  RECEIVING_DATE_BLANK:
    'The receiving date is blank on the MTR, accepted because the recycling manifest attached to this MassID passed cross-validation and proves the receipt.',
  RECEIVING_DATE_MISMATCH: ({
    daysDiff,
    eventDate,
    extractedDate,
  }: {
    daysDiff: number;
    eventDate: string;
    extractedDate: string;
  }) =>
    `The receiving date extracted from the document ("${extractedDate}") differs from the Drop-off event date ("${eventDate}") by ${daysDiff} day(s).`,
  RECEIVING_DATE_WITHIN_TOLERANCE: ({
    daysDiff,
    eventDate,
    extractedDate,
  }: {
    daysDiff: number;
    eventDate: string;
    extractedDate: string;
  }) =>
    `The receiving date extracted from the document ("${extractedDate}") differs from the Drop-off event date ("${eventDate}") by ${daysDiff} day(s), within the accepted window.`,
  RECYCLER_TAX_ID_MISMATCH: `The recycler tax ID extracted from the recycling manifest does not match the "${RECYCLER}" participant tax ID.`,
  RECYCLING_MANIFEST_WASTE_QUANTITY_WEIGHT_MISMATCH: ({
    extractedQuantityKg,
    weighingWeight,
  }: {
    extractedQuantityKg: string;
    weighingWeight: string;
  }) =>
    `The waste quantity extracted from the recycling manifest (${extractedQuantityKg} ${MeasurementUnit.KG}) is less than the weighing event weight (${weighingWeight} ${MeasurementUnit.KG}).`,
  RECYCLING_MANIFEST_WASTE_TYPE_MISMATCH: ({
    eventClassification,
    extractedEntries,
  }: {
    eventClassification: string;
    extractedEntries: string;
  }) =>
    `None of the waste types extracted from the recycling manifest (${extractedEntries}) match the event's waste classification (${eventClassification}).`,
  TRANSPORT_DATE_BLANK:
    'The transport date is blank on the MTR, accepted because MTR systems let it be filled by hand at dispatch.',
  TRANSPORT_DATE_MISMATCH: ({
    daysDiff,
    eventDate,
    extractedDate,
  }: {
    daysDiff: number;
    eventDate: string;
    extractedDate: string;
  }) =>
    `The transport date extracted from the document ("${extractedDate}") differs from the Pick-up event date ("${eventDate}") by ${daysDiff} day(s).`,
  TRANSPORT_DATE_WITHIN_TOLERANCE: ({
    daysDiff,
    eventDate,
    extractedDate,
  }: {
    daysDiff: number;
    eventDate: string;
    extractedDate: string;
  }) =>
    `The transport date extracted from the document ("${extractedDate}") differs from the Pick-up event date ("${eventDate}") by ${daysDiff} day(s), within the accepted window.`,
  VEHICLE_PLATE_BLANK:
    'The vehicle plate is blank on the MTR, accepted because MTR systems let it be left blank.',
  VEHICLE_PLATE_ILLEGIBLE:
    'The vehicle plate on the MTR could not be read reliably, accepted because MTR systems let it be left blank.',
  VEHICLE_PLATE_MISMATCH: `The vehicle plate extracted from the document does not match the Pick-up event value.`,
  WASTE_QUANTITY_FAR_BELOW_WEIGHING: ({
    extractedQuantityKg,
    weighingWeight,
  }: {
    extractedQuantityKg: string;
    weighingWeight: string;
  }) =>
    `The weighing event weight (${weighingWeight} ${MeasurementUnit.KG}) is more than 20% below the waste quantity extracted from the document (${extractedQuantityKg} ${MeasurementUnit.KG}). Check the unit of the weighing.`,
  WASTE_QUANTITY_WEIGHT_MISMATCH: ({
    extractedQuantityKg,
    weighingWeight,
  }: {
    extractedQuantityKg: string;
    weighingWeight: string;
  }) =>
    `The waste quantity extracted from the document (${extractedQuantityKg} ${MeasurementUnit.KG}) is less than the weighing event weight (${weighingWeight} ${MeasurementUnit.KG}).`,

  WASTE_TYPE_MISMATCH: ({
    eventClassification,
    extractedEntries,
  }: {
    eventClassification: string;
    extractedEntries: string;
  }) =>
    `None of the waste types extracted from the document (${extractedEntries}) match the Pick-up event's waste classification (${eventClassification}).`,
} as const;

type CommentKey = keyof CrossValidationComments;

type CommentParameters = {
  [Key in DynamicCommentKey]: Parameters<CrossValidationComments[Key]>[0];
};

type CrossValidationComments = typeof CROSS_VALIDATION_COMMENTS;

type DynamicCommentKey = Exclude<CommentKey, StaticCommentKey>;

type StaticCommentKey = {
  [Key in CommentKey]: CrossValidationComments[Key] extends string
    ? Key
    : never;
}[CommentKey];

const DYNAMIC_COMMENTS: {
  [Key in DynamicCommentKey]: (parameters: CommentParameters[Key]) => string;
} = CROSS_VALIDATION_COMMENTS;

function reviewReason<Key extends DynamicCommentKey>(
  code: Key,
): (parameters: CommentParameters[Key]) => ReviewReason {
  return (parameters): ReviewReason => ({
    code,
    description: DYNAMIC_COMMENTS[code](parameters),
  });
}

function staticReviewReason(code: StaticCommentKey): () => ReviewReason {
  return (): ReviewReason => ({
    code,
    description: CROSS_VALIDATION_COMMENTS[code],
  });
}

export const REVIEW_REASONS = {
  DOCUMENT_EXTRACTION_CONFIDENCE_LOW: reviewReason(
    'DOCUMENT_EXTRACTION_CONFIDENCE_LOW',
  ),
  DOCUMENT_NUMBER_MISMATCH: reviewReason('DOCUMENT_NUMBER_MISMATCH'),
  DRIVER_NAME_BLANK: staticReviewReason('DRIVER_NAME_BLANK'),
  DROP_OFF_DATE_OUTSIDE_PERIOD: reviewReason('DROP_OFF_DATE_OUTSIDE_PERIOD'),
  FIELD_NOT_EXTRACTED: reviewReason('FIELD_NOT_EXTRACTED'),
  GENERATOR_ADDRESS_MISMATCH: reviewReason('GENERATOR_ADDRESS_MISMATCH'),
  GENERATOR_TAX_ID_MISMATCH: staticReviewReason('GENERATOR_TAX_ID_MISMATCH'),
  HAULER_TAX_ID_MISMATCH: staticReviewReason('HAULER_TAX_ID_MISMATCH'),
  ISSUE_DATE_MISMATCH: reviewReason('ISSUE_DATE_MISMATCH'),
  MTR_NUMBER_NOT_IN_CDF: reviewReason('MTR_NUMBER_NOT_IN_CDF'),
  RECEIVER_ADDRESS_MISMATCH: reviewReason('RECEIVER_ADDRESS_MISMATCH'),
  RECEIVER_TAX_ID_MISMATCH: staticReviewReason('RECEIVER_TAX_ID_MISMATCH'),
  RECEIVING_DATE_BLANK: staticReviewReason('RECEIVING_DATE_BLANK'),
  RECEIVING_DATE_MISMATCH: reviewReason('RECEIVING_DATE_MISMATCH'),
  RECEIVING_DATE_WITHIN_TOLERANCE: reviewReason(
    'RECEIVING_DATE_WITHIN_TOLERANCE',
  ),
  RECYCLER_TAX_ID_MISMATCH: staticReviewReason('RECYCLER_TAX_ID_MISMATCH'),
  RECYCLING_MANIFEST_WASTE_QUANTITY_WEIGHT_MISMATCH: reviewReason(
    'RECYCLING_MANIFEST_WASTE_QUANTITY_WEIGHT_MISMATCH',
  ),
  RECYCLING_MANIFEST_WASTE_TYPE_MISMATCH: reviewReason(
    'RECYCLING_MANIFEST_WASTE_TYPE_MISMATCH',
  ),
  TRANSPORT_DATE_BLANK: staticReviewReason('TRANSPORT_DATE_BLANK'),
  TRANSPORT_DATE_MISMATCH: reviewReason('TRANSPORT_DATE_MISMATCH'),
  TRANSPORT_DATE_WITHIN_TOLERANCE: reviewReason(
    'TRANSPORT_DATE_WITHIN_TOLERANCE',
  ),
  VEHICLE_PLATE_BLANK: staticReviewReason('VEHICLE_PLATE_BLANK'),
  VEHICLE_PLATE_ILLEGIBLE: staticReviewReason('VEHICLE_PLATE_ILLEGIBLE'),
  VEHICLE_PLATE_MISMATCH: staticReviewReason('VEHICLE_PLATE_MISMATCH'),
  WASTE_QUANTITY_FAR_BELOW_WEIGHING: reviewReason(
    'WASTE_QUANTITY_FAR_BELOW_WEIGHING',
  ),
  WASTE_QUANTITY_WEIGHT_MISMATCH: reviewReason(
    'WASTE_QUANTITY_WEIGHT_MISMATCH',
  ),
  WASTE_TYPE_MISMATCH: reviewReason('WASTE_TYPE_MISMATCH'),
};
