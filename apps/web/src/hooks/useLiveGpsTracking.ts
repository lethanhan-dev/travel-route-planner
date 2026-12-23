import { MessageCode } from '@travel-planner/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { watchCurrentLocation, type UserLocation } from '../lib/geolocation';
import { createGpsSmoother } from '../lib/gpsSmoothing';

export type GpsTrackingMode = 'idle' | 'locating' | 'following' | 'watching';

export interface LiveGpsTrackingOptions {
  initialLocation?: UserLocation | null;
  onLocationChange?: (location: UserLocation) => void;
  onError?: (code: MessageCode) => void;
}

export interface LiveGpsTracking {
  mode: GpsTrackingMode;
  location: UserLocation | null;
  signalLost: boolean;
  recenterSeq: number;
  setSeedLocation: (location: UserLocation | null) => void;
  startFollowing: () => void;
  releaseFollow: () => void;
  stopTracking: () => void;
  toggleGpsButton: () => void;
}

export function useLiveGpsTracking(options: LiveGpsTrackingOptions = {}): LiveGpsTracking {
  const [mode, setMode] = useState<GpsTrackingMode>('idle');
  const [location, setLocation] = useState<UserLocation | null>(
    () => options.initialLocation ?? null,
  );
  const [signalLost, setSignalLost] = useState(false);
  const [recenterSeq, setRecenterSeq] = useState(0);

  const locationRef = useRef<UserLocation | null>(options.initialLocation ?? null);
  const hasLiveFixRef = useRef(false);
  const watchCleanupRef = useRef<(() => void) | null>(null);
  const watchSeqRef = useRef(0);
  const notifiedTransientErrorRef = useRef(false);
  const smootherRef = useRef(createGpsSmoother());
  const onLocationChangeRef = useRef(options.onLocationChange);
  onLocationChangeRef.current = options.onLocationChange;
  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;

  const stopTracking = useCallback(() => {
    watchSeqRef.current += 1;
    const cleanup = watchCleanupRef.current;
    watchCleanupRef.current = null;
    cleanup?.();
    hasLiveFixRef.current = false;
    smootherRef.current.reset();
    setMode('idle');
    setSignalLost(false);
    notifiedTransientErrorRef.current = false;
  }, []);

  const startFollowing = useCallback(() => {
    if (watchCleanupRef.current !== null) {
      setMode('following');
      setRecenterSeq((value) => value + 1);
      return;
    }

    setSignalLost(false);
    setMode(locationRef.current ? 'following' : 'locating');
    setRecenterSeq((value) => value + 1);
    hasLiveFixRef.current = false;
    notifiedTransientErrorRef.current = false;
    smootherRef.current.reset();

    const seq = watchSeqRef.current + 1;
    watchSeqRef.current = seq;

    const cleanup = watchCurrentLocation(
      (rawLocation) => {
        if (watchSeqRef.current !== seq) {
          return;
        }
        const nextLocation = smootherRef.current.push(rawLocation);
        hasLiveFixRef.current = true;
        locationRef.current = nextLocation;
        setLocation(nextLocation);
        setSignalLost(false);
        notifiedTransientErrorRef.current = false;
        setMode((current) => (current === 'locating' ? 'following' : current));
        onLocationChangeRef.current?.(nextLocation);
      },
      (error) => {
        if (watchSeqRef.current !== seq) {
          return;
        }
        if (
          error.code === MessageCode.GEO_LOCATION_DENIED ||
          error.code === MessageCode.GEO_LOCATION_UNSUPPORTED
        ) {
          stopTracking();
          onErrorRef.current?.(error.code);
          return;
        }
        setSignalLost(true);
        if (locationRef.current === null && !notifiedTransientErrorRef.current) {
          notifiedTransientErrorRef.current = true;
          onErrorRef.current?.(error.code);
        }
      },
    );

    if (watchSeqRef.current === seq) {
      watchCleanupRef.current = cleanup;
    } else {
      cleanup();
    }
  }, [stopTracking]);

  const setSeedLocation = useCallback((nextLocation: UserLocation | null) => {
    const watchActive = watchCleanupRef.current !== null;
    if (locationRef.current === null || !watchActive || !hasLiveFixRef.current) {
      locationRef.current = nextLocation;
      setLocation(nextLocation);
    }
  }, []);

  const releaseFollow = useCallback(() => {
    setMode((current) => (current === 'following' ? 'watching' : current));
  }, []);

  const toggleGpsButton = useCallback(() => {
    if (mode === 'following' || mode === 'locating') {
      stopTracking();
      return;
    }
    startFollowing();
  }, [mode, startFollowing, stopTracking]);

  useEffect(() => {
    return () => {
      watchSeqRef.current += 1;
      const cleanup = watchCleanupRef.current;
      watchCleanupRef.current = null;
      cleanup?.();
    };
  }, []);

  return {
    mode,
    location,
    signalLost,
    recenterSeq,
    setSeedLocation,
    startFollowing,
    releaseFollow,
    stopTracking,
    toggleGpsButton,
  };
}
