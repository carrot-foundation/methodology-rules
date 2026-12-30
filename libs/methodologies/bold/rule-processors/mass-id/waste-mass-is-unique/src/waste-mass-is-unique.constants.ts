import { BoldDocumentCategory } from '@carrot-fndn/shared/methodologies/bold/types';

const { MASS_ID } = BoldDocumentCategory;

export const RESULT_COMMENTS = {
  failed: {
    VALID_DUPLICATE_FOUND: (
      totalDuplicates: number,
      validDuplicatesCount: number,
    ) =>
      `${totalDuplicates} similar ${MASS_ID}s were found, of which ${validDuplicatesCount} are not cancelled.`,
  },
  passed: {
    NO_DUPLICATES_FOUND: `No other ${MASS_ID}s with the same attributes were found.`,
    ONLY_CANCELLED_DUPLICATES: (
      totalDuplicates: number,
      cancelledCount: number,
    ) =>
      `${totalDuplicates} similar ${MASS_ID}s were found, but all are cancelled (${cancelledCount}).`,
  },
  reviewRequired: {
    AMBIGUOUS_PLATE_EXEMPT_MATCH: (candidateCount: number) =>
      `${candidateCount} other active ${MASS_ID}s matched the collection and delivery details, participants, mass, and applicable waste classification. Review is required to determine whether they describe the same occurrence.`,
  },
} as const;
