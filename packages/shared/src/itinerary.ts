import { centroidOf } from './geo.js';
import {
  DAY_CLUSTER_KEY_PREFIX,
  UNSCHEDULED_DAY_KEY,
} from './types.js';
import type { Cluster, ClusterMetaEntry, GeoPoint, Spot } from './types.js';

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
const DAY_CLUSTER_KEY_REGEX = /^day-([1-9]|[12]\d|30)$/;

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

/** Builds the reserved cluster key for an itinerary day (`"day-<n>"`). */
export function dayClusterKey(dayNumber: number): string {
  return `${DAY_CLUSTER_KEY_PREFIX}${dayNumber}`;
}

/** True when `key` is a reserved day cluster key (`day-1`..`day-30` or `day-unscheduled`). */
export function isDayClusterKey(key: string | null | undefined): boolean {
  if (typeof key !== 'string') {
    return false;
  }
  return key === UNSCHEDULED_DAY_KEY || DAY_CLUSTER_KEY_REGEX.test(key);
}

/** Parses a reserved day cluster key into its day number or `'unscheduled'`; `null` otherwise. */
export function parseDayClusterKey(
  key: string | null | undefined,
): number | 'unscheduled' | null {
  if (typeof key !== 'string') {
    return null;
  }
  if (key === UNSCHEDULED_DAY_KEY) {
    return 'unscheduled';
  }
  const match = DAY_CLUSTER_KEY_REGEX.exec(key);
  if (!match) {
    return null;
  }
  return Number(match[1]);
}

/** True when at least one spot carries an explicit valid `dayNumber`. */
export function hasExplicitSpotDays(spots: readonly Spot[]): boolean {
  return spots.some((spot) => isValidDayNumber(spot.dayNumber));
}

/**
 * Resolves the effective itinerary day of every spot.
 * Explicit `spot.dayNumber` values take precedence; otherwise falls back to the
 * legacy mapping where a spot's geo cluster key carries the day in `ClusterMeta`.
 */
export function resolveEffectiveSpotDays(
  spots: readonly Spot[],
  geoClusters: readonly Cluster[],
  clusterMeta: readonly ClusterMetaEntry[],
): Map<string, number | null> {
  const effective = new Map<string, number | null>();
  if (hasExplicitSpotDays(spots)) {
    for (const spot of spots) {
      effective.set(spot.id, isValidDayNumber(spot.dayNumber) ? spot.dayNumber : null);
    }
    return effective;
  }

  const clusterKeyBySpotId = new Map<string, string>();
  for (const cluster of geoClusters) {
    for (const spotId of cluster.spotIds) {
      if (!clusterKeyBySpotId.has(spotId)) {
        clusterKeyBySpotId.set(spotId, cluster.key);
      }
    }
  }
  const dayByClusterKey = new Map<string, number | null>();
  for (const entry of clusterMeta) {
    dayByClusterKey.set(
      entry.clusterKey,
      isValidDayNumber(entry.dayNumber) ? entry.dayNumber : null,
    );
  }

  for (const spot of spots) {
    const clusterKey = clusterKeyBySpotId.get(spot.id);
    const legacyDay = clusterKey !== undefined ? dayByClusterKey.get(clusterKey) : undefined;
    effective.set(spot.id, isValidDayNumber(legacyDay) ? legacyDay : null);
  }
  return effective;
}

/**
 * Resolves the start time for an itinerary day.
 * Direct `day-<n>` metadata wins; otherwise falls back to the earliest valid
 * start time among legacy geo-cluster metadata entries assigned to that day.
 */
export function resolveDayStartTime(
  dayNumber: number,
  clusterMeta: readonly ClusterMetaEntry[],
  geoClusters?: readonly Cluster[],
): string | null {
  const metaByKey = indexClusterMeta(clusterMeta);
  const directTime = metaByKey.get(dayClusterKey(dayNumber))?.startTime;
  if (isValidStartTime(directTime)) {
    return directTime;
  }

  if (!geoClusters) {
    return null;
  }

  const geoKeys = new Set(geoClusters.map((cluster) => cluster.key));
  let earliest: string | null = null;
  for (const entry of clusterMeta) {
    if (isDayClusterKey(entry.clusterKey)) {
      continue;
    }
    if (geoClusters.length > 0 && !geoKeys.has(entry.clusterKey)) {
      continue;
    }
    const entryTime = entry.startTime;
    if (entry.dayNumber !== dayNumber || !isValidStartTime(entryTime)) {
      continue;
    }
    if (earliest === null || entryTime < earliest) {
      earliest = entryTime;
    }
  }
  return earliest;
}

export interface BuildDayClustersOptions {
  /** Trip start date; keeps Day 1 visible for a trip with spots but no assigned day. */
  startDate?: string | null;
  /** Extra day numbers to include even when they have no spots. */
  extraDays?: readonly number[];
  /** Whether to append the unscheduled bucket when it has spots (default `true`). */
  includeUnscheduled?: boolean;
}

/**
 * Builds synthetic itinerary-day clusters (`day-<n>`) plus an optional
 * `day-unscheduled` bucket from the effective spot-day assignment.
 */
export function buildDayClusters(
  spots: readonly Spot[],
  geoClusters: readonly Cluster[],
  clusterMeta: readonly ClusterMetaEntry[],
  options: BuildDayClustersOptions = {},
): Cluster[] {
  const effectiveDays = resolveEffectiveSpotDays(spots, geoClusters, clusterMeta);
  const spotById = new Map(spots.map((spot) => [spot.id, spot]));
  const spotIdsByDay = new Map<number, string[]>();
  const unscheduledIds: string[] = [];

  for (const spot of spots) {
    const day = effectiveDays.get(spot.id) ?? null;
    if (isValidDayNumber(day)) {
      spotIdsByDay.set(day, [...(spotIdsByDay.get(day) ?? []), spot.id]);
    } else {
      unscheduledIds.push(spot.id);
    }
  }

  let maxDay = 0;
  for (const day of spotIdsByDay.keys()) {
    maxDay = Math.max(maxDay, day);
  }
  for (const extraDay of options.extraDays ?? []) {
    if (isValidDayNumber(extraDay)) {
      maxDay = Math.max(maxDay, extraDay);
    }
  }

  let days: number[];
  if (maxDay >= 1) {
    days = Array.from({ length: maxDay }, (_, index) => index + 1);
  } else if (spots.length > 0 && isValidIsoDate(options.startDate)) {
    days = [1];
  } else {
    days = [];
  }

  const toPoints = (spotIds: readonly string[]): GeoPoint[] =>
    spotIds
      .map((id) => spotById.get(id))
      .filter((spot): spot is Spot => spot !== undefined)
      .map((spot) => ({ lat: spot.lat, lng: spot.lng }));

  const clusters: Cluster[] = days.map((day) => {
    const spotIds = spotIdsByDay.get(day) ?? [];
    return {
      key: dayClusterKey(day),
      name: `Ngày ${day}`,
      spotIds: [...spotIds],
      centroid: centroidOf(toPoints(spotIds)),
    };
  });

  if (options.includeUnscheduled !== false && unscheduledIds.length > 0) {
    clusters.push({
      key: UNSCHEDULED_DAY_KEY,
      name: 'Chưa xếp ngày',
      spotIds: [...unscheduledIds],
      centroid: centroidOf(toPoints(unscheduledIds)),
    });
  }

  return clusters;
}

/** Filters spots by an itinerary day filter using their effective day map. */
export function filterSpotsByDay(
  spots: readonly Spot[],
  effectiveSpotDays: ReadonlyMap<string, number | null>,
  dayFilter: DayFilter,
): Spot[] {
  if (dayFilter === 'all') {
    return [...spots];
  }
  if (dayFilter === 'unscheduled') {
    return spots.filter((spot) => (effectiveSpotDays.get(spot.id) ?? null) === null);
  }
  return spots.filter((spot) => effectiveSpotDays.get(spot.id) === dayFilter);
}

/** Filters synthetic day clusters by an itinerary day filter. */
export function filterDayClustersByDay(
  dayClusters: readonly Cluster[],
  dayFilter: DayFilter,
): Cluster[] {
  if (dayFilter === 'all') {
    return [...dayClusters];
  }
  if (dayFilter === 'unscheduled') {
    return dayClusters.filter((cluster) => cluster.key === UNSCHEDULED_DAY_KEY);
  }
  const key = dayClusterKey(dayFilter);
  return dayClusters.filter((cluster) => cluster.key === key);
}

/**
 * Summarizes how spots are distributed across itinerary days.
 * Counts are spot counts (not cluster counts); days stay contiguous from 1.
 */
export function listTripDaysFromSpots(
  spots: readonly Spot[],
  geoClusters: readonly Cluster[],
  clusterMeta: readonly ClusterMetaEntry[],
  options: { startDate?: string | null; extraDays?: readonly number[] } = {},
): TripDaysSummary {
  const effectiveDays = resolveEffectiveSpotDays(spots, geoClusters, clusterMeta);
  const countsByDay: Record<number, number> = {};
  let unscheduledCount = 0;

  for (const spot of spots) {
    const day = effectiveDays.get(spot.id) ?? null;
    if (isValidDayNumber(day)) {
      countsByDay[day] = (countsByDay[day] ?? 0) + 1;
    } else {
      unscheduledCount += 1;
    }
  }

  let maxDay = 0;
  for (const key of Object.keys(countsByDay)) {
    maxDay = Math.max(maxDay, Number(key));
  }
  for (const extraDay of options.extraDays ?? []) {
    if (isValidDayNumber(extraDay)) {
      maxDay = Math.max(maxDay, extraDay);
    }
  }

  let days: number[];
  if (maxDay >= 1) {
    days = Array.from({ length: maxDay }, (_, index) => index + 1);
    for (const day of days) {
      countsByDay[day] = countsByDay[day] ?? 0;
    }
  } else if (spots.length > 0 && isValidIsoDate(options.startDate)) {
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
