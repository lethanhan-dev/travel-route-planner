import { MessageCode } from '@travel-planner/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  GeolocationError,
  requestCurrentLocation,
  type GeolocationLike,
} from './geolocation';

function fakeGeo(
  impl: GeolocationLike['getCurrentPosition'],
): GeolocationLike {
  return { getCurrentPosition: vi.fn(impl) };
}

function positionError(code: number): GeolocationPositionError {
  return { code, message: 'boom', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
}

describe('requestCurrentLocation', () => {
  it('resolves with the browser latitude/longitude', async () => {
    const geo = fakeGeo((success) => {
      success({ coords: { latitude: 11.94, longitude: 108.44 } } as GeolocationPosition);
    });

    await expect(requestCurrentLocation(geo)).resolves.toEqual({ lat: 11.94, lng: 108.44 });
  });

  it('maps a denied permission onto GEO_LOCATION_DENIED', async () => {
    const geo = fakeGeo((_success, error) => {
      error?.(positionError(1));
    });

    await expect(requestCurrentLocation(geo)).rejects.toMatchObject({
      code: MessageCode.GEO_LOCATION_DENIED,
    });
  });

  it('maps a timeout onto GEO_LOCATION_TIMEOUT', async () => {
    const geo = fakeGeo((_success, error) => {
      error?.(positionError(3));
    });

    await expect(requestCurrentLocation(geo)).rejects.toMatchObject({
      code: MessageCode.GEO_LOCATION_TIMEOUT,
    });
  });

  it('maps an unavailable position onto GEO_LOCATION_UNAVAILABLE', async () => {
    const geo = fakeGeo((_success, error) => {
      error?.(positionError(2));
    });

    await expect(requestCurrentLocation(geo)).rejects.toMatchObject({
      code: MessageCode.GEO_LOCATION_UNAVAILABLE,
    });
  });

  it('rejects with GEO_LOCATION_UNSUPPORTED when the API is missing', async () => {
    const failure = requestCurrentLocation(null);

    await expect(failure).rejects.toBeInstanceOf(GeolocationError);
    await expect(failure).rejects.toMatchObject({
      code: MessageCode.GEO_LOCATION_UNSUPPORTED,
    });
  });

  it('rejects when coordinates are not finite', async () => {
    const geo = fakeGeo((success) => {
      success({
        coords: { latitude: Number.NaN, longitude: 108.44 },
      } as GeolocationPosition);
    });

    await expect(requestCurrentLocation(geo)).rejects.toMatchObject({
      code: MessageCode.GEO_LOCATION_UNAVAILABLE,
    });
  });

  it('returns accuracy when the browser reports a positive number', async () => {
    const geo = fakeGeo((success) => {
      success({
        coords: { latitude: 11.94, longitude: 108.44, accuracy: 42.5 },
      } as GeolocationPosition);
    });

    await expect(requestCurrentLocation(geo)).resolves.toEqual({
      lat: 11.94,
      lng: 108.44,
      accuracy: 42.5,
    });
  });

  it('omits accuracy when it is absent', async () => {
    const geo = fakeGeo((success) => {
      success({
        coords: { latitude: 11.94, longitude: 108.44 },
      } as GeolocationPosition);
    });

    await expect(requestCurrentLocation(geo)).resolves.toEqual({ lat: 11.94, lng: 108.44 });
  });

  it('omits accuracy when it is non-positive', async () => {
    const geo = fakeGeo((success) => {
      success({
        coords: { latitude: 11.94, longitude: 108.44, accuracy: 0 },
      } as GeolocationPosition);
    });

    await expect(requestCurrentLocation(geo)).resolves.toEqual({ lat: 11.94, lng: 108.44 });
  });
});
