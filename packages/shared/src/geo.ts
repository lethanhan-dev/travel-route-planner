import type { GeoPoint } from './types.js';

/** Mean Earth radius in kilometres (IUGG). */
export const EARTH_RADIUS_KM = 6371;

export const MIN_LAT = -90;
export const MAX_LAT = 90;
export const MIN_LNG = -180;
export const MAX_LNG = 180;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Normalizes any angle into `[0, 360)`. */
export function normalizeDeg(deg: number): number {
  const wrapped = deg % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/** Reduces a Euclidean difference between two angles to the range `(-180, 180]`. */
export function normalizeSignedDeg(deg: number): number {
  const wrapped = normalizeDeg(deg);
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

/** Great-circle distance between two points, in kilometres. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLat = lat2 - lat1;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Forward azimuth from `from` to `to`, normalised to `[0, 360)`. */
export function bearingDeg(from: GeoPoint, to: GeoPoint): number {
  const lat1 = from.lat * DEG_TO_RAD;
  const lat2 = to.lat * DEG_TO_RAD;
  const dLng = (to.lng - from.lng) * DEG_TO_RAD;

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);

  return normalizeDeg(Math.atan2(y, x) * RAD_TO_DEG);
}

/** Shortest circular difference between two bearings, in `[0, 180]`. */
export function angularDiffDeg(a: number, b: number): number {
  return Math.abs(normalizeSignedDeg(a - b));
}

/** Arithmetic mean of two bearings that is wrap-around safe. */
export function meanBearingDeg(a: number, b: number): number {
  return normalizeDeg(a + normalizeSignedDeg(b - a) / 2);
}

export function isValidGeoPoint(value: unknown): value is GeoPoint {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<GeoPoint>;
  return (
    typeof candidate.lat === 'number' &&
    typeof candidate.lng === 'number' &&
    Number.isFinite(candidate.lat) &&
    Number.isFinite(candidate.lng) &&
    candidate.lat >= MIN_LAT &&
    candidate.lat <= MAX_LAT &&
    candidate.lng >= MIN_LNG &&
    candidate.lng <= MAX_LNG
  );
}

/** Arithmetic mean position; `null` for an empty input. */
export function centroidOf(points: readonly GeoPoint[]): GeoPoint | null {
  if (points.length === 0) {
    return null;
  }
  let latSum = 0;
  let lngSum = 0;
  for (const point of points) {
    latSum += point.lat;
    lngSum += point.lng;
  }
  return {
    lat: roundTo(latSum / points.length, 6),
    lng: roundTo(lngSum / points.length, 6),
  };
}

export function roundTo(value: number, digits = 2): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

/** Converts kilometres to an approximate latitude delta (1° latitude ≈ 111.32 km). */
export function kmToLatDelta(km: number): number {
  return km / 111.32;
}

/** Converts kilometres to a longitude delta at the given latitude. */
export function kmToLngDelta(km: number, atLat: number): number {
  const scale = Math.cos((clampNumber(atLat, -89.9, 89.9) * Math.PI) / 180);
  return km / (111.32 * Math.max(scale, 0.01));
}
