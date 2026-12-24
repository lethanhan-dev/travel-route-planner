import { describe, expect, it } from 'vitest';
import { createGpsSmoother } from './gpsSmoothing';
import type { UserLocation } from './geolocation';

const BASE_LAT = 11.9404;
const BASE_LNG = 108.4419;
/** ~1 meter north in latitude degrees. */
const ONE_M_LAT = 1 / 111_320;

describe('createGpsSmoother', () => {
  it('accepts the first fix immediately', () => {
    const smoother = createGpsSmoother();
    const fix: UserLocation = { lat: BASE_LAT, lng: BASE_LNG, accuracy: 12, timestamp: 1000 };
    const result = smoother.push(fix);
    expect(result.lat).toBe(BASE_LAT);
    expect(result.lng).toBe(BASE_LNG);
    expect(result.accuracy).toBe(12);
  });

  it('rejects a sudden coarse accuracy spike right after a good fix', () => {
    const smoother = createGpsSmoother();
    const good = smoother.push({ lat: BASE_LAT, lng: BASE_LNG, accuracy: 10, timestamp: 1000 });
    const spike = smoother.push({
      lat: BASE_LAT + ONE_M_LAT * 90,
      lng: BASE_LNG,
      accuracy: 120,
      timestamp: 3000,
    });
    expect(spike.lat).toBe(good.lat);
    expect(spike.lng).toBe(good.lng);
  });

  it('accepts a coarse fix after the 10s stale timeout expires', () => {
    const smoother = createGpsSmoother();
    smoother.push({ lat: BASE_LAT, lng: BASE_LNG, accuracy: 10, timestamp: 1000 });
    const recovered = smoother.push({
      lat: BASE_LAT + ONE_M_LAT * 40,
      lng: BASE_LNG,
      accuracy: 95,
      timestamp: 15_000,
    });
    expect(recovered.lat).toBeGreaterThan(BASE_LAT);
  });

  it('rejects implausible high-speed teleports when accuracy > 30m', () => {
    const smoother = createGpsSmoother();
    const good = smoother.push({ lat: BASE_LAT, lng: BASE_LNG, accuracy: 20, timestamp: 1000 });
    const teleport = smoother.push({
      lat: BASE_LAT + ONE_M_LAT * 300,
      lng: BASE_LNG,
      accuracy: 45,
      timestamp: 2000,
    });
    expect(teleport.lat).toBe(good.lat);
    expect(teleport.lng).toBe(good.lng);
  });

  it('suppresses tiny stationary jitter within the deadband while blending accuracy', () => {
    const smoother = createGpsSmoother();
    smoother.push({ lat: BASE_LAT, lng: BASE_LNG, accuracy: 10, timestamp: 1000 });
    const jitter = smoother.push({
      lat: BASE_LAT + ONE_M_LAT * 2,
      lng: BASE_LNG,
      accuracy: 15,
      timestamp: 2500,
    });
    expect(jitter.lat).toBe(BASE_LAT);
    expect(jitter.lng).toBe(BASE_LNG);
    expect(jitter.accuracy).toBeCloseTo(11, 5);
  });

  it('smoothly converges toward real movement using adaptive EMA', () => {
    const smoother = createGpsSmoother();
    smoother.push({ lat: BASE_LAT, lng: BASE_LNG, accuracy: 10, timestamp: 1000 });
    const targetLat = BASE_LAT + ONE_M_LAT * 15;
    const step1 = smoother.push({ lat: targetLat, lng: BASE_LNG, accuracy: 10, timestamp: 2500 });
    expect(step1.lat).toBeGreaterThan(BASE_LAT);
    expect(step1.lat).toBeLessThan(targetLat);

    const step2 = smoother.push({ lat: targetLat, lng: BASE_LNG, accuracy: 10, timestamp: 4000 });
    expect(step2.lat).toBeGreaterThan(step1.lat);
    expect(step2.lat).toBeLessThan(targetLat);
  });

  it('converges faster on sustained same-direction good fixes than on the first moving step', () => {
    const smoother = createGpsSmoother();
    smoother.push({ lat: BASE_LAT, lng: BASE_LNG, accuracy: 10, timestamp: 1000 });

    const firstTargetLat = BASE_LAT + ONE_M_LAT * 10;
    const step1 = smoother.push({
      lat: firstTargetLat,
      lng: BASE_LNG,
      accuracy: 10,
      timestamp: 2000,
    });
    const firstProgress = (step1.lat - BASE_LAT) / (firstTargetLat - BASE_LAT);
    const firstLag = Math.abs(firstTargetLat - step1.lat);

    const secondTargetLat = BASE_LAT + ONE_M_LAT * 20;
    const step2 = smoother.push({
      lat: secondTargetLat,
      lng: BASE_LNG,
      accuracy: 15,
      timestamp: 3000,
    });
    const secondProgress = (step2.lat - step1.lat) / (secondTargetLat - step1.lat);
    const secondLag = Math.abs(secondTargetLat - step2.lat);

    expect(firstProgress).toBeCloseTo(0.4, 2);
    expect(secondProgress).toBeGreaterThanOrEqual(0.65);
    expect(secondProgress).toBeGreaterThan(firstProgress + 0.2);
    expect(secondLag).toBeLessThan(firstLag);
    expect(step2.lat).toBeLessThan(secondTargetLat);
  });

  it('clears state on reset()', () => {
    const smoother = createGpsSmoother();
    smoother.push({ lat: BASE_LAT, lng: BASE_LNG, accuracy: 8, timestamp: 1000 });
    smoother.reset();
    const newLat = 10.7769;
    const fresh = smoother.push({ lat: newLat, lng: 106.7009, accuracy: 15, timestamp: 2000 });
    expect(fresh.lat).toBe(newLat);
  });
});
