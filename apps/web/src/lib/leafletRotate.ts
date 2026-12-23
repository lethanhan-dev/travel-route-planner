import L from 'leaflet';
import 'leaflet-rotate';

/**
 * Typed bindings and runtime-safe helpers for `leaflet-rotate` (v0.6+).
 * Imported synchronously by lazy-loaded map chunks so `L.Map` already has
 * rotation handlers attached when `<MapContainer>` mounts.
 */
declare module 'leaflet' {
  interface MapOptions {
    rotate?: boolean;
    touchRotate?: boolean;
    touchPitch?: boolean;
    shiftKeyRotate?: boolean;
    pitchDrag?: boolean;
    rotateControl?: boolean;
    bearing?: number;
  }

  interface BearingAnimationOptions {
    animate?: boolean;
    duration?: number;
    easeLinearity?: number;
  }

  interface Map {
    getBearing?: () => number;
    setBearing?: (theta: number, options?: BearingAnimationOptions) => void;
  }
}

/** Normalizes any bearing angle in degrees to `[0, 360)`. */
export function normalizeBearingDeg(bearing: number): number {
  if (!Number.isFinite(bearing)) {
    return 0;
  }
  return ((bearing % 360) + 360) % 360;
}

/** Returns the shortest signed angle in `(-180, 180]` from North (`0°`). */
export function signedBearingOffsetDeg(bearing: number): number {
  const normalized = normalizeBearingDeg(bearing);
  return normalized > 180 ? normalized - 360 : normalized;
}

/** Safely reads the current map bearing in degrees (`0` when plugin inactive). */
export function getMapBearing(map: L.Map | null | undefined): number {
  if (!map || typeof map.getBearing !== 'function') {
    return 0;
  }
  return normalizeBearingDeg(map.getBearing());
}

/** Safely sets the map bearing in degrees (animated when requested). */
export function setMapBearing(
  map: L.Map | null | undefined,
  bearingDeg: number,
  animate = true,
): void {
  if (!map || typeof map.setBearing !== 'function') {
    return;
  }
  map.setBearing(normalizeBearingDeg(bearingDeg), {
    animate,
    duration: animate ? 0.25 : 0,
  });
}

/** Smoothly rotates the map back to North (`0°`). */
export function resetMapNorth(map: L.Map | null | undefined): void {
  setMapBearing(map, 0, true);
}

export { L };
