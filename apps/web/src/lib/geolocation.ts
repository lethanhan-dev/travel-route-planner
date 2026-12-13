import { MessageCode, type GeoPoint } from '@travel-planner/shared';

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
}

/** Requests the current position once, mapping failures onto {@link MessageCode}s. */
export function requestCurrentLocation(
  geolocation: GeolocationLike | null | undefined = typeof navigator === 'undefined'
    ? null
    : navigator.geolocation,
  options: PositionOptions = { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
): Promise<GeoPoint> {
  return new Promise<GeoPoint>((resolve, reject) => {
    if (!geolocation) {
      reject(new GeolocationError(MessageCode.GEO_LOCATION_UNSUPPORTED));
      return;
    }
    geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          reject(new GeolocationError(MessageCode.GEO_LOCATION_UNAVAILABLE));
          return;
        }
        resolve({ lat: latitude, lng: longitude });
      },
      (error) => reject(new GeolocationError(codeForPositionError(error))),
      options,
    );
  });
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
