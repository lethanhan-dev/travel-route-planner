import { describe, expect, it } from 'vitest';
import {
  MAX_TRIP_DAYS,
  buildDayClusters,
  dayClusterKey,
  filterClustersByDay,
  filterDayClustersByDay,
  filterSpotsByDay,
  hasExplicitSpotDays,
  isClusterMetaEmpty,
  isDayClusterKey,
  isValidDayNumber,
  isValidIsoDate,
  isValidStartTime,
  listTripDays,
  listTripDaysFromSpots,
  parseDayClusterKey,
  resolveDayDate,
  resolveDayStartTime,
  resolveEffectiveSpotDays,
  resolveScheduledEvaluationDate,
} from '../itinerary.js';
import { applyManualOverrides } from '../clustering.js';
import {
  UNSCHEDULED_DAY_KEY,
} from '../types.js';
import type { Cluster, ClusterMetaEntry, Spot } from '../types.js';

function cluster(key: string): Cluster {
  return { key, name: key, spotIds: [], centroid: null };
}

function spot(id: string, extra: Partial<Spot> = {}): Spot {
  return {
    id,
    tripId: 'trip-1',
    name: id,
    lat: 10,
    lng: 106,
    category: 'landmark',
    sortOrder: 0,
    ...extra,
  };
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

describe('day cluster keys', () => {
  it('builds day keys from day numbers', () => {
    expect(dayClusterKey(1)).toBe('day-1');
    expect(dayClusterKey(30)).toBe('day-30');
  });

  it('recognizes reserved day keys and rejects non-day keys', () => {
    expect(isDayClusterKey('day-1')).toBe(true);
    expect(isDayClusterKey('day-30')).toBe(true);
    expect(isDayClusterKey(UNSCHEDULED_DAY_KEY)).toBe(true);
    expect(isDayClusterKey('day-0')).toBe(false);
    expect(isDayClusterKey('day-31')).toBe(false);
    expect(isDayClusterKey('day-foo')).toBe(false);
    expect(isDayClusterKey('day-01')).toBe(false);
    expect(isDayClusterKey('cluster-1')).toBe(false);
    expect(isDayClusterKey('')).toBe(false);
    expect(isDayClusterKey(null)).toBe(false);
    expect(isDayClusterKey(undefined)).toBe(false);
  });

  it('parses day keys into day numbers or unscheduled', () => {
    expect(parseDayClusterKey('day-1')).toBe(1);
    expect(parseDayClusterKey('day-12')).toBe(12);
    expect(parseDayClusterKey('day-30')).toBe(30);
    expect(parseDayClusterKey(UNSCHEDULED_DAY_KEY)).toBe('unscheduled');
    expect(parseDayClusterKey('day-0')).toBeNull();
    expect(parseDayClusterKey('day-31')).toBeNull();
    expect(parseDayClusterKey('day-foo')).toBeNull();
    expect(parseDayClusterKey('cluster-1')).toBeNull();
    expect(parseDayClusterKey(null)).toBeNull();
    expect(parseDayClusterKey(undefined)).toBeNull();
  });
});

describe('resolveEffectiveSpotDays', () => {
  it('falls back to legacy geo cluster metadata when spots have no explicit days', () => {
    const spots = [
      spot('a', { dayNumber: null }),
      spot('b'),
      spot('c', { dayNumber: null }),
    ];
    const geoClusters: Cluster[] = [
      { key: 'cluster-1', name: 'Cụm 1', spotIds: ['a', 'b'], centroid: null },
      { key: 'cluster-2', name: 'Cụm 2', spotIds: ['c'], centroid: null },
    ];
    const clusterMeta = [
      meta('cluster-1', { dayNumber: 2 }),
      meta('cluster-2'),
    ];

    expect(hasExplicitSpotDays(spots)).toBe(false);
    const effective = resolveEffectiveSpotDays(spots, geoClusters, clusterMeta);
    expect(effective.get('a')).toBe(2);
    expect(effective.get('b')).toBe(2);
    expect(effective.get('c')).toBeNull();
  });

  it('lets explicit spot.dayNumber take precedence over cluster metadata', () => {
    const spots = [
      spot('a', { dayNumber: 1 }),
      spot('b', { dayNumber: null }),
      spot('c', { dayNumber: 3 }),
    ];
    const geoClusters: Cluster[] = [
      { key: 'cluster-1', name: 'Cụm 1', spotIds: ['a', 'b', 'c'], centroid: null },
    ];
    const clusterMeta = [meta('cluster-1', { dayNumber: 2 })];

    expect(hasExplicitSpotDays(spots)).toBe(true);
    const effective = resolveEffectiveSpotDays(spots, geoClusters, clusterMeta);
    expect(effective.get('a')).toBe(1);
    expect(effective.get('b')).toBeNull();
    expect(effective.get('c')).toBe(3);
  });

  it('normalizes invalid explicit day numbers to null', () => {
    const spots = [spot('a', { dayNumber: 31 }), spot('b', { dayNumber: 0 })];
    const effective = resolveEffectiveSpotDays(spots, [], []);
    expect(effective.get('a')).toBeNull();
    expect(effective.get('b')).toBeNull();
  });
});

describe('day itineraries across geo clusters', () => {
  function buildFixture(): {
    spots: Spot[];
    geoClusters: Cluster[];
    clusterMeta: ClusterMetaEntry[];
  } {
    const clusterSpecs: Array<{ key: string; count: number }> = [
      { key: 'cluster-1', count: 5 },
      { key: 'cluster-2', count: 6 },
      { key: 'cluster-3', count: 4 },
      { key: 'cluster-4', count: 4 },
    ];
    const dayPlanByCluster: Record<string, Array<number | null>> = {
      'cluster-1': [1, 1, 2, 2, 3],
      'cluster-2': [1, 1, 1, 2, 2, 3],
      'cluster-3': [1, 2, 2, 3],
      'cluster-4': [1, 1, 2, 3],
    };
    const spots: Spot[] = [];
    const geoClusters: Cluster[] = [];
    for (const spec of clusterSpecs) {
      const ids: string[] = [];
      const plan = dayPlanByCluster[spec.key] ?? [];
      for (let index = 0; index < spec.count; index += 1) {
        const id = `${spec.key}-s${index + 1}`;
        ids.push(id);
        spots.push(spot(id, { dayNumber: plan[index] ?? null }));
      }
      geoClusters.push({
        key: spec.key,
        name: spec.key,
        spotIds: ids,
        centroid: null,
      });
    }
    // 20th spot stays unscheduled to exercise the unscheduled bucket.
    spots.push(spot('unscheduled-s1', { dayNumber: null }));

    const clusterMeta = clusterSpecs.map((spec) => meta(spec.key));
    return { spots, geoClusters, clusterMeta };
  }

  it('groups 20 spots into 8 / 7 / 4 scheduled spots plus 1 unscheduled', () => {
    const { spots, geoClusters, clusterMeta } = buildFixture();
    expect(spots).toHaveLength(20);
    expect(geoClusters.map((c) => c.spotIds.length)).toEqual([5, 6, 4, 4]);

    const effective = resolveEffectiveSpotDays(spots, geoClusters, clusterMeta);
    const summary = listTripDaysFromSpots(spots, geoClusters, clusterMeta);
    expect(summary).toEqual({
      days: [1, 2, 3],
      hasUnscheduled: true,
      countsByDay: { 1: 8, 2: 7, 3: 4 },
      unscheduledCount: 1,
    });

    expect(filterSpotsByDay(spots, effective, 1)).toHaveLength(8);
    expect(filterSpotsByDay(spots, effective, 2)).toHaveLength(7);
    expect(filterSpotsByDay(spots, effective, 3)).toHaveLength(4);
    expect(filterSpotsByDay(spots, effective, 'unscheduled').map((s) => s.id)).toEqual([
      'unscheduled-s1',
    ]);
    expect(filterSpotsByDay(spots, effective, 'all')).toHaveLength(20);
  });

  it('builds day clusters with spot ids, centroids and unscheduled bucket', () => {
    const { spots, geoClusters, clusterMeta } = buildFixture();
    const dayClusters = buildDayClusters(spots, geoClusters, clusterMeta);
    expect(dayClusters.map((c) => c.key)).toEqual(['day-1', 'day-2', 'day-3', UNSCHEDULED_DAY_KEY]);
    expect(dayClusters.map((c) => c.name)).toEqual([
      'Ngày 1',
      'Ngày 2',
      'Ngày 3',
      'Chưa xếp ngày',
    ]);
    expect(dayClusters.map((c) => c.spotIds.length)).toEqual([8, 7, 4, 1]);
    expect(dayClusters[0]?.centroid).not.toBeNull();
    expect(dayClusters[3]?.spotIds).toEqual(['unscheduled-s1']);

    expect(filterDayClustersByDay(dayClusters, 'all')).toHaveLength(4);
    expect(filterDayClustersByDay(dayClusters, 2).map((c) => c.key)).toEqual(['day-2']);
    expect(filterDayClustersByDay(dayClusters, 'unscheduled').map((c) => c.key)).toEqual([
      UNSCHEDULED_DAY_KEY,
    ]);
    expect(filterDayClustersByDay(dayClusters, 5)).toEqual([]);
  });

  it('supports legacy clusterMeta day assignment end-to-end', () => {
    const spots = [
      spot('a', { dayNumber: null }),
      spot('b', { dayNumber: null }),
      spot('c', { dayNumber: null }),
    ];
    const geoClusters: Cluster[] = [
      { key: 'cluster-1', name: 'Cụm 1', spotIds: ['a', 'b'], centroid: null },
      { key: 'cluster-2', name: 'Cụm 2', spotIds: ['c'], centroid: null },
    ];
    const clusterMeta = [
      meta('cluster-1', { dayNumber: 1 }),
      meta('cluster-2', { dayNumber: 2 }),
    ];

    const dayClusters = buildDayClusters(spots, geoClusters, clusterMeta);
    expect(dayClusters.map((c) => c.key)).toEqual(['day-1', 'day-2']);
    expect(dayClusters.map((c) => c.spotIds)).toEqual([['a', 'b'], ['c']]);

    expect(listTripDaysFromSpots(spots, geoClusters, clusterMeta)).toEqual({
      days: [1, 2],
      hasUnscheduled: false,
      countsByDay: { 1: 2, 2: 1 },
      unscheduledCount: 0,
    });
  });
});

describe('buildDayClusters options', () => {
  it('keeps empty days contiguous and respects extraDays', () => {
    const spots = [spot('a', { dayNumber: 1, lat: 10, lng: 20 })];
    const dayClusters = buildDayClusters(spots, [], [], { extraDays: [3] });
    expect(dayClusters.map((c) => c.key)).toEqual(['day-1', 'day-2', 'day-3']);
    expect(dayClusters.map((c) => c.spotIds)).toEqual([['a'], [], []]);
    expect(dayClusters[1]?.centroid).toBeNull();
    expect(dayClusters[2]?.centroid).toBeNull();
  });

  it('ignores invalid extraDays', () => {
    const spots = [spot('a', { dayNumber: 1 })];
    const dayClusters = buildDayClusters(spots, [], [], { extraDays: [0, 31, 1.5] });
    expect(dayClusters.map((c) => c.key)).toEqual(['day-1']);
  });

  it('shows an empty Day 1 when a trip has spots and a valid startDate', () => {
    const spots = [spot('a'), spot('b')];
    const dayClusters = buildDayClusters(spots, [], [], { startDate: '2026-12-20' });
    expect(dayClusters.map((c) => c.key)).toEqual(['day-1', UNSCHEDULED_DAY_KEY]);
    expect(dayClusters[0]?.spotIds).toEqual([]);
    expect(dayClusters[1]?.spotIds).toEqual(['a', 'b']);
  });

  it('shows no days for empty trips or invalid start dates', () => {
    expect(buildDayClusters([], [], [])).toEqual([]);
    const dayClusters = buildDayClusters([spot('a')], [], [], { startDate: '2026-02-30' });
    expect(dayClusters.map((c) => c.key)).toEqual([UNSCHEDULED_DAY_KEY]);
  });

  it('can omit the unscheduled bucket', () => {
    const spots = [spot('a', { dayNumber: 2 }), spot('b')];
    const dayClusters = buildDayClusters(spots, [], [], { includeUnscheduled: false });
    expect(dayClusters.map((c) => c.key)).toEqual(['day-1', 'day-2']);
    expect(dayClusters.map((c) => c.spotIds)).toEqual([[], ['a']]);
  });

  it('computes centroids from spot coordinates', () => {
    const spots = [
      spot('a', { dayNumber: 1, lat: 10, lng: 106 }),
      spot('b', { dayNumber: 1, lat: 12, lng: 108 }),
    ];
    const [dayOne] = buildDayClusters(spots, [], []);
    expect(dayOne?.centroid).toEqual({ lat: 11, lng: 107 });
  });
});

describe('resolveDayStartTime', () => {
  it('prefers a direct day-* metadata entry', () => {
    const geoClusters: Cluster[] = [
      { key: 'cluster-1', name: 'Cụm 1', spotIds: ['a'], centroid: null },
    ];
    const clusterMeta = [
      meta('cluster-1', { dayNumber: 2, startTime: '07:00' }),
      meta(dayClusterKey(2), { startTime: '09:30' }),
    ];
    expect(resolveDayStartTime(2, clusterMeta, geoClusters)).toBe('09:30');
  });

  it('falls back to the earliest legacy geo cluster start time', () => {
    const geoClusters: Cluster[] = [
      { key: 'cluster-1', name: 'Cụm 1', spotIds: ['a'], centroid: null },
      { key: 'cluster-2', name: 'Cụm 2', spotIds: ['b'], centroid: null },
    ];
    const clusterMeta = [
      meta('cluster-1', { dayNumber: 2, startTime: '10:00' }),
      meta('cluster-2', { dayNumber: 2, startTime: '08:15' }),
      meta('cluster-3', { dayNumber: 2, startTime: '06:00' }),
      meta(dayClusterKey(2), { startTime: 'invalid' }),
      meta('cluster-4', { dayNumber: 1, startTime: '05:00' }),
    ];
    expect(resolveDayStartTime(2, clusterMeta, geoClusters)).toBe('08:15');
  });

  it('returns null when no valid time exists or geo clusters are not provided', () => {
    const geoClusters: Cluster[] = [
      { key: 'cluster-1', name: 'Cụm 1', spotIds: ['a'], centroid: null },
    ];
    const clusterMeta = [meta('cluster-1', { dayNumber: 2, startTime: '10:00' })];
    expect(resolveDayStartTime(2, clusterMeta)).toBeNull();
    expect(resolveDayStartTime(2, clusterMeta, geoClusters)).toBe('10:00');
    expect(resolveDayStartTime(3, clusterMeta, geoClusters)).toBeNull();
  });
});

describe('listTripDaysFromSpots', () => {
  it('counts spots per day and handles extraDays and startDate', () => {
    const spots = [spot('a', { dayNumber: 1 }), spot('b', { dayNumber: 1 }), spot('c')];
    expect(listTripDaysFromSpots(spots, [], [], { extraDays: [3] })).toEqual({
      days: [1, 2, 3],
      hasUnscheduled: true,
      countsByDay: { 1: 2, 2: 0, 3: 0 },
      unscheduledCount: 1,
    });

    expect(listTripDaysFromSpots(spots, [], [], { startDate: '2026-12-20' })).toEqual({
      days: [1],
      hasUnscheduled: true,
      countsByDay: { 1: 2 },
      unscheduledCount: 1,
    });
  });

  it('keeps Day 1 empty with a valid startDate when no spot has a day', () => {
    expect(
      listTripDaysFromSpots([spot('a')], [], [], { startDate: '2026-12-20' }),
    ).toEqual({
      days: [1],
      hasUnscheduled: true,
      countsByDay: { 1: 0 },
      unscheduledCount: 1,
    });
    expect(listTripDaysFromSpots([], [], [], { startDate: '2026-12-20' })).toEqual({
      days: [],
      hasUnscheduled: false,
      countsByDay: {},
      unscheduledCount: 0,
    });
    expect(listTripDaysFromSpots([spot('a')], [], [])).toEqual({
      days: [],
      hasUnscheduled: true,
      countsByDay: {},
      unscheduledCount: 1,
    });
  });
});

describe('applyManualOverrides with reserved day keys', () => {
  it('ignores manualClusterId values that use reserved day-* keys', () => {
    const spots = [
      spot('a', { manualClusterId: 'day-1' }),
      spot('b', { manualClusterId: UNSCHEDULED_DAY_KEY }),
      spot('c', { manualClusterId: 'cluster-2' }),
    ];
    const clusters: Cluster[] = [
      { key: 'cluster-1', name: 'Cụm 1', spotIds: ['a', 'c'], centroid: null },
      { key: 'cluster-2', name: 'Cụm 2', spotIds: [], centroid: null },
    ];
    const result = applyManualOverrides(spots, clusters);
    expect(result.map((c) => c.key)).toEqual(['cluster-1', 'cluster-2']);
    expect(result.map((c) => c.key)).not.toContain('day-1');
    expect(result.map((c) => c.key)).not.toContain(UNSCHEDULED_DAY_KEY);
    expect(result.find((c) => c.key === 'cluster-1')?.spotIds).toEqual(['a']);
    expect(result.find((c) => c.key === 'cluster-2')?.spotIds).toEqual(['c']);
  });
});
