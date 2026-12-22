import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeoSearchResult, PlaceDetailsResult } from '@travel-planner/shared';
import {
  PLACES_DETAILS_CACHE_TTL_MS,
  createPlacesSessionToken,
  getCachedPlaceDetails,
  resetPlacesCacheForTests,
  resolveSearchResult,
  setCachedPlaceDetails,
} from './placesSession';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  resetPlacesCacheForTests();
});

afterEach(() => {
  resetPlacesCacheForTests();
  vi.unstubAllGlobals();
});

describe('placesSession', () => {
  it('generates distinct non-empty session tokens', () => {
    const a = createPlacesSessionToken();
    const b = createPlacesSessionToken();
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(b.length).toBeGreaterThanOrEqual(8);
    expect(a).not.toBe(b);
  });

  it('caches Place Details by placeId and expires after TTL', () => {
    const details: PlaceDetailsResult = {
      placeId: 'auto:abc123456789',
      lat: 11.94,
      lng: 108.44,
      formattedAddress: 'Đà Lạt, Lâm Đồng',
    };
    const now = 1_700_000_000_000;
    setCachedPlaceDetails(details, now);

    expect(getCachedPlaceDetails('auto:abc123456789', now + 1000)).toEqual(details);
    expect(
      getCachedPlaceDetails('auto:abc123456789', now + PLACES_DETAILS_CACHE_TTL_MS + 1),
    ).toBeNull();
  });

  it('skips getPlaceDetails for non-pending OSM results', async () => {
    const getPlaceDetails = vi.fn();
    const osmResult: GeoSearchResult = {
      name: 'Hồ Xuân Hương',
      displayName: 'Đà Lạt, Lâm Đồng',
      lat: 11.94,
      lng: 108.44,
      source: 'photon',
    };

    const resolved = await resolveSearchResult({ getPlaceDetails }, osmResult, 'tok-1');
    expect(resolved).toEqual(osmResult);
    expect(getPlaceDetails).not.toHaveBeenCalled();
  });

  it('fetches getPlaceDetails once for pending VietMap results and reuses cache afterward', async () => {
    const getPlaceDetails = vi.fn(async () => ({
      placeId: 'auto:abc123456789',
      lat: 11.94321,
      lng: 108.43681,
      formattedAddress: '1 Nguyễn Thị Minh Khai, Đà Lạt',
    }));

    const prediction: GeoSearchResult = {
      name: 'Chợ Đà Lạt',
      displayName: 'Đà Lạt, Lâm Đồng',
      lat: 0,
      lng: 0,
      placeId: 'auto:abc123456789',
      pendingDetails: true,
      source: 'vietmap',
    };

    const first = await resolveSearchResult({ getPlaceDetails }, prediction, 'tok-123');
    expect(first).toEqual({
      ...prediction,
      lat: 11.94321,
      lng: 108.43681,
      displayName: '1 Nguyễn Thị Minh Khai, Đà Lạt',
      pendingDetails: false,
    });
    expect(getPlaceDetails).toHaveBeenCalledTimes(1);
    expect(getPlaceDetails).toHaveBeenCalledWith(
      { placeId: 'auto:abc123456789', sessionToken: 'tok-123' },
      undefined,
    );

    const second = await resolveSearchResult({ getPlaceDetails }, prediction, 'tok-456');
    expect(second).toEqual(first);
    expect(getPlaceDetails).toHaveBeenCalledTimes(1);
  });
});
