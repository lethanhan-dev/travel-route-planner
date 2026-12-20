import type { Cluster, ClusterMetaEntry } from './types.js';

/** Maximum number of itinerary days supported for a trip. */
export const MAX_TRIP_DAYS = 30;

export type DayFilter = 'all' | 'unscheduled' | number;

export interface ResolvedDayDate {
  year: number;
  month: number;
  day: number;
  /** Day of week in UTC, `0` = Sunday .. `6` = Saturday. */
  dayOfWeek: number;
  /** Zero-padded `YYYY-MM-DD`. */
  isoDate: string;
}

export interface ClusterScheduleContext {
  startDate?: string | null;
  dayNumber?: number | null;
  startTime?: string | null;
}

export type ScheduleEvaluationMode =
  | 'scheduled_datetime'
  | 'scheduled_time'
  | 'scheduled_day'
  | 'live';

export interface ScheduledEvaluationTarget {
  mode: ScheduleEvaluationMode;
  date: Date;
  dayOfWeek?: number;
  ignoreWeekday: boolean;
  scheduledTime?: string;
}

export interface TripDaysSummary {
  days: number[];
  hasUnscheduled: boolean;
  countsByDay: Record<number, number>;
  unscheduledCount: number;
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const START_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

function parseStartTime(raw: string): { hour: number; minute: number } {
  return {
    hour: Number(raw.slice(0, 2)),
    minute: Number(raw.slice(3, 5)),
  };
}

/**
 * True when `raw` is a real calendar date in `YYYY-MM-DD` form
 * (rejects e.g. `2026-02-30`, `2026-02-29`, `2026-13-01`).
 */
export function isValidIsoDate(raw: string | null | undefined): raw is string {
  if (typeof raw !== 'string' || !ISO_DATE_REGEX.test(raw)) {
    return false;
  }
  const parts = raw.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** True when `raw` is a 24h clock time in `HH:mm` form (`00:00`..`23:59`). */
export function isValidStartTime(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && START_TIME_REGEX.test(raw);
}

/** True when `value` is an integer day number in `1..MAX_TRIP_DAYS`. */
export function isValidDayNumber(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_TRIP_DAYS
  );
}

export function isClusterMetaEmpty(
  entry: Pick<ClusterMetaEntry, 'customName' | 'customOrder' | 'dayNumber' | 'startTime'>,
): boolean {
  return (
    entry.customName.trim() === '' &&
    (entry.customOrder?.length ?? 0) === 0 &&
    (entry.dayNumber ?? null) === null &&
    (entry.startTime ?? null) === null
  );
}

/**
 * Resolves the calendar date of a 1-based day number relative to `startDate`,
 * using pure UTC math to stay timezone-independent.
 */
export function resolveDayDate(
  startDate: string | null | undefined,
  dayNumber: number,
): ResolvedDayDate | null {
  if (!isValidIsoDate(startDate) || !isValidDayNumber(dayNumber)) {
    return null;
  }
  const parts = startDate.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const date = new Date(Date.UTC(year, month - 1, day + (dayNumber - 1)));

  const resolvedYear = date.getUTCFullYear();
  const resolvedMonth = date.getUTCMonth() + 1;
  const resolvedDay = date.getUTCDate();
  const isoDate = `${pad(resolvedYear, 4)}-${pad(resolvedMonth, 2)}-${pad(resolvedDay, 2)}`;

  return {
    year: resolvedYear,
    month: resolvedMonth,
    day: resolvedDay,
    dayOfWeek: date.getUTCDay(),
    isoDate,
  };
}

/**
 * Picks the evaluation target (date/time + weekday handling) for a cluster's
 * scheduling metadata. Falls back gracefully to "live now" when unscheduled.
 */
export function resolveScheduledEvaluationDate(
  ctx: ClusterScheduleContext,
  fallbackNow: Date = new Date(),
): ScheduledEvaluationTarget {
  const dayDate = isValidDayNumber(ctx.dayNumber)
    ? resolveDayDate(ctx.startDate, ctx.dayNumber)
    : null;
  const startTime = ctx.startTime;

  if (isValidStartTime(startTime)) {
    const { hour, minute } = parseStartTime(startTime);
    if (dayDate) {
      return {
        mode: 'scheduled_datetime',
        date: new Date(dayDate.year, dayDate.month - 1, dayDate.day, hour, minute, 0, 0),
        dayOfWeek: dayDate.dayOfWeek,
        ignoreWeekday: false,
        scheduledTime: startTime,
      };
    }
    return {
      mode: 'scheduled_time',
      date: new Date(
        fallbackNow.getFullYear(),
        fallbackNow.getMonth(),
        fallbackNow.getDate(),
        hour,
        minute,
        0,
        0,
      ),
      ignoreWeekday: true,
      scheduledTime: startTime,
    };
  }

  if (dayDate) {
    return {
      mode: 'scheduled_day',
      date: fallbackNow,
      dayOfWeek: dayDate.dayOfWeek,
      ignoreWeekday: false,
    };
  }

  return { mode: 'live', date: fallbackNow, ignoreWeekday: false };
}

function indexClusterMeta(
  clusterMeta: readonly ClusterMetaEntry[],
): Map<string, ClusterMetaEntry> {
  const byKey = new Map<string, ClusterMetaEntry>();
  for (const entry of clusterMeta) {
    byKey.set(entry.clusterKey, entry);
  }
  return byKey;
}

export interface ListTripDaysOptions {
  /** Trip start date; keeps Day 1 visible for a trip that has spots but no day yet. */
  startDate?: string | null;
}

/**
 * Summarizes how clusters are distributed across itinerary days. Days are always
 * contiguous from 1 so the day filter never shows gaps; Day 1 also stays visible
 * for a trip that already has spots plus a valid `startDate` (e.g. a trip
 * departing today) even before anything is assigned to a day.
 */
export function listTripDays(
  clusters: readonly Cluster[],
  clusterMeta: readonly ClusterMetaEntry[],
  options: ListTripDaysOptions = {},
): TripDaysSummary {
  const metaByKey = indexClusterMeta(clusterMeta);
  const countsByDay: Record<number, number> = {};
  let unscheduledCount = 0;

  for (const cluster of clusters) {
    const day = metaByKey.get(cluster.key)?.dayNumber;
    if (isValidDayNumber(day)) {
      countsByDay[day] = (countsByDay[day] ?? 0) + 1;
    } else {
      unscheduledCount += 1;
    }
  }

  const maxDay = Object.keys(countsByDay).reduce(
    (max, key) => Math.max(max, Number(key)),
    0,
  );

  let days: number[];
  if (maxDay >= 1) {
    days = Array.from({ length: maxDay }, (_, index) => index + 1);
    for (const day of days) {
      countsByDay[day] = countsByDay[day] ?? 0;
    }
  } else if (clusters.length > 0 && isValidIsoDate(options.startDate)) {
    days = [1];
    countsByDay[1] = 0;
  } else {
    days = [];
  }

  return {
    days,
    hasUnscheduled: unscheduledCount > 0,
    countsByDay,
    unscheduledCount,
  };
}

/**
 * Filters clusters by itinerary day. For a numeric day, clusters with a valid
 * `startTime` come first in chronological order, followed by unscheduled-time
 * clusters in their original relative order.
 */
export function filterClustersByDay(
  clusters: readonly Cluster[],
  clusterMeta: readonly ClusterMetaEntry[],
  dayFilter: DayFilter,
): Cluster[] {
  if (dayFilter === 'all') {
    return [...clusters];
  }

  const metaByKey = indexClusterMeta(clusterMeta);

  if (dayFilter === 'unscheduled') {
    return clusters.filter((cluster) => !isValidDayNumber(metaByKey.get(cluster.key)?.dayNumber));
  }

  const matches = clusters
    .map((cluster, index) => ({
      cluster,
      index,
      startTime: metaByKey.get(cluster.key)?.startTime,
    }))
    .filter((item) => {
      const day = metaByKey.get(item.cluster.key)?.dayNumber;
      return day === dayFilter;
    });

  return matches
    .sort((a, b) => {
      const aTime = isValidStartTime(a.startTime) ? a.startTime : null;
      const bTime = isValidStartTime(b.startTime) ? b.startTime : null;
      if (aTime !== null && bTime !== null) {
        if (aTime !== bTime) {
          return aTime < bTime ? -1 : 1;
        }
        return a.index - b.index;
      }
      if (aTime !== null) {
        return -1;
      }
      if (bTime !== null) {
        return 1;
      }
      return a.index - b.index;
    })
    .map((item) => item.cluster);
}
