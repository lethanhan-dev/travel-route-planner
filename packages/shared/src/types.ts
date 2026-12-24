import type { MessageCode, MessageRef } from './messages.js';

/**
 * Pure TypeScript contracts shared by `apps/api` and `apps/web`.
 * No runtime dependencies — types, enums and DTO-shaped interfaces only.
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

export const OUTLIER_CLUSTER_KEY = 'outliers';
export const CORE_CLUSTER_KEY = 'core';
export const DAY_CLUSTER_KEY_PREFIX = 'day-';
export const UNSCHEDULED_DAY_KEY = 'day-unscheduled';
export const CLUSTER_KEY_PREFIX = 'cluster-';
export const OUTLIER_CLUSTER_NAME = 'Điểm lẻ';
export const CORE_CLUSTER_NAME = 'Gần điểm xuất phát';

export enum ClusteringAlgorithm {
  DBSCAN = 'dbscan',
  CORRIDOR = 'corridor',
}

export enum SpotCategory {
  LANDMARK = 'landmark',
  FOOD = 'food',
  CAFE = 'cafe',
  NATURE = 'nature',
  LODGING = 'lodging',
  SHOPPING = 'shopping',
  OTHER = 'other',
}

export enum ExportFormat {
  JSON = 'json',
  CSV = 'csv',
}

export interface Spot {
  id: string;
  tripId: string;
  name: string;
  /** Optional full street/district/city address used to disambiguate Google Maps links. */
  address?: string | null;
  lat: number;
  lng: number;
  category: SpotCategory | string;
  notes?: string | null;
  /** Optional opening hours text (e.g. `"07:00 – 22:00"`, `"24/7"`, OSM syntax). */
  openingHours?: string | null;
  /** True when the spot has no map place name (pinned on map / raw coords) and allows custom name editing. */
  isCustomName?: boolean;
  /** Whether the user has visited this spot. */
  visited?: boolean;
  /** User pin order inside the trip (used as a stable tie-breaker). */
  sortOrder: number;
  /** Manual cluster override; wins over the computed cluster key. */
  manualClusterId?: string | null;
  /** Optional itinerary day (`1..30`) assigned directly to the spot; null/undefined = unscheduled. */
  dayNumber?: number | null;
}

export interface SpotInput {
  name: string;
  address?: string | null;
  lat: number;
  lng: number;
  category?: SpotCategory | string;
  notes?: string | null;
  openingHours?: string | null;
  /** True when the spot has no map place name (pinned on map / raw coords) and allows custom name editing. */
  isCustomName?: boolean;
  visited?: boolean;
  manualClusterId?: string | null;
  /** Optional itinerary day (`1..30`); null/undefined = unscheduled. */
  dayNumber?: number | null;
}

export interface TripSettings {
  /** Hotel / base point used as route origin and corridor anchor. */
  base?: GeoPoint | null;
  epsKm: number;
  sectorDeg: number;
  coreRadiusKm: number;
  algorithm: ClusteringAlgorithm;
}

export interface Cluster {
  key: string;
  name: string;
  spotIds: string[];
  centroid: GeoPoint | null;
}

export interface ClusterMetaEntry {
  clusterKey: string;
  customName: string;
  /** Optional manual visit order of spot IDs inside this cluster (empty = auto Nearest Neighbor). */
  customOrder?: string[];
  /** Optional itinerary day (`1..30`); null/undefined = unscheduled. */
  dayNumber?: number | null;
  /** Optional start time (`"HH:mm"`, 24h); null/undefined = unset. */
  startTime?: string | null;
}

export interface Timestamps {
  createdAt: string;
  updatedAt: string;
}

export interface Trip extends Timestamps {
  id: string;
  userId: string;
  title: string;
  description?: string | null;
  baseName?: string | null;
  baseLat?: number | null;
  baseLng?: number | null;
  /** Optional trip start date (`"YYYY-MM-DD"`); null/undefined = unset. */
  startDate?: string | null;
  /** Opaque public share token when trip sharing is enabled; null/undefined when private. */
  shareToken?: string | null;
  /** ISO timestamp when sharing was enabled or last regenerated. */
  sharedAt?: string | null;
  epsKm: number;
  sectorDeg: number;
  coreRadiusKm: number;
  algorithm: ClusteringAlgorithm;
  spots: Spot[];
  clusterMeta: ClusterMetaEntry[];
}

export interface TripShareStatus {
  enabled: boolean;
  shareToken: string | null;
  sharedAt: string | null;
}

/** Public read-only spot representation (strictly omits owner `visited` state). */
export type SharedSpot = Omit<Spot, 'visited'>;

/** Public read-only trip payload (strictly omits `id`, `userId`, owner `email`, and `spot.visited`). */
export interface SharedTrip {
  shareToken: string;
  sharedAt: string;
  ownerDisplayName: string | null;
  title: string;
  description?: string | null;
  baseName?: string | null;
  baseLat?: number | null;
  baseLng?: number | null;
  startDate?: string | null;
  epsKm: number;
  sectorDeg: number;
  coreRadiusKm: number;
  algorithm: ClusteringAlgorithm;
  spots: SharedSpot[];
  clusterMeta: ClusterMetaEntry[];
  updatedAt: string;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  /** True once the email address has been confirmed (Increment 3). */
  emailVerified: boolean;
  /** False for accounts created through Google OAuth only. */
  hasPassword: boolean;
  /** True when the account has been linked to a Google identity. */
  googleLinked: boolean;
}

export interface AuthProvidersResponse {
  google: boolean;
}

export interface AuthTokens {
  accessToken: string;
  expiresIn: number;
}

export interface AuthResponse extends AuthTokens {
  user: UserProfile;
}

export interface HealthCheckResponse {
  status: 'ok' | 'degraded';
  database: 'connected' | 'disconnected';
  timestamp: string;
  uptimeSeconds: number;
}

export type RouteProfile = 'driving' | 'walking';

export interface RouteStep {
  spotId: string;
  name: string;
  lat: number;
  lng: number;
  /** Distance in km from the previous waypoint. */
  distanceKm: number;
  /** Cumulative distance in km from the trip base. */
  cumulativeKm: number;
  /** ETA in minutes from the trip base. */
  etaMin: number;
}

export type RouteManeuverType =
  | 'depart'
  | 'arrive'
  | 'turn'
  | 'new name'
  | 'continue'
  | 'merge'
  | 'on ramp'
  | 'off ramp'
  | 'fork'
  | 'roundabout'
  | 'rotary'
  | 'roundabout turn'
  | 'end of road'
  | 'notification'
  | string;

export interface RouteManeuver {
  /** Maneuver coordinate as `[lat, lng]`. */
  location: [number, number];
  type: RouteManeuverType;
  modifier?: string | null;
  roadName?: string | null;
  exit?: number | null;
  distanceM: number;
  durationSec: number;
  bearingAfter?: number | null;
}

export interface RoutePlan {
  profile: RouteProfile;
  source: 'osrm' | 'haversine';
  totalDistanceKm: number;
  totalDurationMin: number;
  /** Decoded polyline as [lat, lng] pairs (empty when geometry unavailable). */
  geometry: Array<[number, number]>;
  /**
   * Optional per-leg decoded polylines matching consecutive stop transitions:
   * - With `base`: index `i` is `base -> spot[0]` (`i = 0`) or `spot[i - 1] -> spot[i]` (`i > 0`), length === `orderedSpots.length`.
   * - Without `base`: index `i` is `spot[i] -> spot[i + 1]`, length === `Math.max(orderedSpots.length - 1, 0)`.
   */
  legGeometries?: Array<Array<[number, number]>>;
  /** Optional flattened turn-by-turn maneuvers extracted from OSRM step instructions. */
  maneuvers?: RouteManeuver[];
  steps: RouteStep[];
}

export interface ComputeResult {
  algorithm: ClusteringAlgorithm;
  clusters: Cluster[];
  route: RoutePlan;
  googleMapsUrl: string;
  warnings: MessageRef[];
}

export interface GeoSearchResult {
  name: string;
  displayName: string;
  lat: number;
  lng: number;
  category?: string | null;
  /** Concise city/province label such as `"TP.HCM"`, `"Hà Nội"`, `"Lâm Đồng"`. */
  region?: string | null;
  openingHours?: string | null;
  /** Provider-specific place identifier (VietMap `ref_id` or another provider place ID) used to fetch Place Details. */
  placeId?: string | null;
  /** True when coordinates are placeholders until Place Details is resolved. */
  pendingDetails?: boolean;
  source: 'vietmap' | 'goong' | 'photon' | 'nominatim';
}

export interface PlaceDetailsResult {
  placeId: string;
  lat: number;
  lng: number;
  formattedAddress: string;
}

export const POI_MAX_BBOX_SPAN_DEG = 0.15;
export const POI_DEFAULT_LIMIT = 60;
export const POI_MIN_ZOOM = 14;

export interface MapPoi {
  id: string;
  name: string;
  lat: number;
  lng: number;
  category: SpotCategory;
  osmTag: string;
  address?: string | null;
  openingHours?: string | null;
}

export interface ResolvedMapLink {
  lat: number;
  lng: number;
  source: 'google-maps';
  resolvedFrom: string;
  name?: string | null;
}

export interface TripExport {
  version: 1;
  exportedAt: string;
  trip: Omit<Trip, 'userId'>;
}

export type MapLinkParserResult =
  | {
      kind: 'coordinates';
      lat: number;
      lng: number;
      strategy: MapLinkStrategy;
      name?: string | null;
    }
  | { kind: 'shortlink'; url: string }
  | { kind: 'unsupported'; reason: MessageCode };

export type MapLinkStrategy =
  | 'pin'
  | 'viewport'
  | 'query'
  | 'raw'
  | 'destination';

export type SampleTripRegion = 'south' | 'central' | 'north';

export type SampleTripTemplateId =
  | 'saigon'
  | 'dalat'
  | 'hanoi'
  | 'danang-hoian'
  | 'vungtau'
  | 'nhatrang'
  | 'phuquoc'
  | 'hue';

export interface SampleTripSpot {
  name: string;
  nameEn: string;
  address: string;
  lat: number;
  lng: number;
  category: SpotCategory;
  notes: string;
  notesEn: string;
  openingHours: string;
}

export interface SampleTripCluster {
  key: string;
  name: string;
  nameEn: string;
}

export interface SampleTripTemplate {
  id: SampleTripTemplateId;
  title: string;
  titleEn: string;
  city: string;
  cityEn: string;
  province: string;
  provinceEn: string;
  region: SampleTripRegion;
  description: string;
  descriptionEn: string;
  center: GeoPoint;
  baseName: string;
  baseNameEn: string;
  base: GeoPoint;
  epsKm: number;
  clusters: readonly SampleTripCluster[];
  spots: readonly SampleTripSpot[];
}

export interface SampleTripRecommendation {
  template: SampleTripTemplate;
  distanceKm: number;
  isLocal: boolean;
}
