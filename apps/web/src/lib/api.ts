import {
  ClusteringAlgorithm,
  ExportFormat,
  type AuthResponse,
  type ClusterMetaEntry,
  type GeoSearchResult,
  type ResolvedMapLink,
  type RoutePlan,
  type Spot,
  type Trip,
  type UserProfile,
} from '@travel-planner/shared';

/** Fallback API origin used when `VITE_API_URL` is not provided. */
export const DEFAULT_API_URL = 'http://localhost:4001';

function resolveBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL;
  const value = typeof configured === 'string' ? configured.trim() : '';
  const base = value.length > 0 ? value : DEFAULT_API_URL;
  return base.replace(/\/+$/, '');
}

/** Resolved API origin, without a trailing slash. */
export const API_BASE_URL = resolveBaseUrl();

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

/** Human readable Vietnamese message for a failed request. */
export function describeApiError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.details.length > 0) {
      return error.details.join(' · ');
    }
    return error.message;
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'Yêu cầu đã bị huỷ.';
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Đã xảy ra lỗi không xác định.';
}

function defaultMessageForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'Dữ liệu gửi lên không hợp lệ.';
    case 401:
      return 'Phiên đăng nhập đã hết hạn.';
    case 403:
      return 'Bạn không có quyền thực hiện thao tác này.';
    case 404:
      return 'Không tìm thấy dữ liệu.';
    case 409:
      return 'Dữ liệu đã tồn tại.';
    case 429:
      return 'Bạn thao tác quá nhanh, vui lòng thử lại.';
    default:
      return status >= 500
        ? 'Máy chủ đang gặp sự cố, vui lòng thử lại.'
        : `Yêu cầu thất bại (${status}).`;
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

export interface AuthCredentials {
  email: string;
  password: string;
}

export interface RegisterPayload extends AuthCredentials {
  displayName: string;
}

export interface CreateTripPayload {
  title: string;
  description?: string;
  baseName?: string | null;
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

export interface SpotPayload {
  name?: string;
  lat?: number;
  lng?: number;
  category?: string;
  notes?: string | null;
  visited?: boolean;
  manualClusterId?: string | null;
  sortOrder?: number;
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
}

export interface ApiClient {
  readonly baseUrl: string;
  request: <T>(path: string, options?: RequestOptions) => Promise<T>;
  register: (payload: RegisterPayload) => Promise<AuthResponse>;
  login: (payload: AuthCredentials) => Promise<AuthResponse>;
  me: () => Promise<UserProfile>;
  listTrips: () => Promise<Trip[]>;
  createTrip: (payload: CreateTripPayload) => Promise<Trip>;
  getTrip: (tripId: string) => Promise<Trip>;
  updateTrip: (tripId: string, payload: CreateTripPayload & BasePayload) => Promise<Trip>;
  deleteTrip: (tripId: string) => Promise<void>;
  seedDalat: (title?: string) => Promise<Trip>;
  importTrip: (payload: unknown) => Promise<Trip>;
  updateSettings: (tripId: string, payload: TripSettingsPayload) => Promise<Trip>;
  exportTrip: (tripId: string, format: ExportFormat) => Promise<ExportedFile>;
  createSpot: (tripId: string, payload: SpotPayload) => Promise<Spot>;
  updateSpot: (tripId: string, spotId: string, payload: SpotPayload) => Promise<Spot>;
  deleteSpot: (tripId: string, spotId: string) => Promise<void>;
  renameCluster: (tripId: string, clusterKey: string, customName: string) => Promise<ClusterMetaEntry>;
  resolveLink: (url: string) => Promise<ResolvedMapLink>;
  searchGeo: (params: GeoSearchParams) => Promise<GeoSearchResult[]>;
  route: (stops: RouteStopPayload[], signal?: AbortSignal) => Promise<RoutePlan>;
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
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));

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

  async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = 'GET', body, signal, anonymous = false, raw = false } = options;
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

    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }
    if (signal) {
      init.signal = signal;
    }

    const response = await fetchImpl(`${baseUrl}${path}`, init);

    if (response.status === 401 && !anonymous) {
      onUnauthorized?.();
      throw await toApiError(response);
    }
    if (!response.ok) {
      throw await toApiError(response);
    }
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

  return {
    baseUrl,
    request,
    register: (payload) => request<AuthResponse>('/auth/register', { method: 'POST', body: payload, anonymous: true }),
    login: (payload) => request<AuthResponse>('/auth/login', { method: 'POST', body: payload, anonymous: true }),
    me: () => request<UserProfile>('/auth/me'),
    listTrips: () => request<Trip[]>('/trips'),
    createTrip: (payload) => request<Trip>('/trips', { method: 'POST', body: payload }),
    getTrip: (tripId) => request<Trip>(`/trips/${encodeURIComponent(tripId)}`),
    updateTrip: (tripId, payload) =>
      request<Trip>(`/trips/${encodeURIComponent(tripId)}`, { method: 'PATCH', body: payload }),
    deleteTrip: (tripId) => request<void>(`/trips/${encodeURIComponent(tripId)}`, { method: 'DELETE' }),
    seedDalat: (title) =>
      request<Trip>('/trips/seed/dalat', {
        method: 'POST',
        body: title && title.trim().length > 0 ? { title: title.trim() } : {},
      }),
    importTrip: (payload) => request<Trip>('/trips/import', { method: 'POST', body: payload }),
    updateSettings: (tripId, payload) =>
      request<Trip>(`/trips/${encodeURIComponent(tripId)}/settings`, { method: 'PUT', body: payload }),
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
    renameCluster: (tripId, clusterKey, customName) =>
      request<ClusterMetaEntry>(
        `/trips/${encodeURIComponent(tripId)}/clusters/${encodeURIComponent(clusterKey)}`,
        { method: 'PUT', body: { customName } },
      ),
    resolveLink: (url) =>
      request<ResolvedMapLink>('/geo/resolve-link', { method: 'POST', body: { url } }),
    searchGeo: (params) =>
      request<GeoSearchResult[]>(`/geo/search${buildQuery({ ...params })}`),
    route: (stops, signal) =>
      request<RoutePlan>('/geo/route', { method: 'POST', body: { stops, profile: 'driving' }, signal }),
  };
}

/** Token storage key used by the auth context. */
export const AUTH_TOKEN_STORAGE_KEY = 'travel-route-planner.token';
