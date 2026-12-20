import { describe, expect, it } from 'vitest';
import {
  MAX_TRIP_DAYS,
  filterClustersByDay,
  isClusterMetaEmpty,
  isValidDayNumber,
  isValidIsoDate,
  isValidStartTime,
  listTripDays,
  resolveDayDate,
  resolveScheduledEvaluationDate,
} from '../itinerary.js';
import type { Cluster, ClusterMetaEntry } from '../types.js';

function cluster(key: string): Cluster {
  return { key, name: key, spotIds: [], centroid: null };
}

function meta(
  clusterKey: string,
  extra: Partial<Omit<ClusterMetaEntry, 'clusterKey'>> = {},
): ClusterMetaEntry {
  return { clusterKey, customName: '', ...extra };
}

describe('isValidIsoDate', () => {
  it('accepts real calendar dates including leap days', () => {
    expect(isValidIsoDate('2026-12-20')).toBe(true);
    expect(isValidIsoDate('2024-02-29')).toBe(true);
    expect(isValidIsoDate('2026-01-01')).toBe(true);
    expect(isValidIsoDate('2026-12-31')).toBe(true);
  });

  it('rejects impossible dates and malformed input', () => {
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026-02-29')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('2026-00-10')).toBe(false);
    expect(isValidIsoDate('2026-12-00')).toBe(false);
    expect(isValidIsoDate(null)).toBe(false);
    expect(isValidIsoDate(undefined)).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
    expect(isValidIsoDate('20-12-2026')).toBe(false);
  });
});

describe('isValidStartTime', () => {
  it('accepts 24h HH:mm values', () => {
    expect(isValidStartTime('00:00')).toBe(true);
    expect(isValidStartTime('08:30')).toBe(true);
    expect(isValidStartTime('23:59')).toBe(true);
  });

  it('rejects malformed or out-of-range times', () => {
    expect(isValidStartTime('24:00')).toBe(false);
    expect(isValidStartTime('8:30')).toBe(false);
    expect(isValidStartTime('12:60')).toBe(false);
    expect(isValidStartTime('23:5')).toBe(false);
    expect(isValidStartTime(null)).toBe(false);
    expect(isValidStartTime(undefined)).toBe(false);
    expect(isValidStartTime('')).toBe(false);
  });
});

describe('isValidDayNumber', () => {
  it('accepts integers from 1 through MAX_TRIP_DAYS', () => {
    expect(MAX_TRIP_DAYS).toBe(30);
    expect(isValidDayNumber(1)).toBe(true);
    expect(isValidDayNumber(15)).toBe(true);
    expect(isValidDayNumber(30)).toBe(true);
  });

  it('rejects out-of-range and non-integer values', () => {
    expect(isValidDayNumber(0)).toBe(false);
    expect(isValidDayNumber(31)).toBe(false);
    expect(isValidDayNumber(1.5)).toBe(false);
    expect(isValidDayNumber(-1)).toBe(false);
    expect(isValidDayNumber(Number.NaN)).toBe(false);
    expect(isValidDayNumber('1')).toBe(false);
    expect(isValidDayNumber(null)).toBe(false);
    expect(isValidDayNumber(undefined)).toBe(false);
  });
});

describe('isClusterMetaEmpty', () => {
  const base = { customName: '', customOrder: [], dayNumber: null, startTime: null };

  it('is true when name, order, day and time are all unset', () => {
    expect(isClusterMetaEmpty(base)).toBe(true);
    expect(isClusterMetaEmpty({ customName: '   ', customOrder: undefined, dayNumber: undefined, startTime: undefined })).toBe(true);
  });

  it('is false when any field is set', () => {
    expect(isClusterMetaEmpty({ ...base, customName: 'Old Quarter' })).toBe(false);
    expect(isClusterMetaEmpty({ ...base, customOrder: ['spot-1'] })).toBe(false);
    expect(isClusterMetaEmpty({ ...base, dayNumber: 2 })).toBe(false);
    expect(isClusterMetaEmpty({ ...base, startTime: '08:00' })).toBe(false);
    expect(isClusterMetaEmpty({ ...base, dayNumber: 0 })).toBe(false);
  });
});

describe('resolveDayDate', () => {
  it('returns the start date for day 1', () => {
    expect(resolveDayDate('2026-12-20', 1)).toEqual({
      year: 2026,
      month: 12,
      day: 20,
      dayOfWeek: 0,
      isoDate: '2026-12-20',
    });
  });

  it('adds (dayNumber - 1) days using UTC arithmetic', () => {
    expect(resolveDayDate('2026-12-20', 2)?.isoDate).toBe('2026-12-21');
    expect(resolveDayDate('2026-12-20', 2)?.dayOfWeek).toBe(1);
    expect(resolveDayDate('2026-12-25', 10)).toEqual({
      year: 2027,
      month: 1,
      day: 3,
      dayOfWeek: 0,
      isoDate: '2027-01-03',
    });
  });

  it('handles month and leap-year rollover', () => {
    expect(resolveDayDate('2026-01-31', 2)?.isoDate).toBe('2026-02-01');
    expect(resolveDayDate('2024-02-28', 2)?.isoDate).toBe('2024-02-29');
    expect(resolveDayDate('2024-02-28', 3)?.isoDate).toBe('2024-03-01');
    expect(resolveDayDate('2026-12-31', 2)?.isoDate).toBe('2027-01-01');
  });

  it('returns null for invalid start dates or day numbers', () => {
    expect(resolveDayDate('2026-02-30', 1)).toBeNull();
    expect(resolveDayDate(null, 1)).toBeNull();
    expect(resolveDayDate(undefined, 1)).toBeNull();
    expect(resolveDayDate('2026-12-20', 0)).toBeNull();
    expect(resolveDayDate('2026-12-20', 31)).toBeNull();
    expect(resolveDayDate('2026-12-20', 1.5)).toBeNull();
  });
});

describe('resolveScheduledEvaluationDate', () => {
  const fallbackNow = new Date(2026, 11, 20, 15, 30, 0, 0);

  it('mode scheduled_datetime when day date and start time are valid', () => {
    const target = resolveScheduledEvaluationDate(
      { startDate: '2026-12-20', dayNumber: 2, startTime: '08:30' },
      fallbackNow,
    );
    expect(target.mode).toBe('scheduled_datetime');
    expect(target.ignoreWeekday).toBe(false);
    expect(target.dayOfWeek).toBe(1);
    expect(target.scheduledTime).toBe('08:30');
    expect(target.date.getFullYear()).toBe(2026);
    expect(target.date.getMonth()).toBe(11);
    expect(target.date.getDate()).toBe(21);
    expect(target.date.getHours()).toBe(8);
    expect(target.date.getMinutes()).toBe(30);
    expect(target.date.getSeconds()).toBe(0);
    expect(target.date.getMilliseconds()).toBe(0);
  });

  it('mode scheduled_time when only start time is valid', () => {
    const target = resolveScheduledEvaluationDate(
      { startDate: '2026-12-20', dayNumber: null, startTime: '09:15' },
      fallbackNow,
    );
    expect(target.mode).toBe('scheduled_time');
    expect(target.ignoreWeekday).toBe(true);
    expect(target.dayOfWeek).toBeUndefined();
    expect(target.scheduledTime).toBe('09:15');
    expect(target.date.getFullYear()).toBe(2026);
    expect(target.date.getMonth()).toBe(11);
    expect(target.date.getDate()).toBe(20);
    expect(target.date.getHours()).toBe(9);
    expect(target.date.getMinutes()).toBe(15);
    expect(target.date.getSeconds()).toBe(0);
  });

  it('mode scheduled_time when the day date cannot be resolved', () => {
    const target = resolveScheduledEvaluationDate({ dayNumber: 2, startTime: '07:45' }, fallbackNow);
    expect(target.mode).toBe('scheduled_time');
    expect(target.ignoreWeekday).toBe(true);
    expect(target.scheduledTime).toBe('07:45');
  });

  it('mode scheduled_day when only a resolvable day is set', () => {
    const target = resolveScheduledEvaluationDate(
      { startDate: '2026-12-20', dayNumber: 3, startTime: null },
      fallbackNow,
    );
    expect(target).toEqual({
      mode: 'scheduled_day',
      date: fallbackNow,
      dayOfWeek: 2,
      ignoreWeekday: false,
    });
    expect(target.date).toBe(fallbackNow);
  });

  it('treats invalid start time as unset and falls back to scheduled_day', () => {
    const target = resolveScheduledEvaluationDate(
      { startDate: '2026-12-20', dayNumber: 1, startTime: '24:00' },
      fallbackNow,
    );
    expect(target.mode).toBe('scheduled_day');
    expect(target.dayOfWeek).toBe(0);
    expect(target.scheduledTime).toBeUndefined();
  });

  it('mode live when nothing valid is scheduled', () => {
    const target = resolveScheduledEvaluationDate({}, fallbackNow);
    expect(target).toEqual({
      mode: 'live',
      date: fallbackNow,
      ignoreWeekday: false,
    });
    expect(target.date).toBe(fallbackNow);
  });
});

describe('listTripDays', () => {
  it('counts clusters per valid day and tracks unscheduled clusters', () => {
    const clusters = [cluster('a'), cluster('b'), cluster('c'), cluster('d'), cluster('e')];
    const summary = listTripDays(clusters, [
      meta('a', { dayNumber: 2 }),
      meta('b', { dayNumber: 1 }),
      meta('c', { dayNumber: 2 }),
      meta('d', { dayNumber: 31 }),
    ]);
    expect(summary).toEqual({
      days: [1, 2],
      hasUnscheduled: true,
      countsByDay: { 1: 1, 2: 2 },
      unscheduledCount: 2,
    });
  });

  it('returns empty summary when there are no clusters', () => {
    expect(listTripDays([], [])).toEqual({
      days: [],
      hasUnscheduled: false,
      countsByDay: {},
      unscheduledCount: 0,
    });
  });

  it('keeps days contiguous from 1 up to the highest scheduled day', () => {
    const summary = listTripDays([cluster('a'), cluster('b')], [
      meta('a', { dayNumber: 3 }),
      meta('b', { dayNumber: 3 }),
    ]);
    expect(summary).toEqual({
      days: [1, 2, 3],
      hasUnscheduled: false,
      countsByDay: { 1: 0, 2: 0, 3: 2 },
      unscheduledCount: 0,
    });
  });

  it('keeps Day 1 visible when a trip has spots and a valid start date but no day yet', () => {
    const summary = listTripDays(
      [cluster('a'), cluster('b')],
      [meta('a'), meta('b')],
      { startDate: '2026-12-20' },
    );
    expect(summary).toEqual({
      days: [1],
      hasUnscheduled: true,
      countsByDay: { 1: 0 },
      unscheduledCount: 2,
    });
  });

  it('keeps no days when the start date is missing or invalid', () => {
    const clusters = [cluster('a')];
    const invalid: Array<string | null | undefined> = [null, undefined, '', '2026-02-30'];
    for (const startDate of invalid) {
      expect(listTripDays(clusters, [meta('a')], { startDate })).toEqual({
        days: [],
        hasUnscheduled: true,
        countsByDay: {},
        unscheduledCount: 1,
      });
    }
  });

  it('keeps no days when there are no clusters even with a valid start date', () => {
    expect(listTripDays([], [], { startDate: '2026-12-20' })).toEqual({
      days: [],
      hasUnscheduled: false,
      countsByDay: {},
      unscheduledCount: 0,
    });
  });
});

describe('filterClustersByDay', () => {
  const clusters = [
    cluster('a'),
    cluster('b'),
    cluster('c'),
    cluster('d'),
    cluster('e'),
    cluster('f'),
    cluster('g'),
    cluster('h'),
  ];
  const clusterMeta = [
    meta('a', { dayNumber: 2, startTime: null }),
    meta('b', { dayNumber: 2, startTime: '10:00' }),
    meta('c', { dayNumber: 2, startTime: '08:00' }),
    meta('d', { dayNumber: 2, startTime: null }),
    meta('e', { dayNumber: 2, startTime: '08:00' }),
    meta('f', { dayNumber: 1, startTime: '09:00' }),
    meta('g', { dayNumber: undefined }),
    meta('h', { dayNumber: 31, startTime: '07:00' }),
  ];

  it("returns a copy of all clusters for 'all'", () => {
    const result = filterClustersByDay(clusters, clusterMeta, 'all');
    expect(result).toEqual(clusters);
    expect(result).not.toBe(clusters);
  });

  it("filters to clusters with missing or invalid day numbers for 'unscheduled'", () => {
    const result = filterClustersByDay(clusters, clusterMeta, 'unscheduled');
    expect(result.map((item) => item.key)).toEqual(['g', 'h']);
  });

  it('filters by numeric day and sorts by startTime with nulls last and stable ties', () => {
    const result = filterClustersByDay(clusters, clusterMeta, 2);
    expect(result.map((item) => item.key)).toEqual(['c', 'e', 'b', 'a', 'd']);
  });

  it('returns an empty list when no cluster is assigned to the day', () => {
    expect(filterClustersByDay(clusters, clusterMeta, 5)).toEqual([]);
  });
});
