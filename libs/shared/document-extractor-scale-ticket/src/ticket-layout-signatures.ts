import type { TicketLine } from './ticket-line-geometry';

export const DISPATCH_TITLE = /^ficha de expedicao$/i;
export const FIRST_WEIGHING = /^p?rimeira pesagem:/i;
export const SECOND_WEIGHING = /^s?egund[ae] pesagem:/i;

// A photo with both independent ticket signatures cannot identify which
// ticket belongs to the weighing, regardless of accreditation layout order.
export const hasDispatchAndWeighingTickets = (lines: TicketLine[]): boolean =>
  [DISPATCH_TITLE, FIRST_WEIGHING, SECOND_WEIGHING].every((label) =>
    lines.some(({ text }) => label.test(text)),
  );
