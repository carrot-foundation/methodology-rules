import type { BaseRuleDefinition } from '@carrot-fndn/shared/rule/types';

import { BoldDocumentEventName } from '@carrot-fndn/shared/methodologies/bold/types';

export const ruleDefinition = {
  description:
    'Checks MassID uniqueness using collection and delivery details, participants, mass, and applicable waste classification. Uses the vehicle plate when required and sends matching plate-exempt MassIDs for manual review when occurrence identity is uncertain.',
  events: [
    BoldDocumentEventName.ACTOR,
    BoldDocumentEventName.DROP_OFF,
    BoldDocumentEventName.PICK_UP,
  ],
  name: 'Uniqueness Check',
  slug: 'waste-mass-is-unique',
  version: '1.2.1',
} as const satisfies BaseRuleDefinition;
