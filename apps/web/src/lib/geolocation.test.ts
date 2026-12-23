import { MessageCode } from '@travel-planner/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  GeolocationError,
  requestCurrentLocation,
  type GeolocationLike,
  type UserLocation,
  watchCurrentLocation,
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

function fakeWatchGeo() {
  let successHandler: ((position: GeolocationPosition) => void) | null = null;
  let errorHandler: ((error: GeolocationPositionError) => void) | undefined;
  const watchPosition = vi.fn(
    (
      success: (position: GeolocationPosition) => void,
      error?: (error: GeolocationPositionError) => void,
      _options?: PositionOptions,
    ): number => {
      successHandler = success;
      errorHandler = error;
      return 42;
    },
  );
  const clearWatch = vi.fn((_watchId: number): void => {});
  const geo: GeolocationLike = {
    getCurrentPosition: vi.fn(),
    watchPosition,
    clearWatch,
  };
  return {
    geo,
    watchPosition,
    clearWatch,
    emitPosition: (coords: {
      latitude: number;
      longitude: number;
      accuracy?: number;
    }): void => {
      successHandler?.({ coords } as GeolocationPosition);
    },
    emitError: (error: GeolocationPositionError): void => {
      errorHandler?.(error);
    },
  };
}

describe('watchCurrentLocation', () => {
  it('delivers continuous position updates', () => {
    const fake = fakeWatchGeo();
    const onLocation = vi.fn<(location: UserLocation) => void>();
    const onError = vi.fn<(error: GeolocationError) => void>();

    const cleanup = watchCurrentLocation(onLocation, onError, fake.geo);
    fake.emitPosition({ latitude: 11.94, longitude: 108.44, accuracy: 12 });
    fake.emitPosition({ latitude: 11.95, longitude: 108.45 });

    expect(onLocation).toHaveBeenNthCalledWith(1, { lat: 11.94, lng: 108.44, accuracy: 12 });
    expect(onLocation).toHaveBeenNthCalledWith(2, { lat: 11.95, lng: 108.45 });
    expect(onError).not.toHaveBeenCalled();
    expect(fake.watchPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 3_000 },
    );
    cleanup();
  });

  it('includes accuracy only when it is positive and finite', () => {
    const fake = fakeWatchGeo();
    const onLocation = vi.fn<(location: UserLocation) => void>();
    const onError = vi.fn<(error: GeolocationError) => void>();

    watchCurrentLocation(onLocation, onError, fake.geo);
    fake.emitPosition({ latitude: 11.94, longitude: 108.44, accuracy: 8.5 });
    fake.emitPosition({ latitude: 11.94, longitude: 108.44, accuracy: 0 });
    fake.emitPosition({ latitude: 11.94, longitude: 108.44, accuracy: -3 });
    fake.emitPosition({ latitude: 11.94, longitude: 108.44, accuracy: Number.NaN });
    fake.emitPosition({ latitude: 11.94, longitude: 108.44 });

    expect(onLocation).toHaveBeenNthCalledWith(1, { lat: 11.94, lng: 108.44, accuracy: 8.5 });
    expect(onLocation).toHaveBeenNthCalledWith(2, { lat: 11.94, lng: 108.44 });
    expect(onLocation).toHaveBeenNthCalledWith(3, { lat: 11.94, lng: 108.44 });
    expect(onLocation).toHaveBeenNthCalledWith(4, { lat: 11.94, lng: 108.44 });
    expect(onLocation).toHaveBeenNthCalledWith(5, { lat: 11.94, lng: 108.44 });
    expect(onError).not.toHaveBeenCalled();
  });

  it('maps browser position errors onto MessageCodes', () => {
    const fake = fakeWatchGeo();
    const onLocation = vi.fn<(location: UserLocation) => void>();
    const onError = vi.fn<(error: GeolocationError) => void>();

    watchCurrentLocation(onLocation, onError, fake.geo);
    fake.emitError(positionError(1));
    fake.emitError(positionError(3));
    fake.emitError(positionError(2));

    expect(onLocation).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(3);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(GeolocationError);
    expect(onError.mock.calls[0]?.[0]?.code).toBe(MessageCode.GEO_LOCATION_DENIED);
    expect(onError.mock.calls[1]?.[0]?.code).toBe(MessageCode.GEO_LOCATION_TIMEOUT);
    expect(onError.mock.calls[2]?.[0]?.code).toBe(MessageCode.GEO_LOCATION_UNAVAILABLE);
  });

  it('reports GEO_LOCATION_UNSUPPORTED when watchPosition is missing', () => {
    const onLocation = vi.fn<(location: UserLocation) => void>();
    const onError = vi.fn<(error: GeolocationError) => void>();
    const geo: GeolocationLike = { getCurrentPosition: vi.fn() };

    const cleanup = watchCurrentLocation(onLocation, onError, geo);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(GeolocationError);
    expect(onError.mock.calls[0]?.[0]?.code).toBe(MessageCode.GEO_LOCATION_UNSUPPORTED);
    expect(onLocation).not.toHaveBeenCalled();
    expect(() => cleanup()).not.toThrow();
  });

  it('reports GEO_LOCATION_UNSUPPORTED when the API is unavailable', () => {
    const onLocation = vi.fn<(location: UserLocation) => void>();
    const onError = vi.fn<(error: GeolocationError) => void>();

    watchCurrentLocation(onLocation, onError, null);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]?.code).toBe(MessageCode.GEO_LOCATION_UNSUPPORTED);
  });

  it('reports GEO_LOCATION_UNAVAILABLE for non-finite coordinates', () => {
    const fake = fakeWatchGeo();
    const onLocation = vi.fn<(location: UserLocation) => void>();
    const onError = vi.fn<(error: GeolocationError) => void>();

    watchCurrentLocation(onLocation, onError, fake.geo);
    fake.emitPosition({ latitude: Number.NaN, longitude: 108.44 });
    fake.emitPosition({ latitude: 11.94, longitude: Number.POSITIVE_INFINITY });

    expect(onLocation).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError.mock.calls[0]?.[0]?.code).toBe(MessageCode.GEO_LOCATION_UNAVAILABLE);
    expect(onError.mock.calls[1]?.[0]?.code).toBe(MessageCode.GEO_LOCATION_UNAVAILABLE);
  });

  it('calls clearWatch at most once even if cleanup runs repeatedly', () => {
    const fake = fakeWatchGeo();
    const cleanup = watchCurrentLocation(
      vi.fn<(location: UserLocation) => void>(),
      vi.fn<(error: GeolocationError) => void>(),
      fake.geo,
    );

    cleanup();
    cleanup();
    cleanup();

    expect(fake.clearWatch).toHaveBeenCalledTimes(1);
    expect(fake.clearWatch).toHaveBeenCalledWith(42);
  });
});
