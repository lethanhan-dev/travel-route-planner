/**
 * Central registry of every user-facing message key.
 *
 * The backend throws these codes (instead of Vietnamese prose) so the web app
 * can translate them through `apps/web/src/i18n`. Every member must exist under
 * `messages.<CODE>` in both `vi.json` and `en.json` (enforced by a test).
 */
export enum MessageCode {
  // ---------------------------------------------------------------- auth
  AUTH_WRONG_CREDENTIALS = 'AUTH_WRONG_CREDENTIALS',
  AUTH_DUPLICATE_EMAIL = 'AUTH_DUPLICATE_EMAIL',
  AUTH_INVALID_SESSION = 'AUTH_INVALID_SESSION',
  AUTH_INVALID_CURRENT_PASSWORD = 'AUTH_INVALID_CURRENT_PASSWORD',
  AUTH_MISSING_TOKEN = 'AUTH_MISSING_TOKEN',
  AUTH_UNAUTHENTICATED = 'AUTH_UNAUTHENTICATED',
  AUTH_INVALID_TOKEN = 'AUTH_INVALID_TOKEN',
  AUTH_RATE_LIMITED = 'AUTH_RATE_LIMITED',
  AUTH_GOOGLE_NOT_CONFIGURED = 'AUTH_GOOGLE_NOT_CONFIGURED',
  AUTH_GOOGLE_CANCELLED = 'AUTH_GOOGLE_CANCELLED',
  AUTH_GOOGLE_INVALID_STATE = 'AUTH_GOOGLE_INVALID_STATE',
  AUTH_GOOGLE_EMAIL_UNVERIFIED = 'AUTH_GOOGLE_EMAIL_UNVERIFIED',
  AUTH_GOOGLE_ACCOUNT_CONFLICT = 'AUTH_GOOGLE_ACCOUNT_CONFLICT',
  AUTH_GOOGLE_FAILED = 'AUTH_GOOGLE_FAILED',

  // ---------------------------------------------------------- validation
  VALIDATION_EMAIL_INVALID = 'VALIDATION_EMAIL_INVALID',
  VALIDATION_PASSWORD_REQUIRED = 'VALIDATION_PASSWORD_REQUIRED',
  VALIDATION_PASSWORD_LENGTH = 'VALIDATION_PASSWORD_LENGTH',
  VALIDATION_DISPLAY_NAME_REQUIRED = 'VALIDATION_DISPLAY_NAME_REQUIRED',
  VALIDATION_DISPLAY_NAME_LENGTH = 'VALIDATION_DISPLAY_NAME_LENGTH',
  VALIDATION_CURRENT_PASSWORD_INVALID = 'VALIDATION_CURRENT_PASSWORD_INVALID',
  VALIDATION_INVALID_INPUT = 'VALIDATION_INVALID_INPUT',

  // -------------------------------------------------- trips/spots/clusters
  TRIP_NOT_FOUND = 'TRIP_NOT_FOUND',
  TRIP_DUPLICATE_TITLE = 'TRIP_DUPLICATE_TITLE',
  SPOT_NOT_FOUND = 'SPOT_NOT_FOUND',
  CLUSTER_EMPTY_TRIP = 'CLUSTER_EMPTY_TRIP',
  ROUTE_WAYPOINTS_LIMIT = 'ROUTE_WAYPOINTS_LIMIT',
  ROUTE_EMPTY_STOPS = 'ROUTE_EMPTY_STOPS',
  SHARE_NOT_FOUND = 'SHARE_NOT_FOUND',
  SHARE_RATE_LIMITED = 'SHARE_RATE_LIMITED',

  // ----------------------------------------------------------------- geo
  GEO_INVALID_URL = 'GEO_INVALID_URL',
  GEO_HTTPS_ONLY = 'GEO_HTTPS_ONLY',
  GEO_PRIVATE_HOST = 'GEO_PRIVATE_HOST',
  GEO_HOST_NOT_ALLOWED = 'GEO_HOST_NOT_ALLOWED',
  GEO_FETCH_FAILED = 'GEO_FETCH_FAILED',
  GEO_REDIRECT_LOOP = 'GEO_REDIRECT_LOOP',
  GEO_REDIRECT_LIMIT = 'GEO_REDIRECT_LIMIT',
  GEO_COORDS_NOT_FOUND = 'GEO_COORDS_NOT_FOUND',
  GEO_SEARCH_UNAVAILABLE = 'GEO_SEARCH_UNAVAILABLE',
  GEO_LOCATION_UNSUPPORTED = 'GEO_LOCATION_UNSUPPORTED',
  GEO_LOCATION_DENIED = 'GEO_LOCATION_DENIED',
  GEO_LOCATION_UNAVAILABLE = 'GEO_LOCATION_UNAVAILABLE',
  GEO_LOCATION_TIMEOUT = 'GEO_LOCATION_TIMEOUT',
  GEO_POI_BBOX_INVALID = 'GEO_POI_BBOX_INVALID',
  GEO_POI_UNAVAILABLE = 'GEO_POI_UNAVAILABLE',
  GEO_RATE_LIMITED = 'GEO_RATE_LIMITED',

  // ------------------------------------------------------ generic/http
  HTTP_BAD_REQUEST = 'HTTP_BAD_REQUEST',
  HTTP_UNAUTHORIZED = 'HTTP_UNAUTHORIZED',
  HTTP_FORBIDDEN = 'HTTP_FORBIDDEN',
  HTTP_NOT_FOUND = 'HTTP_NOT_FOUND',
  HTTP_CONFLICT = 'HTTP_CONFLICT',
  HTTP_TOO_MANY_REQUESTS = 'HTTP_TOO_MANY_REQUESTS',
  HTTP_SERVER_ERROR = 'HTTP_SERVER_ERROR',
  NETWORK_OFFLINE = 'NETWORK_OFFLINE',
  REQUEST_ABORTED = 'REQUEST_ABORTED',
  UNKNOWN_ERROR = 'UNKNOWN_ERROR',
}

/**
 * A code plus the values needed to interpolate it (`{{count}}`, `{{max}}`, …).
 * Used where the message travels across the wire before being translated.
 */
export interface MessageRef {
  code: MessageCode;
  params?: Record<string, string | number>;
}

/** Shorthand for building a {@link MessageRef}. */
export function messageRef(
  code: MessageCode,
  params?: Record<string, string | number>,
): MessageRef {
  return params === undefined ? { code } : { code, params };
}

const MESSAGE_CODE_VALUES: ReadonlySet<string> = new Set<string>(
  Object.values(MessageCode),
);

/** Narrows an arbitrary string to a known {@link MessageCode}. */
export function isMessageCode(value: string): value is MessageCode {
  return MESSAGE_CODE_VALUES.has(value);
}
