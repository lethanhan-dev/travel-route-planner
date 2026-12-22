import type { GeoSearchResult, PlaceDetailsResult } from '@travel-planner/shared';
import type { ApiClient } from './api';

export const PLACES_DETAILS_CACHE_KEY = 'travel-route-planner.places.details.v1';
/** Client-side 7-day cache TTL for VietMap `ref_id` / provider place details. */
export const PLACES_DETAILS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

interface CachedPlaceDetailsEntry {
  details: PlaceDetailsResult;
  expiresAt: number;
}

const memoryCache = new Map<string, CachedPlaceDetailsEntry>();

function getStorage(): Storage | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (
      storage &&
      typeof storage.getItem === 'function' &&
      typeof storage.setItem === 'function'
    ) {
      return storage;
    }
  } catch {
    // Private mode / blocked localStorage.
  }
  return null;
}

function readPersistedCache(): Record<string, CachedPlaceDetailsEntry> {
  const storage = getStorage();
  if (!storage) {
    return {};
  }
  try {
    const raw = storage.getItem(PLACES_DETAILS_CACHE_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, CachedPlaceDetailsEntry>;
  } catch {
    return {};
  }
}

function writePersistedCache(entries: Record<string, CachedPlaceDetailsEntry>): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(PLACES_DETAILS_CACHE_KEY, JSON.stringify(entries));
  } catch {
    // Keep memory cache authoritative if storage quota is full.
  }
}

function isValidEntry(entry: unknown, now: number): entry is CachedPlaceDetailsEntry {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return false;
  }
  const record = entry as Record<string, unknown>;
  if (typeof record.expiresAt !== 'number' || record.expiresAt <= now) {
    return false;
  }
  const details = record.details;
  if (typeof details !== 'object' || details === null || Array.isArray(details)) {
    return false;
  }
  const d = details as Record<string, unknown>;
  return (
    typeof d.placeId === 'string' &&
    typeof d.lat === 'number' &&
    Number.isFinite(d.lat) &&
    typeof d.lng === 'number' &&
    Number.isFinite(d.lng) &&
    typeof d.formattedAddress === 'string'
  );
}

/** Generates a fresh CSPRNG session token for one autocomplete-to-details session. */
export function createPlacesSessionToken(): string {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID();
    } catch {
      // fall through
    }
  }
  return `ps-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function getCachedPlaceDetails(
  placeId: string,
  now: number = Date.now(),
): PlaceDetailsResult | null {
  const mem = memoryCache.get(placeId);
  if (mem) {
    if (mem.expiresAt > now) {
      return mem.details;
    }
    memoryCache.delete(placeId);
  }

  const persisted = readPersistedCache();
  const entry = persisted[placeId];
  if (isValidEntry(entry, now)) {
    memoryCache.set(placeId, entry);
    return entry.details;
  }
  if (entry !== undefined) {
    delete persisted[placeId];
    writePersistedCache(persisted);
  }
  return null;
}

export function setCachedPlaceDetails(
  details: PlaceDetailsResult,
  now: number = Date.now(),
): void {
  const entry: CachedPlaceDetailsEntry = {
    details,
    expiresAt: now + PLACES_DETAILS_CACHE_TTL_MS,
  };
  if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = memoryCache.keys().next();
    if (!oldest.done) {
      memoryCache.delete(oldest.value);
    }
  }
  memoryCache.set(details.placeId, entry);

  const persisted = readPersistedCache();
  const pruned: Record<string, CachedPlaceDetailsEntry> = {};
  const keys = Object.keys(persisted);
  for (const key of keys) {
    const existing = persisted[key];
    if (isValidEntry(existing, now)) {
      pruned[key] = existing;
    }
  }
  pruned[details.placeId] = entry;
  writePersistedCache(pruned);
}

export function resetPlacesCacheForTests(): void {
  memoryCache.clear();
}

/**
 * Resolves a search suggestion to concrete coordinates. Non-pending results (or
 * VietMap/provider place details already present in cache) return immediately
 * with 0 API calls.
 */
export async function resolveSearchResult<T extends GeoSearchResult>(
  client: Pick<ApiClient, 'getPlaceDetails'>,
  result: T,
  sessionToken?: string,
  signal?: AbortSignal,
): Promise<T> {
  if (!result.pendingDetails || !result.placeId) {
    return result;
  }

  const cached = getCachedPlaceDetails(result.placeId);
  if (cached) {
    return {
      ...result,
      lat: cached.lat,
      lng: cached.lng,
      displayName: cached.formattedAddress || result.displayName,
      pendingDetails: false,
    };
  }

  const details = await client.getPlaceDetails(
    { placeId: result.placeId, sessionToken },
    signal,
  );
  setCachedPlaceDetails(details);

  return {
    ...result,
    lat: details.lat,
    lng: details.lng,
    displayName: details.formattedAddress || result.displayName,
    pendingDetails: false,
  };
}
