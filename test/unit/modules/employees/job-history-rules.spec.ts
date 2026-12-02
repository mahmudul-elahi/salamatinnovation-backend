import { describe, expect, it } from 'vitest';
import { fromCalendarDate as d } from '../../../../src/common/time/calendar-date.js';
import {
  effectiveDate,
  jobChangeDateError,
  joiningDateMoveError,
  planChange,
} from '../../../../src/modules/employees/job-history-rules.js';

const current = { id: 'cur', startDate: d('2026-03-01') };
const previous = (sameValue: boolean) => ({
  id: 'prev',
  startDate: d('2026-01-01'),
  sameValue,
});

describe('job history rules', () => {
  describe('planChange', () => {
    it.each([
      ['no current row', null, null, '2026-05-01', { kind: 'start' }],
      [
        'a later start',
        current,
        previous(false),
        '2026-05-01',
        { kind: 'append', closeId: 'cur' },
      ],
      [
        'the same start day',
        current,
        previous(false),
        '2026-03-01',
        { kind: 'correct', rowId: 'cur' },
      ],
      [
        'the same start day, no previous row',
        current,
        null,
        '2026-03-01',
        { kind: 'correct', rowId: 'cur' },
      ],
      [
        "the same start day, back to the previous row's value",
        current,
        previous(true),
        '2026-03-01',
        { kind: 'reopen', deleteId: 'cur', reopenId: 'prev' },
      ],
    ])('%s', (_case, cur, prev, start, plan) => {
      expect(planChange(cur, prev, d(start))).toEqual(plan);
    });

    it('never lands before the current row', () => {
      expect(() => planChange(current, null, d('2026-02-01'))).toThrow();
    });
  });

  describe('jobChangeDateError', () => {
    const base = {
      today: d('2026-12-02'),
      joiningDate: d('2026-01-15'),
      currentStart: d('2026-03-01'),
      what: 'designation',
    };

    it.each([
      ['today', '2026-12-02', null],
      ['back-dated after the current start', '2026-06-01', null],
      ['on the current start (a correction)', '2026-03-01', null],
      ['before the current start', '2026-02-01', /started on 2026-03-01/],
      ['before the joining date', '2026-01-01', /joining date \(2026-01-15\)/],
      ['tomorrow', '2026-12-03', /future/],
    ])('%s', (_case, start, error) => {
      const message = jobChangeDateError({ ...base, startDate: d(start) });
      if (error === null) expect(message).toBeNull();
      else expect(message).toMatch(error);
    });

    it('allows the future start day of someone who has not joined yet', () => {
      const future = {
        ...base,
        joiningDate: d('2027-01-01'),
        currentStart: d('2027-01-01'),
      };
      expect(
        jobChangeDateError({ ...future, startDate: d('2027-01-01') }),
      ).toBeNull();
      expect(
        jobChangeDateError({ ...future, startDate: d('2027-01-02') }),
      ).toMatch(/future/);
    });

    it('allows any date from joining to today without a current value', () => {
      expect(
        jobChangeDateError({
          ...base,
          currentStart: null,
          startDate: d('2026-01-15'),
        }),
      ).toBeNull();
    });
  });

  it.each([
    ['today', '2026-12-02', null, '2026-12-02'],
    [
      'today, after the current start',
      '2026-12-02',
      '2026-03-01',
      '2026-12-02',
    ],
    ['a future current start', '2026-12-02', '2027-01-01', '2027-01-01'],
  ])('an edit takes effect %s', (_case, today, start, expected) => {
    expect(effectiveDate(d(today), start ? d(start) : null)).toEqual(
      d(expected),
    );
  });

  it.each([
    ['no later change', '2026-02-01', null, null],
    ['before the first change', '2026-02-01', '2026-03-01', null],
    ['on the first change', '2026-03-01', '2026-03-01', /2026-03-01/],
    ['after the first change', '2026-04-01', '2026-03-01', /2026-03-01/],
  ])('the joining date may move: %s', (_case, joining, second, error) => {
    const message = joiningDateMoveError(
      d(joining),
      second ? d(second) : null,
      'department',
    );
    if (error === null) expect(message).toBeNull();
    else expect(message).toMatch(error);
  });
});
