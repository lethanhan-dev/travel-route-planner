import { MessageCode, type GeoPoint } from '@travel-planner/shared';

/** A resolved current position, optionally carrying the browser accuracy estimate. */
export interface UserLocation extends GeoPoint {
  accuracy?: number;
}

/** Raised when the browser cannot provide a usable current position. */
export class GeolocationError extends Error {
  readonly code: MessageCode;

  constructor(code: MessageCode) {
    super(code);
    this.name = 'GeolocationError';
    this.code = code;
  }
}

/** Narrowed view of the browser Geolocation API so tests can inject a fake. */
export interface GeolocationLike {
  getCurrentPosition: (
    success: (position: GeolocationPosition) => void,
    error?: (error: GeolocationPositionError) => void,
    options?: PositionOptions,
  ) => void;
  watchPosition?: (
    success: (position: GeolocationPosition) => void,
    error?: (error: GeolocationPositionError) => void,
    options?: PositionOptions,
  ) => number;
  clearWatch?: (watchId: number) => void;
}

/** Requests the current position once, mapping failures onto {@link MessageCode}s. */
export function requestCurrentLocation(
  geolocation: GeolocationLike | null | undefined = typeof navigator === 'undefined'
    ? null
    : navigator.geolocation,
  options: PositionOptions = { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
): Promise<UserLocation> {
  return new Promise<UserLocation>((resolve, reject) => {
    if (!geolocation) {
      reject(new GeolocationError(MessageCode.GEO_LOCATION_UNSUPPORTED));
      return;
    }
    geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          reject(new GeolocationError(MessageCode.GEO_LOCATION_UNAVAILABLE));
          return;
        }
        const location: UserLocation = { lat: latitude, lng: longitude };
        if (typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy > 0) {
          location.accuracy = accuracy;
        }
        resolve(location);
      },
      (error) => reject(new GeolocationError(codeForPositionError(error))),
      options,
    );
  });
}

/** Starts continuous location updates, mapping failures onto {@link MessageCode}s. */
export function watchCurrentLocation(
  onLocation: (location: UserLocation) => void,
  onError: (error: GeolocationError) => void,
  geolocation: GeolocationLike | null | undefined = typeof navigator === 'undefined'
    ? null
    : navigator.geolocation,
  options: PositionOptions = { enableHighAccuracy: true, timeout: 15_000, maximumAge: 3_000 },
): () => void {
  if (!geolocation || typeof geolocation.watchPosition !== 'function') {
    onError(new GeolocationError(MessageCode.GEO_LOCATION_UNSUPPORTED));
    return () => {};
  }
  const watchId = geolocation.watchPosition(
    (position) => {
      const { latitude, longitude, accuracy } = position.coords;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        onError(new GeolocationError(MessageCode.GEO_LOCATION_UNAVAILABLE));
        return;
      }
      const location: UserLocation = { lat: latitude, lng: longitude };
      if (typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy > 0) {
        location.accuracy = accuracy;
      }
      onLocation(location);
    },
    (error) => onError(new GeolocationError(codeForPositionError(error))),
    options,
  );
  let cleared = false;
  return () => {
    if (cleared) {
      return;
    }
    cleared = true;
    geolocation.clearWatch?.(watchId);
  };
}

function codeForPositionError(error: GeolocationPositionError): MessageCode {
  switch (error.code) {
    case 1:
      return MessageCode.GEO_LOCATION_DENIED;
    case 3:
      return MessageCode.GEO_LOCATION_TIMEOUT;
    default:
      return MessageCode.GEO_LOCATION_UNAVAILABLE;
  }
}
