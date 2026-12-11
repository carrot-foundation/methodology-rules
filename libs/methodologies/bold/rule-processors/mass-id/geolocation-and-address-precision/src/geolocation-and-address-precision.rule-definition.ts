import type { BaseRuleDefinition } from '@carrot-fndn/shared/rule/types';

import {
  type DocumentQueryCriteria,
  PARTICIPANT_ACCREDITATION_DOCUMENT_QUERY_CRITERIA,
} from '@carrot-fndn/shared/methodologies/bold/io-helpers';
import { BoldDocumentEventName } from '@carrot-fndn/shared/methodologies/bold/types';

export const ruleDefinition = {
  description:
    'Validates event addresses against accredited addresses. Up to 2 km, the address passes and GPS is checked when available. Above 2 km through 30 km, matching addresses require review and captured recycler GPS is checked against the accredited address. Recycler GPS beyond 2 km fails even if the addresses match, unless an approved GPS exception applies. Event addresses beyond 30 km fail.',
  events: [BoldDocumentEventName.DROP_OFF, BoldDocumentEventName.PICK_UP],
  input: PARTICIPANT_ACCREDITATION_DOCUMENT_QUERY_CRITERIA,
  name: 'Geolocation Precision',
  slug: 'geolocation-and-address-precision',
  version: '1.2.2',
} as const satisfies BaseRuleDefinition<DocumentQueryCriteria>;
