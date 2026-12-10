import type {
  BoldDocument,
  BoldMethodologySlug,
} from '@carrot-fndn/shared/methodologies/bold/types';

import { getOrDefault } from '@carrot-fndn/shared/helpers';
import { eventHasMetadataAttribute } from '@carrot-fndn/shared/methodologies/bold/predicates';
import { BoldAttributeName } from '@carrot-fndn/shared/methodologies/bold/types';
import { type RuleOutputStatus } from '@carrot-fndn/shared/rule/types';
import { DocumentStatus } from '@carrot-fndn/shared/types';

const { CANCELLED, OPEN } = DocumentStatus;

export const hasMethodologySlugAttribute = (
  document: BoldDocument,
  methodologySlug: BoldMethodologySlug,
): boolean =>
  getOrDefault(document.externalEvents, []).some((event) =>
    eventHasMetadataAttribute({
      event,
      metadataName: BoldAttributeName.METHODOLOGY_SLUG,
      metadataValues: methodologySlug,
    }),
  );

const hasMassIDAuditResult = (
  document: BoldDocument,
  result: RuleOutputStatus,
): boolean =>
  getOrDefault(document.externalEvents, []).some(
    (event) =>
      // Individual RULE EXECUTION events also carry an Evaluation Result.
      event.name === 'RULES RESULT' &&
      getOrDefault(event.metadata?.attributes, []).some(
        ({ name, value }) =>
          name === BoldAttributeName.EVALUATION_RESULT && value === result,
      ),
  );

const isDocumentCancelled = (document: BoldDocument): boolean =>
  document.status === CANCELLED;

export const hasNonCancelledDocuments = (documents: BoldDocument[]): boolean =>
  documents.some((document) => !isDocumentCancelled(document));

const hasBlockingMassIDAuditState = (document: BoldDocument): boolean => {
  const hasPassedAuditResult = hasMassIDAuditResult(document, 'PASSED');

  if (isDocumentCancelled(document)) {
    return hasPassedAuditResult;
  }

  // Require explicit failure before allowing a retry on a closed audit.
  return (
    document.status === OPEN ||
    hasPassedAuditResult ||
    !hasMassIDAuditResult(document, 'FAILED')
  );
};

export const hasConflictingMassIDAuditForTheSameMethodology = (
  massIDAuditDocuments: BoldDocument[],
  methodologySlug: BoldMethodologySlug,
): boolean =>
  massIDAuditDocuments.some(
    (document) =>
      hasMethodologySlugAttribute(document, methodologySlug) &&
      hasBlockingMassIDAuditState(document),
  );
