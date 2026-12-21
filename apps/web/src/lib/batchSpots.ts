import { MessageCode, haversineKm, parseMapLink } from '@travel-planner/shared';
import type { GeoPoint } from '@travel-planner/shared';

/** One successfully resolved line from the bulk paste box. */
export interface BatchSpotResult {
  /** 1-based line number in the pasted text. */
  line: number;
  name: string;
  lat: number;
  lng: number;
  isCustomName: boolean;
}

/** One line that could not be turned into a spot. */
export interface BatchSpotFailure {
  /** 1-based line number in the pasted text. */
  line: number;
  text: string;
  reason: MessageCode;
}

export interface BatchSpotsResult {
  resolved: BatchSpotResult[];
  unresolved: BatchSpotFailure[];
}

export interface MergeStagedSpotsResult<T> {
  spots: T[];
  addedCount: number;
  mergedCount: number;
}

/** Lower-cases, trims and collapses inner whitespace so names compare robustly. */
export function normalizeSpotName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Returns the first existing spot that duplicates `candidate`, or `null` when
 * distinct. Two spots duplicate when their normalized names match (with a
 * non-empty candidate name) or when they sit within `thresholdKm` of each other.
 */
export function findDuplicateSpot<T extends { name: string; lat: number; lng: number }>(
  existing: readonly T[],
  candidate: { name: string; lat: number; lng: number },
  thresholdKm = 0.03,
): T | null {
  const candidateName = normalizeSpotName(candidate.name);
  for (const spot of existing) {
    if (candidateName.length > 0 && candidateName === normalizeSpotName(spot.name)) {
      return spot;
    }
    if (
      haversineKm({ lat: spot.lat, lng: spot.lng }, { lat: candidate.lat, lng: candidate.lng }) <=
      thresholdKm
    ) {
      return spot;
    }
  }
  return null;
}

/** True when two spots share a normalized name or sit within `thresholdKm`. */
function isDuplicate<T extends { name: string; lat: number; lng: number }>(
  a: T,
  b: T,
  thresholdKm: number,
): boolean {
  if (normalizeSpotName(a.name) === normalizeSpotName(b.name)) {
    return true;
  }
  return haversineKm({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }) <= thresholdKm;
}

/**
 * Merges an incoming spot batch into the existing staged list, dropping
 * duplicates (by normalized name or by `<= thresholdKm` haversine distance)
 * against both `existing` and earlier `incoming` entries. The first occurrence
 * always wins — its `id`, `category` and any other fields are preserved. The
 * result is capped at `maxSpots`.
 */
export function mergeStagedSpots<T extends { name: string; lat: number; lng: number }>(
  existing: readonly T[],
  incoming: readonly T[],
  maxSpots = 100,
  thresholdKm = 0.03,
): MergeStagedSpotsResult<T> {
  const spots: T[] = existing.slice(0, maxSpots);
  let addedCount = 0;
  let mergedCount = 0;

  for (const candidate of incoming) {
    if (spots.length >= maxSpots) {
      break;
    }
    if (spots.some((spot) => isDuplicate(spot, candidate, thresholdKm))) {
      mergedCount += 1;
      continue;
    }
    spots.push(candidate);
    addedCount += 1;
  }

  return { spots, addedCount, mergedCount };
}

/** Resolves a Google Maps shortlink to coordinates (injected for testability). */
export type ShortlinkResolver = (
  url: string,
) => Promise<(GeoPoint & { name?: string | null }) | null>;

/** Resolves a plain place name or address to a named coordinate (injected for testability). */
export type PlaceSearcher = (
  query: string,
) => Promise<{ name: string; lat: number; lng: number } | null>;

export interface BatchSpotsOptions {
  resolveShortlink?: ShortlinkResolver;
  searchPlace?: PlaceSearcher;
  /** Maximum number of concurrent network lookups. */
  concurrency?: number;
  /** Fallback name for lines that only contain coordinates. */
  fallbackName?: (index: number) => string;
  parseLink?: typeof parseMapLink;
}

const DEFAULT_CONCURRENCY = 3;

interface ParsedLine {
  line: number;
  text: string;
  name: string;
  point: GeoPoint | null;
  shortlink: string | null;
  searchQuery: string | null;
  reason: MessageCode | null;
  isCustomName: boolean;
}

/**
 * Parses the bulk-paste textarea used by the create-trip modal.
 *
 * Each non-empty line is `name, lat, lng`, `lat, lng`, or a Google Maps link.
 * Shortlinks are resolved with bounded concurrency and the output keeps the
 * original line order.
 */
export async function parseBatchSpots(
  input: string,
  options: BatchSpotsOptions = {},
): Promise<BatchSpotsResult> {
  const parseLink = options.parseLink ?? parseMapLink;
  const fallbackName = options.fallbackName ?? ((index) => `Spot ${index}`);

  const lines = input
    .split(/\r?\n/)
    .map((text, index) => ({ text: text.trim(), line: index + 1 }))
    .filter((entry) => entry.text.length > 0);

  const parsed = lines.map(({ text, line }, index) =>
    parseLine(text, line, fallbackName(index + 1), parseLink, Boolean(options.searchPlace)),
  );

  const pending = parsed.filter(
    (entry) => entry.point === null && (entry.shortlink !== null || entry.searchQuery !== null),
  );

  const resolvedLookups = new Map<number, { name?: string; point: GeoPoint; isCustomName: boolean }>();
  if (pending.length > 0 && (options.resolveShortlink || options.searchPlace)) {
    const resolveShortlink = options.resolveShortlink;
    const searchPlace = options.searchPlace;
    await runWithConcurrency(
      pending,
      Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY),
      async (entry) => {
        try {
          if (entry.shortlink && resolveShortlink) {
            const resolved = await resolveShortlink(entry.shortlink);
            if (resolved) {
              resolvedLookups.set(entry.line, {
                ...(resolved.name ? { name: resolved.name } : {}),
                point: { lat: resolved.lat, lng: resolved.lng },
                isCustomName: !resolved.name,
              });
            }
          } else if (entry.searchQuery && searchPlace) {
            const match = await searchPlace(entry.searchQuery);
            if (match) {
              resolvedLookups.set(entry.line, {
                name: match.name.trim() || entry.searchQuery,
                point: { lat: match.lat, lng: match.lng },
                isCustomName: false,
              });
            }
          }
        } catch {
          /* handled below as an unresolved line */
        }
      },
    );
  }

  const result: BatchSpotsResult = { resolved: [], unresolved: [] };
  for (const entry of parsed) {
    const lookedUp = resolvedLookups.get(entry.line);
    const point = entry.point ?? lookedUp?.point ?? null;
    if (point) {
      result.resolved.push({
        line: entry.line,
        name: lookedUp?.name ?? entry.name,
        lat: point.lat,
        lng: point.lng,
        isCustomName: lookedUp?.isCustomName ?? entry.isCustomName,
      });
      continue;
    }
    result.unresolved.push({
      line: entry.line,
      text: entry.text,
      reason: entry.reason ?? MessageCode.GEO_COORDS_NOT_FOUND,
    });
  }
  return result;
}

function parseLine(
  text: string,
  line: number,
  fallbackName: string,
  parseLink: typeof parseMapLink,
  allowPlaceSearch: boolean,
): ParsedLine {
  const base: ParsedLine = {
    line,
    text,
    name: fallbackName,
    point: null,
    shortlink: null,
    searchQuery: null,
    reason: null,
    isCustomName: true,
  };

  // `name, lat, lng` — the name may itself contain commas.
  const match = /^(.*?)[,:;\t]\s*(-?\d+(?:\.\d+)?)\s*[,:;\t]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (match) {
    const name = (match[1] ?? '').trim();
    const lat = Number(match[2]);
    const lng = Number(match[3]);
    if (isFinitePoint(lat, lng)) {
      return {
        ...base,
        name: name.length > 0 ? name : fallbackName,
        point: { lat, lng },
        isCustomName: true,
      };
    }
  }

  const parsed = parseLink(text);
  if (parsed.kind === 'coordinates') {
    return {
      ...base,
      name: parsed.name ?? fallbackName,
      point: { lat: parsed.lat, lng: parsed.lng },
      isCustomName: !parsed.name,
    };
  }
  if (parsed.kind === 'shortlink') {
    return { ...base, shortlink: parsed.url, isCustomName: true };
  }
  if (allowPlaceSearch && !/^https?:\/\//i.test(text)) {
    return { ...base, name: text, searchQuery: text, isCustomName: false };
  }
  return { ...base, reason: parsed.reason, isCustomName: true };
}

function isFinitePoint(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item !== undefined) {
        await worker(item);
      }
    }
  });
  await Promise.all(runners);
}
