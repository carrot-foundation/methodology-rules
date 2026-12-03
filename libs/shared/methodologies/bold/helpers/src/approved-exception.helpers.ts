import { getEventAttributeValue } from '@carrot-fndn/shared/methodologies/bold/getters';
import { eventNameIsAnyOf } from '@carrot-fndn/shared/methodologies/bold/predicates';
import {
  BoldAttributeName,
  type BoldDocument,
  BoldDocumentEventName,
} from '@carrot-fndn/shared/methodologies/bold/types';
import {
  type ApprovedException,
  ApprovedExceptionSchema,
} from '@carrot-fndn/shared/types';
import { isAfter, isValid, parseISO } from 'date-fns';

import { getApplicableAccreditationResultEvent } from './accreditation-document.helpers';

const { APPROVED_EXCEPTIONS } = BoldAttributeName;

export const getApprovedExceptions = (
  accreditationDocument: BoldDocument,
  eventName: BoldDocumentEventName,
): ApprovedException[] | undefined => {
  const event =
    eventName === BoldDocumentEventName.ACCREDITATION_RESULT
      ? getApplicableAccreditationResultEvent(accreditationDocument, new Date())
      : accreditationDocument.externalEvents?.find(
          eventNameIsAnyOf([eventName]),
        );

  if (!event) {
    return undefined;
  }

  const approvedExceptions = getEventAttributeValue(event, APPROVED_EXCEPTIONS);

  if (!Array.isArray(approvedExceptions)) {
    return undefined;
  }

  const entries: unknown[] = approvedExceptions;

  // An accreditation result may carry an event-scoped exception with no Asset.
  // Validate entries individually to keep eligible exceptions from that result.
  return entries.filter(
    (entry): entry is ApprovedException =>
      ApprovedExceptionSchema.safeParse(entry).success,
  );
};

export const isApprovedExceptionValid = (
  exception: ApprovedException | undefined,
): boolean => {
  if (!exception) {
    return false;
  }

  const validUntil = exception['Valid Until'];

  if (!validUntil) {
    return true;
  }

  const validUntilDate = parseISO(validUntil);

  if (!isValid(validUntilDate)) {
    return false;
  }

  return !isAfter(new Date(), validUntilDate);
};
