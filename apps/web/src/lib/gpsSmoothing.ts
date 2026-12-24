import { haversineKm } from '@travel-planner/shared';
import type { UserLocation } from './geolocation';

export interface GpsSmoother {
  push: (sample: UserLocation) => UserLocation;
  reset: () => void;
}

const MAX_SPIKE_ACCURACY_M = 80;
const GOOD_FIX_ACCURACY_M = 25;
const SPIKE_TIMEOUT_MS = 10_000;
const MAX_PLAUSIBLE_SPEED_MPS = 55;
const HIGH_SPEED_REJECT_ACCURACY_M = 30;
const MIN_DEADBAND_M = 3.5;
const DEADBAND_ACCURACY_FACTOR = 0.35;
const DEADBAND_MAX_ACCURACY_M = 15;
const ACCURACY_STATIONARY_ALPHA = 0.2;
const ACCURACY_MOVING_ALPHA = 0.25;
const MOVING_DISTANCE_SCALE_M = 25;
const MOVING_MIN_ALPHA = 0.25;
const MOVING_MAX_ALPHA = 0.75;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Stateful GPS noise filter combining coarse-spike rejection, stationary
 * deadband suppression, and distance-adaptive exponential smoothing.
 */
export function createGpsSmoother(): GpsSmoother {
  let prev: UserLocation | null = null;
  let prevTimestamp: number | null = null;
  let steadyCount = 0;
  let prevDirLat: number | null = null;
  let prevDirLng: number | null = null;

  const resetDirection = (): void => {
    steadyCount = 0;
    prevDirLat = null;
    prevDirLng = null;
  };

  const reset = (): void => {
    prev = null;
    prevTimestamp = null;
    resetDirection();
  };

  const push = (sample: UserLocation): UserLocation => {
    const sampleTs = typeof sample.timestamp === 'number' && Number.isFinite(sample.timestamp)
      ? sample.timestamp
      : Date.now();

    if (prev === null) {
      const initial: UserLocation = { ...sample, timestamp: sampleTs };
      prev = initial;
      prevTimestamp = sampleTs;
      return initial;
    }

    const dtMs = prevTimestamp !== null ? Math.max(0, sampleTs - prevTimestamp) : 0;
    const prevAccuracy = prev.accuracy ?? Number.POSITIVE_INFINITY;
    const sampleAccuracy = sample.accuracy;

    // 1. Reject sudden coarse accuracy spikes shortly after a good fix.
    if (
      prevAccuracy <= GOOD_FIX_ACCURACY_M &&
      typeof sampleAccuracy === 'number' &&
      sampleAccuracy > MAX_SPIKE_ACCURACY_M &&
      dtMs < SPIKE_TIMEOUT_MS
    ) {
      return prev;
    }

    const distM = haversineKm(prev, sample) * 1000;

    // 2. Reject implausible high-speed teleports when accuracy is coarse.
    if (
      dtMs > 0 &&
      dtMs < SPIKE_TIMEOUT_MS &&
      typeof sampleAccuracy === 'number' &&
      sampleAccuracy > HIGH_SPEED_REJECT_ACCURACY_M
    ) {
      const speedMps = distM / (dtMs / 1000);
      if (speedMps > MAX_PLAUSIBLE_SPEED_MPS) {
        return prev;
      }
    }

    // 3. Stationary deadband: hold coordinates steady, gently smooth accuracy.
    const clampedAcc = Math.min(sampleAccuracy ?? 10, DEADBAND_MAX_ACCURACY_M);
    const deadbandM = Math.max(MIN_DEADBAND_M, clampedAcc * DEADBAND_ACCURACY_FACTOR);
    if (distM < deadbandM) {
      resetDirection();
      const blendedAccuracy =
        typeof prev.accuracy === 'number' && typeof sampleAccuracy === 'number'
          ? prev.accuracy + (sampleAccuracy - prev.accuracy) * ACCURACY_STATIONARY_ALPHA
          : (sampleAccuracy ?? prev.accuracy);
      const steady: UserLocation = {
        ...prev,
        accuracy: blendedAccuracy,
        heading: sample.heading !== undefined ? sample.heading : prev.heading,
        speed: sample.speed !== undefined ? sample.speed : prev.speed,
        timestamp: sampleTs,
      };
      prev = steady;
      prevTimestamp = sampleTs;
      return steady;
    }

    // 4. Moving: distance-adaptive EMA for responsive yet smooth motion.
    // Good fixes moving in a consistent direction earn a higher alpha so
    // sustained walking/riding tracks the real GPS position with minimal lag.
    if (typeof sampleAccuracy === 'number' && sampleAccuracy <= GOOD_FIX_ACCURACY_M) {
      const latRad = (prev.lat * Math.PI) / 180;
      const deltaLng = (sample.lng - prev.lng) * Math.cos(latRad);
      const deltaLat = sample.lat - prev.lat;
      const magnitude = Math.hypot(deltaLat, deltaLng);
      if (magnitude > 0) {
        const dirLat = deltaLat / magnitude;
        const dirLng = deltaLng / magnitude;
        if (prevDirLat !== null && prevDirLng !== null) {
          const dot = dirLat * prevDirLat + dirLng * prevDirLng;
          steadyCount = dot >= 0.5 ? steadyCount + 1 : 1;
        } else {
          steadyCount = 1;
        }
        prevDirLat = dirLat;
        prevDirLng = dirLng;
      } else {
        resetDirection();
      }
    } else {
      resetDirection();
    }
    const alpha =
      steadyCount >= 2
        ? clamp(0.55 + distM / 40, 0.65, 0.85)
        : clamp(distM / MOVING_DISTANCE_SCALE_M, MOVING_MIN_ALPHA, MOVING_MAX_ALPHA);
    const blendedAccuracy =
      typeof prev.accuracy === 'number' && typeof sampleAccuracy === 'number'
        ? prev.accuracy + (sampleAccuracy - prev.accuracy) * ACCURACY_MOVING_ALPHA
        : (sampleAccuracy ?? prev.accuracy);
    const next: UserLocation = {
      lat: prev.lat + (sample.lat - prev.lat) * alpha,
      lng: prev.lng + (sample.lng - prev.lng) * alpha,
      ...(blendedAccuracy !== undefined ? { accuracy: blendedAccuracy } : {}),
      ...(sample.heading !== undefined ? { heading: sample.heading } : {}),
      ...(sample.speed !== undefined ? { speed: sample.speed } : {}),
      timestamp: sampleTs,
    };
    prev = next;
    prevTimestamp = sampleTs;
    return next;
  };

  return { push, reset };
}
