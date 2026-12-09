import type { RuleTestCase } from '@carrot-fndn/shared/rule/types';

import { BoldDocumentEventName } from '@carrot-fndn/shared/methodologies/bold/types';

interface CompostingCycleTimeframeTestCase extends Omit<
  RuleTestCase,
  'resultComment'
> {
  dropOffEventDate: string | undefined;
  recycledEventDate: string | undefined;
  resultComment?: string;
}

const RECYCLED_DATE = '2024-02-27T12:00:00.000Z';
const DROP_OFF_DATE_RECENT = '2024-02-25T12:00:00.000Z';
const DROP_OFF_DATE_94_DAYS = '2023-11-25T12:00:00.000Z';
const DROP_OFF_DATE_60_DAYS = '2023-12-29T12:00:00.000Z';
const DROP_OFF_DATE_59_DAYS = '2023-12-30T12:00:00.000Z';
const DROP_OFF_DATE_180_DAYS = '2023-08-31T12:00:00.000Z';
const DROP_OFF_DATE_181_DAYS = '2023-08-30T12:00:00.000Z';

const { DROP_OFF, RECYCLED } = BoldDocumentEventName;

export const compostingCycleTimeframeTestCases: CompostingCycleTimeframeTestCase[] =
  [
    {
      dropOffEventDate: DROP_OFF_DATE_RECENT,
      manifestExample: true,
      recycledEventDate: RECYCLED_DATE,
      resultComment:
        'The composting cycle duration of 2 days is below the minimum accepted range of 60 days.',
      resultStatus: 'FAILED',
      scenario: 'Time interval is less than 60 days (2 days)',
    },
    {
      dropOffEventDate: undefined,
      recycledEventDate: RECYCLED_DATE,
      resultStatus: 'FAILED',
      scenario: `The "${DROP_OFF}" event date is missing`,
    },
    {
      dropOffEventDate: DROP_OFF_DATE_94_DAYS,
      manifestExample: true,
      recycledEventDate: RECYCLED_DATE,
      resultComment:
        'The composting cycle duration of 94 days is within the accepted range of 60 to 180 days.',
      resultStatus: 'PASSED',
      scenario: 'Time interval is within range (94 days)',
    },
    {
      dropOffEventDate: DROP_OFF_DATE_60_DAYS,
      recycledEventDate: RECYCLED_DATE,
      resultStatus: 'PASSED',
      scenario: 'Edge case: Exactly 60 days (minimum allowed)',
    },
    {
      dropOffEventDate: DROP_OFF_DATE_180_DAYS,
      recycledEventDate: RECYCLED_DATE,
      resultStatus: 'PASSED',
      scenario: 'Edge case: Exactly 180 days (maximum allowed)',
    },
    {
      dropOffEventDate: DROP_OFF_DATE_59_DAYS,
      recycledEventDate: RECYCLED_DATE,
      resultStatus: 'FAILED',
      scenario: 'Edge case: 59 days (just below minimum)',
    },
    {
      dropOffEventDate: DROP_OFF_DATE_181_DAYS,
      recycledEventDate: RECYCLED_DATE,
      resultStatus: 'FAILED',
      scenario: 'Edge case: 181 days (just above maximum)',
    },
    {
      dropOffEventDate: DROP_OFF_DATE_94_DAYS,
      recycledEventDate: undefined,
      resultStatus: 'FAILED',
      scenario: `The "${RECYCLED}" event date is missing`,
    },
    {
      dropOffEventDate: '2023-12-29T04:00:00-08:00',
      recycledEventDate: '2024-02-27T14:00:00+02:00',
      resultStatus: 'PASSED',
      scenario: 'Exactly 60 days with equivalent offsets',
    },
    {
      dropOffEventDate: DROP_OFF_DATE_60_DAYS,
      recycledEventDate: '2024-02-27T11:59:52Z',
      resultStatus: 'PASSED',
      scenario: 'Timestamp jitter just below the nominal minimum',
    },
    {
      dropOffEventDate: '2023-12-29T04:00:00-08:00',
      recycledEventDate: '2024-02-27T14:00:01+02:00',
      resultStatus: 'PASSED',
      scenario: 'One second above 60 days',
    },
    {
      dropOffEventDate: '2023-08-31T04:00:00-08:00',
      recycledEventDate: '2024-02-27T14:00:00+02:00',
      resultStatus: 'PASSED',
      scenario: 'Exactly 180 days with equivalent offsets',
    },
    {
      dropOffEventDate: DROP_OFF_DATE_180_DAYS,
      recycledEventDate: '2024-02-27T11:59:59Z',
      resultStatus: 'PASSED',
      scenario: 'One second below 180 days',
    },
    {
      dropOffEventDate: '2023-08-31T04:00:00-08:00',
      recycledEventDate: '2024-02-27T14:00:08+02:00',
      resultStatus: 'PASSED',
      scenario: 'Timestamp jitter just above the nominal maximum',
    },
    {
      dropOffEventDate: '2023-12-29T04:00:00-08:00',
      recycledEventDate: '2024-02-27T13:00:00.000+02:00',
      resultStatus: 'PASSED',
      scenario: 'Exactly at the lower tolerance limit with offsets',
    },
    {
      dropOffEventDate: DROP_OFF_DATE_60_DAYS,
      recycledEventDate: '2024-02-27T10:59:59.999Z',
      resultStatus: 'FAILED',
      scenario: 'One millisecond below the lower tolerance limit',
    },
    {
      dropOffEventDate: DROP_OFF_DATE_180_DAYS,
      recycledEventDate: '2024-02-27T13:00:00.000Z',
      resultStatus: 'PASSED',
      scenario: 'Exactly at the upper tolerance limit',
    },
    {
      dropOffEventDate: '2023-08-31T04:00:00-08:00',
      recycledEventDate: '2024-02-27T15:00:00.001+02:00',
      resultStatus: 'FAILED',
      scenario: 'One millisecond above the upper tolerance limit with offsets',
    },
  ];
