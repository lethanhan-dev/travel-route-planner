import { describe, expect, it } from 'vitest';
import {
  angularDiffDeg,
  bearingDeg,
  centroidOf,
  haversineKm,
  isValidGeoPoint,
  normalizeDeg,
} from '../geo.js';

describe('geo', () => {
  it('computes the same-point distance as zero', () => {
    expect(haversineKm({ lat: 11.94, lng: 108.44 }, { lat: 11.94, lng: 108.44 })).toBe(0);
  });

  it('matches the known Da Lat -> Trai Mat distance (~5 km)', () => {
    const distance = haversineKm(
      { lat: 11.9404, lng: 108.4583 },
      { lat: 11.9833, lng: 108.5 },
    );
    expect(distance).toBeGreaterThan(4.5);
    expect(distance).toBeLessThan(7.0);
  });

  it('is symmetric', () => {
    const a = { lat: 11.94, lng: 108.44 };
    const b = { lat: 11.98, lng: 108.5 };
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 9);
  });

  it('normalizes degrees into [0, 360)', () => {
    expect(normalizeDeg(-10)).toBe(350);
    expect(normalizeDeg(370)).toBe(10);
    expect(normalizeDeg(0)).toBe(0);
  });

  it('computes bearing wrap-around safely', () => {
    const north = bearingDeg({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
    expect(north).toBeCloseTo(0, 3);
    expect(angularDiffDeg(359, 1)).toBe(2);
    expect(angularDiffDeg(1, 359)).toBe(2);
    expect(angularDiffDeg(0, 180)).toBe(180);
  });

  it('validates coordinate ranges', () => {
    expect(isValidGeoPoint({ lat: 11.94, lng: 108.44 })).toBe(true);
    expect(isValidGeoPoint({ lat: 91, lng: 108.44 })).toBe(false);
    expect(isValidGeoPoint({ lat: 11.94, lng: 181 })).toBe(false);
    expect(isValidGeoPoint({ lat: Number.NaN, lng: 0 })).toBe(false);
    expect(isValidGeoPoint(null)).toBe(false);
  });

  it('returns null centroid for empty input', () => {
    expect(centroidOf([])).toBeNull();
    expect(centroidOf([{ lat: 10, lng: 20 }, { lat: 12, lng: 24 }])).toEqual({
      lat: 11,
      lng: 22,
    });
  });
});
