import type { TicketLine } from './ticket-line-geometry';

export const DISPATCH_TITLE = /^ficha de expedicao$/i;
export const FIRST_WEIGHING = /^p?rimeira pesagem:/i;
export const SECOND_WEIGHING = /^s?egund[ae] pesagem:/i;

export const FIRST_SECOND_HEADING = /^ticket:\s*\d+$/i;

// An obscured weighing label can prevent extraction from a second ticket
// without hiding the fact that the photograph contains two documents.
export const hasDispatchAndWeighingTickets = (lines: TicketLine[]): boolean => {
  const has = (pattern: RegExp) => lines.some(({ text }) => pattern.test(text));
  const weighingLabels = [FIRST_WEIGHING, SECOND_WEIGHING].filter((label) =>
    has(label),
  );

  return (
    has(DISPATCH_TITLE) &&
    weighingLabels.length > 0 &&
    (weighingLabels.length === 2 || has(FIRST_SECOND_HEADING))
  );
};
