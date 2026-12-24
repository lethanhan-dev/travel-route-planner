import {
  ClusteringAlgorithm,
  ExportFormat,
  MessageCode,
  type AuthProvidersResponse,
  type AuthResponse,
  type ClusterMetaEntry,
  type GeoSearchResult,
  type MapPoi,
  type PlaceDetailsResult,
  type ResolvedMapLink,
  type RoutePlan,
  type SampleTripTemplateId,
  type SharedTrip,
  type Spot,
  type Trip,
  type TripShareStatus,
  type UserProfile,
} from '@travel-planner/shared';
import { i18n, translateMessage } from '../i18n';

/** Fallback API origin used when `VITE_API_URL` is not provided during development. */
export const DEFAULT_API_URL = 'http://localhost:4001';

/** Same-origin prefix used in production, proxied to the API by the Vercel rewrite. */
export const PROXIED_API_PREFIX = '/api';

function resolveBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL;
  const value = typeof configured === 'string' ? configured.trim() : '';
  const base = value.length > 0 ? value : import.meta.env.PROD ? PROXIED_API_PREFIX : DEFAULT_API_URL;
  const trimmed = base.replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : PROXIED_API_PREFIX;
}

/** Resolved API origin, without a trailing slash. */
export const API_BASE_URL = resolveBaseUrl();

/** Google OAuth start URL (the backend issues the redirect to Google). */
export function getGoogleAuthUrl(baseUrl: string = API_BASE_URL): string {
  return `${baseUrl.replace(/\/+$/, '')}/auth/google`;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Normalized error raised for every non-2xx API response. */
export class ApiError extends Error {
  readonly status: number;
  readonly details: string[];

  constructor(status: number, message: string, details: string[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }

  /** True when the server rejected the request because of the credentials. */
  get isAuthError(): boolean {
    return this.status === 401;
  }

  /** True for validation failures (NestJS `400`). */
  get isValidationError(): boolean {
    return this.status === 400 || this.status === 422;
  }
}

/** Human readable localized message for a failed request. */
export function describeApiError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.details.length > 0) {
      return error.details.map((entry) => translateMessage(entry)).join(' · ');
    }
    return translateMessage(error.message);
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return translateMessage(MessageCode.REQUEST_ABORTED);
  }
  if (error instanceof Error) {
    return translateMessage(error.message);
  }
  return translateMessage(MessageCode.UNKNOWN_ERROR);
}

function defaultMessageForStatus(status: number): string {
  switch (status) {
    case 400:
      return MessageCode.HTTP_BAD_REQUEST;
    case 401:
      return MessageCode.HTTP_UNAUTHORIZED;
    case 403:
      return MessageCode.HTTP_FORBIDDEN;
    case 404:
      return MessageCode.HTTP_NOT_FOUND;
    case 409:
      return MessageCode.HTTP_CONFLICT;
    case 429:
      return MessageCode.HTTP_TOO_MANY_REQUESTS;
    default:
      return status >= 500
        ? MessageCode.HTTP_SERVER_ERROR
        : i18n.t('common.requestFailed', { status });
  }
}

interface ParsedErrorBody {
  message: string;
  details: string[];
}

function toMessageList(value: unknown): string[] {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
  }
  return [];
}

/** Extracts a readable message from a NestJS error payload. */
export function parseErrorPayload(payload: unknown, status: number): ParsedErrorBody {
  const fallback = defaultMessageForStatus(status);
  if (typeof payload !== 'object' || payload === null) {
    return { message: fallback, details: [] };
  }
  const record = payload as Record<string, unknown>;
  const fromMessage = toMessageList(record.message);
  const fromError = toMessageList(record.error);
  if (fromMessage.length > 1) {
    return { message: fromMessage[0] ?? fallback, details: fromMessage };
  }
  if (fromMessage.length === 1) {
    return { message: fromMessage[0] ?? fallback, details: [] };
  }
  if (fromError.length === 1) {
    return { message: fromError[0] ?? fallback, details: [] };
  }
  return { message: fallback, details: [] };
}

export function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined) {
      return;
    }
    search.set(key, String(value));
  });
  const query = search.toString();
  return query.length > 0 ? `?${query}` : '';
}

export type AuthLocale = 'vi' | 'en';

export interface AuthCredentials {
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface RegisterPayload extends AuthCredentials {
  displayName: string;
  locale?: AuthLocale;
}

export interface ChangePasswordPayload {
  currentPassword?: string;
  newPassword: string;
}

export interface CreateTripPayload {
  title: string;
  description?: string;
  baseName?: string | null;
  base?: { lat: number; lng: number } | null;
  startDate?: string | null;
  spots?: SpotPayload[];
}

export interface TripSettingsPayload {
  algorithm?: ClusteringAlgorithm;
  epsKm?: number;
  sectorDeg?: number;
  coreRadiusKm?: number;
}

export interface BasePayload {
  baseName?: string | null;
  base?: { lat: number; lng: number } | null;
}

export interface UpdateTripPayload extends BasePayload {
  title?: string;
  description?: string;
  startDate?: string | null;
}

export interface ClusterSchedulePayload {
  dayNumber?: number | null;
  startTime?: string | null;
}

export interface TripSharePayload {
  enabled: boolean;
  regenerate?: boolean;
}

export interface SpotPayload {
  name?: string;
  address?: string | null;
  lat?: number;
  lng?: number;
  category?: string;
  notes?: string | null;
  openingHours?: string | null;
  isCustomName?: boolean;
  visited?: boolean;
  manualClusterId?: string | null;
  sortOrder?: number;
  dayNumber?: number | null;
}

export interface SpotDayAssignment {
  spotId: string;
  dayNumber: number | null;
}

export interface DayStartTimePatch {
  dayNumber: number;
  startTime: string | null;
}

export interface BatchAssignSpotDaysPayload {
  assignments: SpotDayAssignment[];
  clearLegacyClusterDays?: boolean;
  dayStartTimes?: DayStartTimePatch[];
}

export interface RouteStopPayload {
  lat: number;
  lng: number;
  name?: string;
}

export interface GeoSearchParams {
  q: string;
  lat?: number;
  lng?: number;
  limit?: number;
  sessionToken?: string;
}

export interface PlaceDetailsParams {
  placeId: string;
  sessionToken?: string;
}

export interface PoiBboxParams {
  south: number;
  west: number;
  north: number;
  east: number;
  limit?: number;
}

export interface ExportedFile {
  filename: string;
  contentType: string;
  content: string;
}

export interface ApiClientDeps {
  baseUrl?: string;
  getToken?: () => string | null;
  onUnauthorized?: () => void;
  /** Receives every refreshed session so the caller can persist the new token. */
  onAuthRefreshed?: (response: AuthResponse) => void;
  fetchImpl?: typeof fetch;
}

export interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  signal?: AbortSignal;
  /** Send the request without a bearer token and without clearing auth on 401. */
  anonymous?: boolean;
  /** Return the raw `Response` instead of parsed JSON. */
  raw?: boolean;
  /**
   * A `401` from this endpoint can mean invalid input rather than an expired
   * session (`/auth/change-password` with a wrong current password), so the
   * stored session must survive it.
   */
  preserveSession?: boolean;
}

export interface ApiClient {
  readonly baseUrl: string;
  request: <T>(path: string, options?: RequestOptions) => Promise<T>;
  register: (payload: RegisterPayload) => Promise<AuthResponse>;
  login: (payload: AuthCredentials) => Promise<AuthResponse>;
  refresh: () => Promise<AuthResponse>;
  authProviders: () => Promise<AuthProvidersResponse>;
  forgotPassword: (payload: { email: string; locale?: AuthLocale }) => Promise<void>;
  resetPassword: (payload: { token: string; newPassword: string }) => Promise<void>;
  verifyEmail: (token: string) => Promise<void>;
  resendVerification: (locale?: AuthLocale) => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  me: () => Promise<UserProfile>;
  updateProfile: (displayName: string) => Promise<UserProfile>;
  changePassword: (payload: ChangePasswordPayload) => Promise<void>;
  listTrips: () => Promise<Trip[]>;
  createTrip: (payload: CreateTripPayload) => Promise<Trip>;
  getTrip: (tripId: string) => Promise<Trip>;
  updateTrip: (tripId: string, payload: UpdateTripPayload) => Promise<Trip>;
  deleteTrip: (tripId: string) => Promise<void>;
  seedDalat: (title?: string) => Promise<Trip>;
  seedTemplate: (templateId: SampleTripTemplateId, title?: string) => Promise<Trip>;
  importTrip: (payload: unknown) => Promise<Trip>;
  updateSettings: (tripId: string, payload: TripSettingsPayload) => Promise<Trip>;
  updateTripShare: (tripId: string, payload: TripSharePayload) => Promise<TripShareStatus>;
  getSharedTrip: (shareToken: string, signal?: AbortSignal) => Promise<SharedTrip>;
  cloneSharedTrip: (shareToken: string) => Promise<Trip>;
  exportTrip: (tripId: string, format: ExportFormat) => Promise<ExportedFile>;
  createSpot: (tripId: string, payload: SpotPayload) => Promise<Spot>;
  updateSpot: (tripId: string, spotId: string, payload: SpotPayload) => Promise<Spot>;
  deleteSpot: (tripId: string, spotId: string) => Promise<void>;
  batchAssignSpotDays: (
    tripId: string,
    payload: BatchAssignSpotDaysPayload,
  ) => Promise<Trip>;
  deleteTripDay: (tripId: string, dayNumber: number) => Promise<Trip>;
  renameCluster: (tripId: string, clusterKey: string, customName: string) => Promise<ClusterMetaEntry>;
  reorderCluster: (tripId: string, clusterKey: string, spotIds: string[]) => Promise<ClusterMetaEntry>;
  updateClusterSchedule: (
    tripId: string,
    clusterKey: string,
    payload: ClusterSchedulePayload,
  ) => Promise<ClusterMetaEntry>;
  resolveLink: (url: string) => Promise<ResolvedMapLink>;
  searchGeo: (params: GeoSearchParams, signal?: AbortSignal) => Promise<GeoSearchResult[]>;
  getPlaceDetails: (
    params: PlaceDetailsParams,
    signal?: AbortSignal,
  ) => Promise<PlaceDetailsResult>;
  route: (stops: RouteStopPayload[], signal?: AbortSignal) => Promise<RoutePlan>;
  listPois: (params: PoiBboxParams, signal?: AbortSignal) => Promise<MapPoi[]>;
}

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) {
    return fallback;
  }
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const plainMatch = /filename="?([^";]+)"?/i.exec(header);
  return plainMatch?.[1] ?? fallback;
}

export function createApiClient(deps: ApiClientDeps = {}): ApiClient {
  const baseUrl = (deps.baseUrl ?? API_BASE_URL).replace(/\/+$/, '');
  const getToken = deps.getToken ?? (() => null);
  const onUnauthorized = deps.onUnauthorized;
  const onAuthRefreshed = deps.onAuthRefreshed;
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  let refreshInFlight: Promise<AuthResponse> | null = null;

  async function toApiError(response: Response): Promise<ApiError> {
    const raw = await response.text().catch(() => '');
    let payload: unknown = null;
    if (raw.length > 0) {
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = null;
      }
    }
    const parsed = payload === null
      ? { message: raw.trim().slice(0, 300) || defaultMessageForStatus(response.status), details: [] }
      : parseErrorPayload(payload, response.status);
    return new ApiError(response.status, parsed.message, parsed.details);
  }

  function buildHeaders(body: unknown, anonymous: boolean): Record<string, string> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (!anonymous) {
      const token = getToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }
    return headers;
  }

  async function send(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        credentials: 'include',
      });
    } catch (error: unknown) {
      if (error instanceof TypeError) {
        throw new ApiError(0, MessageCode.NETWORK_OFFLINE);
      }
      throw error;
    }
  }

  async function parseResponse<T>(response: Response, raw: boolean): Promise<T> {
    if (raw) {
      return response as unknown as T;
    }
    if (response.status === 204) {
      return undefined as T;
    }
    const text = await response.text();
    if (text.length === 0) {
      return undefined as T;
    }
    return JSON.parse(text) as T;
  }

  /** Single-flight refresh: concurrent 401s share one `/auth/refresh` call. */
  function refresh(): Promise<AuthResponse> {
    if (refreshInFlight) {
      return refreshInFlight;
    }
    const inFlight = (async (): Promise<AuthResponse> => {
      const response = await send('/auth/refresh', {
        method: 'POST',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        throw await toApiError(response);
      }
      const session = await parseResponse<AuthResponse>(response, false);
      onAuthRefreshed?.(session);
      return session;
    })();
    refreshInFlight = inFlight;
    const clear = (): void => {
      refreshInFlight = null;
    };
    inFlight.then(clear, clear);
    return inFlight;
  }

  async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = 'GET', body, signal, anonymous = false, raw = false, preserveSession = false } =
      options;
    const init: RequestInit = { method, headers: buildHeaders(body, anonymous) };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }
    if (signal) {
      init.signal = signal;
    }

    let response = await send(path, init);

    if (response.status === 401 && !anonymous) {
      if (path === '/auth/refresh') {
        // The refresh endpoint is the last resort: surfacing its 401 keeps the
        // caller (a boot-time recovery) from looping.
        throw await toApiError(response);
      }
      try {
        await refresh();
      } catch {
        if (!preserveSession) {
          onUnauthorized?.();
        }
        throw await toApiError(response);
      }
      response = await send(path, {
        ...init,
        headers: buildHeaders(body, anonymous),
      });
      if (response.status === 401) {
        if (!preserveSession) {
          onUnauthorized?.();
        }
        throw await toApiError(response);
      }
    }
    if (!response.ok) {
      throw await toApiError(response);
    }
    return parseResponse<T>(response, raw);
  }

  const seedTrip = (templateId: SampleTripTemplateId, title?: string): Promise<Trip> =>
    request<Trip>(`/trips/seed/${encodeURIComponent(templateId)}`, {
      method: 'POST',
      body: title && title.trim().length > 0 ? { title: title.trim() } : {},
    });

  return {
    baseUrl,
    request,
    register: (payload) =>
      request<AuthResponse>('/auth/register', { method: 'POST', body: payload, anonymous: true }),
    login: (payload) =>
      request<AuthResponse>('/auth/login', { method: 'POST', body: payload, anonymous: true }),
    refresh,
    authProviders: () => request<AuthProvidersResponse>('/auth/providers', { anonymous: true }),
    forgotPassword: (payload) =>
      request<void>('/auth/forgot-password', { method: 'POST', body: payload, anonymous: true }),
    resetPassword: (payload) =>
      request<void>('/auth/reset-password', { method: 'POST', body: payload, anonymous: true }),
    verifyEmail: (token) =>
      request<void>('/auth/verify-email', { method: 'POST', body: { token }, anonymous: true }),
    resendVerification: (locale) =>
      request<void>('/auth/resend-verification', {
        method: 'POST',
        body: locale ? { locale } : {},
      }),
    logout: () => request<void>('/auth/logout', { method: 'POST', anonymous: true }),
    logoutAll: () => request<void>('/auth/logout-all', { method: 'POST' }),
    me: () => request<UserProfile>('/auth/me'),
    updateProfile: (displayName) =>
      request<UserProfile>('/auth/me', { method: 'PATCH', body: { displayName } }),
    changePassword: (payload) =>
      request<void>('/auth/change-password', {
        method: 'POST',
        body: payload,
        preserveSession: true,
      }),
    listTrips: () => request<Trip[]>('/trips'),
    createTrip: (payload) => request<Trip>('/trips', { method: 'POST', body: payload }),
    getTrip: (tripId) => request<Trip>(`/trips/${encodeURIComponent(tripId)}`),
    updateTrip: (tripId, payload) =>
      request<Trip>(`/trips/${encodeURIComponent(tripId)}`, { method: 'PATCH', body: payload }),
    deleteTrip: (tripId) => request<void>(`/trips/${encodeURIComponent(tripId)}`, { method: 'DELETE' }),
    seedDalat: (title) => seedTrip('dalat', title),
    seedTemplate: seedTrip,
    importTrip: (payload) => request<Trip>('/trips/import', { method: 'POST', body: payload }),
    updateSettings: (tripId, payload) =>
      request<Trip>(`/trips/${encodeURIComponent(tripId)}/settings`, { method: 'PUT', body: payload }),
    updateTripShare: (tripId, payload) =>
      request<TripShareStatus>(`/trips/${encodeURIComponent(tripId)}/share`, {
        method: 'POST',
        body: payload,
      }),
    getSharedTrip: (shareToken, signal) =>
      request<SharedTrip>(`/shared/${encodeURIComponent(shareToken)}`, {
        signal,
        anonymous: true,
      }),
    cloneSharedTrip: (shareToken) =>
      request<Trip>(`/shared/${encodeURIComponent(shareToken)}/clone`, { method: 'POST' }),
    exportTrip: async (tripId, format) => {
      const response = await request<Response>(
        `/trips/${encodeURIComponent(tripId)}/export${buildQuery({ format })}`,
        { raw: true },
      );
      const content = await response.text();
      return {
        filename: filenameFromDisposition(
          response.headers.get('Content-Disposition'),
          `trip-${tripId}.${format}`,
        ),
        contentType: response.headers.get('Content-Type') ?? 'application/octet-stream',
        content,
      };
    },
    createSpot: (tripId, payload) =>
      request<Spot>(`/trips/${encodeURIComponent(tripId)}/spots`, { method: 'POST', body: payload }),
    updateSpot: (tripId, spotId, payload) =>
      request<Spot>(
        `/trips/${encodeURIComponent(tripId)}/spots/${encodeURIComponent(spotId)}`,
        { method: 'PATCH', body: payload },
      ),
    deleteSpot: (tripId, spotId) =>
      request<void>(`/trips/${encodeURIComponent(tripId)}/spots/${encodeURIComponent(spotId)}`, {
        method: 'DELETE',
      }),
    batchAssignSpotDays: (tripId, payload) =>
      request<Trip>(`/trips/${encodeURIComponent(tripId)}/spots/days`, {
        method: 'PUT',
        body: payload,
      }),
    deleteTripDay: (tripId, dayNumber) =>
      request<Trip>(`/trips/${encodeURIComponent(tripId)}/days/${dayNumber}`, {
        method: 'DELETE',
      }),
    renameCluster: (tripId, clusterKey, customName) =>
      request<ClusterMetaEntry>(
        `/trips/${encodeURIComponent(tripId)}/clusters/${encodeURIComponent(clusterKey)}`,
        { method: 'PUT', body: { customName } },
      ),
    reorderCluster: (tripId, clusterKey, spotIds) =>
      request<ClusterMetaEntry>(
        `/trips/${encodeURIComponent(tripId)}/clusters/${encodeURIComponent(clusterKey)}/order`,
        { method: 'PUT', body: { spotIds } },
      ),
    updateClusterSchedule: (tripId, clusterKey, payload) =>
      request<ClusterMetaEntry>(
        `/trips/${encodeURIComponent(tripId)}/clusters/${encodeURIComponent(clusterKey)}/schedule`,
        { method: 'PUT', body: payload },
      ),
    resolveLink: (url) =>
      request<ResolvedMapLink>('/geo/resolve-link', {
        method: 'POST',
        body: { url },
        anonymous: !getToken(),
      }),
    searchGeo: (params, signal) =>
      request<GeoSearchResult[]>(`/geo/search${buildQuery({ ...params })}`, {
        signal,
        anonymous: !getToken(),
      }),
    getPlaceDetails: (params, signal) =>
      request<PlaceDetailsResult>(`/geo/place-details${buildQuery({ ...params })}`, {
        signal,
        anonymous: !getToken(),
      }),
    route: (stops, signal) =>
      request<RoutePlan>('/geo/route', {
        method: 'POST',
        body: { stops, profile: 'driving' },
        signal,
        anonymous: !getToken(),
      }),
    listPois: (params, signal) =>
      request<MapPoi[]>(`/geo/pois${buildQuery({ ...params })}`, {
        signal,
        anonymous: !getToken(),
      }),
  };
}

/** Token storage key used by the auth context. */
export const AUTH_TOKEN_STORAGE_KEY = 'travel-route-planner.token';
