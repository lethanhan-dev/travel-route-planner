import {
  ClusteringAlgorithm,
  DEFAULT_CORE_RADIUS_KM,
  DEFAULT_EPS_KM,
  DEFAULT_SECTOR_DEG,
  ExportFormat,
  MessageCode,
  SpotCategory,
  dayClusterKey,
  getSampleTripTemplate,
  isClusterMetaEmpty,
  isDayClusterKey,
  isValidDayNumber,
  isValidIsoDate,
  isValidStartTime,
  parseDayClusterKey,
  type ClusterMetaEntry,
  type SampleTripTemplateId,
  type SharedTrip,
  type Spot,
  type Trip,
  type TripExport,
} from '@travel-planner/shared';
import {
  ApiError,
  type ApiClient,
  type BatchAssignSpotDaysPayload,
  type ClusterSchedulePayload,
} from './api';

export const GUEST_STORAGE_KEY = 'travel-route-planner.guest.v1';

export const GUEST_MAX_TRIPS = 3;

/** Raised when a guest tries to create more trips than the local limit allows. */
export class GuestTripLimitError extends Error {
  readonly limit = GUEST_MAX_TRIPS;

  constructor() {
    super('GUEST_TRIP_LIMIT');
    this.name = 'GuestTripLimitError';
  }
}

export interface GuestMigrationResult {
  migratedCount: number;
  firstMigratedTripId: string | null;
  failedCount: number;
}

interface GuestStoreState {
  version: 1;
  initialized: boolean;
  trips: Trip[];
  dirtyTripIds: string[];
}

/** In-memory copy kept in sync so the store keeps working when `localStorage` is blocked. */
let memoryState: GuestStoreState | null = null;

function getStorage(): Storage | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (
      storage &&
      typeof storage.getItem === 'function' &&
      typeof storage.setItem === 'function'
    ) {
      return storage;
    }
  } catch {
    // strict private mode: accessing localStorage throws
  }
  return null;
}

function cloneSpot(spot: Spot): Spot {
  return { ...spot };
}

function cloneMeta(meta: ClusterMetaEntry): ClusterMetaEntry {
  return {
    clusterKey: meta.clusterKey,
    customName: meta.customName,
    customOrder: meta.customOrder ? [...meta.customOrder] : [],
    dayNumber: isValidDayNumber(meta.dayNumber) ? meta.dayNumber : null,
    startTime: isValidStartTime(meta.startTime) ? meta.startTime : null,
  };
}

function cloneTrip(trip: Trip): Trip {
  return {
    ...trip,
    spots: trip.spots.map(cloneSpot),
    clusterMeta: trip.clusterMeta.map(cloneMeta),
  };
}

function cloneTrips(trips: readonly Trip[]): Trip[] {
  return trips.map(cloneTrip);
}

function cloneState(state: GuestStoreState): GuestStoreState {
  return {
    version: 1,
    initialized: state.initialized,
    trips: cloneTrips(state.trips),
    dirtyTripIds: [...state.dirtyTripIds],
  };
}

function toRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() : null;
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function sanitizeDayNumber(value: unknown): number | null {
  return isValidDayNumber(value) ? value : null;
}

function sanitizeStartTime(value: unknown): string | null {
  return typeof value === 'string' && isValidStartTime(value) ? value : null;
}

function sanitizeIsoDate(value: unknown): string | null {
  return typeof value === 'string' && isValidIsoDate(value) ? value : null;
}

function generateLocalId(): string {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID();
    } catch {
      // fall through to the timestamp-based fallback
    }
  }
  return `guest-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function titleExists(trips: readonly Trip[], title: string, excludeTripId?: string): boolean {
  const normalized = title.trim().toLowerCase();
  return trips.some(
    (trip) => trip.id !== excludeTripId && trip.title.trim().toLowerCase() === normalized,
  );
}

function nextAvailableTitle(trips: readonly Trip[], baseTitle: string): string {
  if (!titleExists(trips, baseTitle)) {
    return baseTitle;
  }
  let suffix = 2;
  while (titleExists(trips, `${baseTitle} (${suffix})`)) {
    suffix += 1;
  }
  return `${baseTitle} (${suffix})`;
}

function sanitizeSpot(tripId: string, value: unknown, fallbackIndex: number): Spot | null {
  const record = toRecord(value);
  if (!record) {
    return null;
  }
  const id = readString(record.id);
  if (!id) {
    return null;
  }
  return {
    id,
    tripId,
    name: readString(record.name) ?? '',
    address: readString(record.address),
    lat: readNumber(record.lat) ?? 0,
    lng: readNumber(record.lng) ?? 0,
    category: readString(record.category) ?? SpotCategory.OTHER,
    notes: readString(record.notes),
    openingHours: readString(record.openingHours),
    isCustomName: record.isCustomName === true,
    visited: record.visited === true,
    manualClusterId: readString(record.manualClusterId),
    sortOrder: readNumber(record.sortOrder) ?? fallbackIndex,
    dayNumber: sanitizeDayNumber(record.dayNumber),
  };
}

function sanitizeMeta(value: unknown): ClusterMetaEntry | null {
  const record = toRecord(value);
  if (!record) {
    return null;
  }
  const clusterKey = readString(record.clusterKey);
  if (!clusterKey) {
    return null;
  }
  const customName = readString(record.customName) ?? '';
  const rawOrder = record.customOrder;
  const customOrder = Array.isArray(rawOrder)
    ? rawOrder.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
  return {
    clusterKey,
    customName,
    customOrder,
    dayNumber: sanitizeDayNumber(record.dayNumber),
    startTime: sanitizeStartTime(record.startTime),
  };
}

function sanitizeTrip(value: unknown): Trip | null {
  const record = toRecord(value);
  if (!record) {
    return null;
  }
  const id = readString(record.id);
  const title = readString(record.title);
  if (!id || !title) {
    return null;
  }
  const rawSpots = record.spots;
  const spots = Array.isArray(rawSpots)
    ? rawSpots
        .map((entry, index) => sanitizeSpot(id, entry, index))
        .filter((spot): spot is Spot => spot !== null)
    : [];
  const rawMeta = record.clusterMeta;
  const clusterMeta = Array.isArray(rawMeta)
    ? rawMeta
        .map(sanitizeMeta)
        .filter((meta): meta is ClusterMetaEntry => meta !== null)
    : [];
  return {
    id,
    userId: 'guest',
    title,
    description: readString(record.description),
    baseName: readString(record.baseName),
    baseLat: readNumber(record.baseLat),
    baseLng: readNumber(record.baseLng),
    startDate: sanitizeIsoDate(record.startDate),
    epsKm: readNumber(record.epsKm) ?? DEFAULT_EPS_KM,
    sectorDeg: readNumber(record.sectorDeg) ?? DEFAULT_SECTOR_DEG,
    coreRadiusKm: readNumber(record.coreRadiusKm) ?? DEFAULT_CORE_RADIUS_KM,
    algorithm:
      record.algorithm === ClusteringAlgorithm.CORRIDOR
        ? ClusteringAlgorithm.CORRIDOR
        : ClusteringAlgorithm.DBSCAN,
    spots,
    clusterMeta,
    createdAt: readString(record.createdAt) ?? new Date().toISOString(),
    updatedAt: readString(record.updatedAt) ?? new Date().toISOString(),
  };
}

function parseState(raw: string): GuestStoreState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const record = toRecord(parsed);
  if (!record) {
    return null;
  }
  if (record.version !== 1) {
    return null;
  }
  if (!Array.isArray(record.trips) || !Array.isArray(record.dirtyTripIds)) {
    return null;
  }
  return {
    version: 1,
    initialized: record.initialized === true,
    trips: record.trips
      .map(sanitizeTrip)
      .filter((trip): trip is Trip => trip !== null),
    dirtyTripIds: record.dirtyTripIds.filter((id): id is string => typeof id === 'string'),
  };
}

function readPersistedState(): GuestStoreState | null {
  if (memoryState !== null) {
    return cloneState(memoryState);
  }
  const storage = getStorage();
  if (!storage) {
    return null;
  }
  let raw: string | null;
  try {
    raw = storage.getItem(GUEST_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null || raw.length === 0) {
    return null;
  }
  return parseState(raw);
}

function writePersistedState(state: GuestStoreState): void {
  memoryState = cloneState(state);
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(GUEST_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // private mode: the in-memory copy above stays authoritative
  }
}

function seedTemplateTrip(
  templateId: SampleTripTemplateId,
  title?: string,
  existingTrips: readonly Trip[] = [],
): Trip {
  const template = getSampleTripTemplate(templateId);
  if (!template) {
    throw new ApiError(404, MessageCode.TRIP_NOT_FOUND);
  }
  const baseTitle = title && title.trim().length > 0 ? title.trim() : template.title;
  const resolvedTitle = nextAvailableTitle(existingTrips, baseTitle);
  const now = new Date().toISOString();
  const tripId = generateLocalId();

  const spots: Spot[] = template.spots.map((spot, index) => ({
    id: generateLocalId(),
    tripId,
    name: spot.name,
    address: spot.address,
    lat: spot.lat,
    lng: spot.lng,
    category: spot.category,
    notes: spot.notes,
    openingHours: spot.openingHours,
    isCustomName: false,
    visited: false,
    manualClusterId: null,
    sortOrder: index,
    dayNumber: null,
  }));

  const clusterMeta: ClusterMetaEntry[] = template.clusters.map((cluster) => ({
    clusterKey: cluster.key,
    customName: cluster.name,
    customOrder: [],
  }));

  return {
    id: tripId,
    userId: 'guest',
    title: resolvedTitle,
    description: template.description,
    baseName: template.baseName,
    baseLat: template.base.lat,
    baseLng: template.base.lng,
    startDate: null,
    epsKm: template.epsKm,
    sectorDeg: DEFAULT_SECTOR_DEG,
    coreRadiusKm: DEFAULT_CORE_RADIUS_KM,
    algorithm: ClusteringAlgorithm.DBSCAN,
    spots,
    clusterMeta,
    createdAt: now,
    updatedAt: now,
  };
}

function freshState(): GuestStoreState {
  return {
    version: 1,
    initialized: true,
    trips: [],
    dirtyTripIds: [],
  };
}

function loadOrInitState(): GuestStoreState {
  const persisted = readPersistedState();
  if (persisted !== null) {
    return persisted;
  }
  const fresh = freshState();
  writePersistedState(fresh);
  return fresh;
}

export function countGuestTrips(): number {
  return loadOrInitState().trips.length;
}

export function saveSharedTripAsGuest(sharedTrip: SharedTrip): Trip {
  const state = loadOrInitState();
  if (state.trips.length >= GUEST_MAX_TRIPS) {
    throw new GuestTripLimitError();
  }
  const tripId = generateLocalId();
  const now = new Date().toISOString();
  const idMap = new Map<string, string>();

  const sortedSpots = [...sharedTrip.spots].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
  );
  const spots: Spot[] = sortedSpots.map((spot, index) => {
    const newId = generateLocalId();
    idMap.set(spot.id, newId);
    return {
      id: newId,
      tripId,
      name: spot.name,
      address: spot.address ?? null,
      lat: spot.lat,
      lng: spot.lng,
      category: spot.category,
      notes: spot.notes ?? null,
      openingHours: spot.openingHours ?? null,
      isCustomName: spot.isCustomName === true,
      visited: false,
      manualClusterId: spot.manualClusterId ?? null,
      sortOrder: spot.sortOrder ?? index,
      dayNumber: sanitizeDayNumber(spot.dayNumber),
    };
  });

  const clusterMeta: ClusterMetaEntry[] = sharedTrip.clusterMeta
    .map((meta) => {
      const seen = new Set<string>();
      const customOrder: string[] = [];
      for (const oldId of meta.customOrder ?? []) {
        const newId = idMap.get(oldId);
        if (newId !== undefined && !seen.has(newId)) {
          seen.add(newId);
          customOrder.push(newId);
        }
      }
      return {
        clusterKey: meta.clusterKey,
        customName: meta.customName,
        customOrder,
        dayNumber: sanitizeDayNumber(meta.dayNumber),
        startTime: sanitizeStartTime(meta.startTime),
      };
    })
    .filter((meta) => !isClusterMetaEmpty(meta));

  const trip: Trip = {
    id: tripId,
    userId: 'guest',
    title: nextAvailableTitle(state.trips, sharedTrip.title),
    description: sharedTrip.description ?? null,
    baseName: sharedTrip.baseName ?? null,
    baseLat: sharedTrip.baseLat ?? null,
    baseLng: sharedTrip.baseLng ?? null,
    startDate: sanitizeIsoDate(sharedTrip.startDate),
    shareToken: null,
    sharedAt: null,
    epsKm: sharedTrip.epsKm,
    sectorDeg: sharedTrip.sectorDeg,
    coreRadiusKm: sharedTrip.coreRadiusKm,
    algorithm: sharedTrip.algorithm,
    spots,
    clusterMeta,
    createdAt: now,
    updatedAt: now,
  };

  state.trips = [trip, ...state.trips];
  state.dirtyTripIds = [tripId, ...state.dirtyTripIds];
  writePersistedState(state);
  return cloneTrip(trip);
}

function requireTrip(state: GuestStoreState, tripId: string): Trip {
  const trip = state.trips.find((entry) => entry.id === tripId);
  if (!trip) {
    throw new ApiError(404, MessageCode.TRIP_NOT_FOUND);
  }
  return trip;
}

function markDirty(state: GuestStoreState, tripId: string): void {
  if (!state.dirtyTripIds.includes(tripId)) {
    state.dirtyTripIds = [...state.dirtyTripIds, tripId];
  }
}

function upsertMeta(
  trip: Trip,
  clusterKey: string,
  customName: string,
  customOrder: string[],
  dayNumber: number | null,
  startTime: string | null,
): ClusterMetaEntry {
  const entry: ClusterMetaEntry = {
    clusterKey,
    customName,
    customOrder,
    dayNumber,
    startTime,
  };
  const existingIndex = trip.clusterMeta.findIndex((meta) => meta.clusterKey === clusterKey);
  if (isClusterMetaEmpty(entry)) {
    trip.clusterMeta = trip.clusterMeta.filter((meta) => meta.clusterKey !== clusterKey);
  } else if (existingIndex >= 0) {
    trip.clusterMeta = trip.clusterMeta.map((meta, index) => (index === existingIndex ? entry : meta));
  } else {
    trip.clusterMeta = [...trip.clusterMeta, entry];
  }
  return entry;
}

function renameClusterMeta(trip: Trip, clusterKey: string, customName: string): ClusterMetaEntry {
  const existing = trip.clusterMeta.find((meta) => meta.clusterKey === clusterKey);
  const name = customName.trim();
  return upsertMeta(
    trip,
    clusterKey,
    name,
    existing?.customOrder ? [...existing.customOrder] : [],
    existing?.dayNumber ?? null,
    existing?.startTime ?? null,
  );
}

function reorderClusterMeta(trip: Trip, clusterKey: string, spotIds: readonly string[]): ClusterMetaEntry {
  const existing = trip.clusterMeta.find((meta) => meta.clusterKey === clusterKey);
  const spotIdSet = new Set(trip.spots.map((spot) => spot.id));
  const order = spotIds.filter(
    (id, index, all) => spotIdSet.has(id) && all.indexOf(id) === index,
  );
  return upsertMeta(
    trip,
    clusterKey,
    existing?.customName ?? '',
    order,
    existing?.dayNumber ?? null,
    existing?.startTime ?? null,
  );
}

function buildImportedSpot(tripId: string, value: unknown, fallbackIndex: number): Spot | null {
  const record = toRecord(value);
  if (!record) {
    return null;
  }
  const name = readString(record.name);
  if (!name) {
    return null;
  }
  return {
    id: generateLocalId(),
    tripId,
    name,
    address: readString(record.address),
    lat: readNumber(record.lat) ?? 0,
    lng: readNumber(record.lng) ?? 0,
    category: readString(record.category) ?? SpotCategory.OTHER,
    notes: readString(record.notes),
    openingHours: readString(record.openingHours),
    isCustomName: record.isCustomName === true,
    visited: record.visited === true,
    manualClusterId: readString(record.manualClusterId),
    sortOrder: readNumber(record.sortOrder) ?? fallbackIndex,
    dayNumber: sanitizeDayNumber(record.dayNumber),
  };
}

function buildImportedTrip(rawPayload: unknown): Trip {
  const root = toRecord(rawPayload);
  const tripData = toRecord(root === null ? undefined : root.trip) ?? root;
  if (!tripData) {
    throw new ApiError(400, MessageCode.VALIDATION_INVALID_INPUT);
  }
  const title = readString(tripData.title);
  if (!title) {
    throw new ApiError(400, MessageCode.VALIDATION_INVALID_INPUT);
  }

  const tripId = generateLocalId();
  const rawSpots = tripData.spots;
  const spots = Array.isArray(rawSpots)
    ? rawSpots
        .map((entry, index) => buildImportedSpot(tripId, entry, index))
        .filter((spot): spot is Spot => spot !== null)
    : [];
  const rawMeta = tripData.clusterMeta;
  const clusterMeta = Array.isArray(rawMeta)
    ? rawMeta
        .map(sanitizeMeta)
        .filter((meta): meta is ClusterMetaEntry => meta !== null)
    : [];

  const now = new Date().toISOString();
  return {
    id: tripId,
    userId: 'guest',
    title,
    description: readString(tripData.description),
    baseName: readString(tripData.baseName),
    baseLat: readNumber(tripData.baseLat),
    baseLng: readNumber(tripData.baseLng),
    startDate: sanitizeIsoDate(tripData.startDate),
    epsKm: readNumber(tripData.epsKm) ?? DEFAULT_EPS_KM,
    sectorDeg: readNumber(tripData.sectorDeg) ?? DEFAULT_SECTOR_DEG,
    coreRadiusKm: readNumber(tripData.coreRadiusKm) ?? DEFAULT_CORE_RADIUS_KM,
    algorithm:
      tripData.algorithm === ClusteringAlgorithm.CORRIDOR
        ? ClusteringAlgorithm.CORRIDOR
        : ClusteringAlgorithm.DBSCAN,
    spots,
    clusterMeta,
    createdAt: readString(tripData.createdAt) ?? now,
    updatedAt: readString(tripData.updatedAt) ?? now,
  };
}

function seedGuestTemplate(templateId: SampleTripTemplateId, title?: string): Trip {
  const state = loadOrInitState();
  if (state.trips.length >= GUEST_MAX_TRIPS) {
    throw new GuestTripLimitError();
  }
  const trip = seedTemplateTrip(templateId, title, state.trips);
  state.trips = [trip, ...state.trips];
  state.dirtyTripIds = [trip.id, ...state.dirtyTripIds];
  writePersistedState(state);
  return cloneTrip(trip);
}

function buildImportPayload(trip: Trip): unknown {
  return {
    version: 1,
    trip: {
      title: trip.title,
      description: trip.description,
      baseName: trip.baseName,
      baseLat: trip.baseLat,
      baseLng: trip.baseLng,
      startDate: trip.startDate ?? null,
      algorithm: trip.algorithm,
      epsKm: trip.epsKm,
      sectorDeg: trip.sectorDeg,
      coreRadiusKm: trip.coreRadiusKm,
      spots: trip.spots.map((spot, index) => ({
        clientId: spot.id,
        name: spot.name,
        address: spot.address ?? null,
        lat: spot.lat,
        lng: spot.lng,
        category: spot.category,
        notes: spot.notes,
        openingHours: spot.openingHours ?? null,
        isCustomName: spot.isCustomName === true,
        visited: spot.visited ?? false,
        manualClusterId: spot.manualClusterId,
        sortOrder: spot.sortOrder ?? index,
        dayNumber: sanitizeDayNumber(spot.dayNumber),
      })),
      clusterMeta: trip.clusterMeta.map((meta) => ({
        clusterKey: meta.clusterKey,
        customName: meta.customName,
        customOrder: meta.customOrder ?? [],
        dayNumber: sanitizeDayNumber(meta.dayNumber),
        startTime: sanitizeStartTime(meta.startTime),
      })),
    },
  };
}

function slugify(value: string): string {
  const slug = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return slug || 'trip';
}

const CSV_COLUMNS = [
  'spotId',
  'name',
  'category',
  'lat',
  'lng',
  'manualClusterId',
  'visited',
  'sortOrder',
  'notes',
  'openingHours',
  'dayNumber',
  'address',
] as const;

function escapeCsvValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function spotsToCsv(spots: readonly Spot[]): string {
  const header = CSV_COLUMNS.join(',');
  const rows = spots.map((spot) =>
    [
      spot.id,
      spot.name,
      spot.category,
      spot.lat,
      spot.lng,
      spot.manualClusterId ?? '',
      spot.visited ? 'true' : 'false',
      spot.sortOrder,
      spot.notes ?? '',
      spot.openingHours ?? '',
      spot.dayNumber ?? '',
      spot.address ?? '',
    ]
      .map(escapeCsvValue)
      .join(','),
  );
  return `\uFEFF${[header, ...rows].join('\r\n')}\r\n`;
}

/** True when `localStorage` reads/writes without throwing (e.g. not strict private mode). */
export function isGuestStorageAvailable(): boolean {
  const storage = getStorage();
  if (!storage) {
    return false;
  }
  try {
    const probeKey = `${GUEST_STORAGE_KEY}.probe`;
    storage.setItem(probeKey, '1');
    const ok = storage.getItem(probeKey) === '1';
    storage.removeItem(probeKey);
    return ok;
  } catch {
    return false;
  }
}

/** Reads the persisted guest trips, initializing an empty guest store (no auto-seed) on first load. */
export function loadGuestTrips(): Trip[] {
  return cloneTrips(loadOrInitState().trips);
}

/** Returns only the guest trips the user has explicitly created or modified. */
export function getDirtyGuestTrips(): Trip[] {
  const state = readPersistedState();
  if (state === null) {
    return [];
  }
  const dirty = new Set(state.dirtyTripIds);
  return cloneTrips(state.trips.filter((trip) => dirty.has(trip.id)));
}

export function countDirtyGuestTrips(): number {
  return getDirtyGuestTrips().length;
}

/** Clears both the persisted key and the in-memory fallback. */
export function clearGuestStorage(): void {
  memoryState = null;
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(GUEST_STORAGE_KEY);
  } catch {
    // ignore: nothing else to clear
  }
}

/**
 * Builds a guest-mode `ApiClient` that stores trips locally and forwards every
 * authenticated/geo call to the remote client.
 */
export function createGuestClient(remoteClient: ApiClient): ApiClient {
  return {
    baseUrl: remoteClient.baseUrl,
    request: remoteClient.request,
    register: remoteClient.register,
    login: remoteClient.login,
    refresh: remoteClient.refresh,
    authProviders: () => remoteClient.authProviders(),
    logout: remoteClient.logout,
    logoutAll: remoteClient.logoutAll,
    me: remoteClient.me,
    updateProfile: remoteClient.updateProfile,
    changePassword: remoteClient.changePassword,
    forgotPassword: remoteClient.forgotPassword,
    resetPassword: remoteClient.resetPassword,
    verifyEmail: remoteClient.verifyEmail,
    resendVerification: remoteClient.resendVerification,
    resolveLink: remoteClient.resolveLink,
    searchGeo: remoteClient.searchGeo,
    getPlaceDetails: remoteClient.getPlaceDetails,
    route: remoteClient.route,
    listPois: remoteClient.listPois,
    getSharedTrip: remoteClient.getSharedTrip,
    cloneSharedTrip: remoteClient.cloneSharedTrip,

    updateTripShare: async () => {
      throw new ApiError(401, MessageCode.AUTH_UNAUTHENTICATED);
    },

    listTrips: async () => loadGuestTrips(),

    getTrip: async (tripId) => {
      const state = loadOrInitState();
      return cloneTrip(requireTrip(state, tripId));
    },

    createTrip: async (payload) => {
      const state = loadOrInitState();
      if (state.trips.length >= GUEST_MAX_TRIPS) {
        throw new GuestTripLimitError();
      }
      const title = payload.title.trim();
      if (titleExists(state.trips, title)) {
        throw new ApiError(409, MessageCode.TRIP_DUPLICATE_TITLE);
      }
      const now = new Date().toISOString();
      const tripId = generateLocalId();
      const trip: Trip = {
        id: tripId,
        userId: 'guest',
        title,
        description: payload.description?.trim() || null,
        baseName: payload.baseName?.trim() || null,
        baseLat: payload.base?.lat ?? null,
        baseLng: payload.base?.lng ?? null,
        startDate: sanitizeIsoDate(payload.startDate),
        epsKm: DEFAULT_EPS_KM,
        sectorDeg: DEFAULT_SECTOR_DEG,
        coreRadiusKm: DEFAULT_CORE_RADIUS_KM,
        algorithm: ClusteringAlgorithm.DBSCAN,
        spots: (payload.spots ?? []).map((spot, index) => ({
          id: generateLocalId(),
          tripId,
          name: spot.name?.trim() ?? '',
          address: spot.address?.trim() || null,
          lat: spot.lat ?? 0,
          lng: spot.lng ?? 0,
          category: spot.category ?? SpotCategory.OTHER,
          notes: spot.notes ?? null,
          openingHours: spot.openingHours ?? null,
          isCustomName: spot.isCustomName === true,
          visited: spot.visited ?? false,
          manualClusterId: spot.manualClusterId ?? null,
          sortOrder: spot.sortOrder ?? index,
          dayNumber: sanitizeDayNumber(spot.dayNumber),
        })),
        clusterMeta: [],
        createdAt: now,
        updatedAt: now,
      };
      state.trips = [trip, ...state.trips];
      state.dirtyTripIds = [tripId, ...state.dirtyTripIds];
      writePersistedState(state);
      return cloneTrip(trip);
    },

    updateTrip: async (tripId, payload) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      if (payload.title !== undefined) {
        const title = payload.title.trim();
        if (titleExists(state.trips, title, tripId)) {
          throw new ApiError(409, MessageCode.TRIP_DUPLICATE_TITLE);
        }
        trip.title = title;
      }
      if (payload.description !== undefined) {
        trip.description = payload.description.trim() || null;
      }
      if (payload.baseName !== undefined) {
        trip.baseName = payload.baseName?.trim() || null;
      }
      if (payload.base !== undefined) {
        trip.baseLat = payload.base?.lat ?? null;
        trip.baseLng = payload.base?.lng ?? null;
      }
      if (payload.startDate !== undefined) {
        trip.startDate = sanitizeIsoDate(payload.startDate);
      }
      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
      return cloneTrip(trip);
    },

    updateSettings: async (tripId, payload) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      const nextAlgorithm = payload.algorithm ?? trip.algorithm;
      const nextEpsKm = payload.epsKm ?? trip.epsKm;
      const nextSectorDeg = payload.sectorDeg ?? trip.sectorDeg;
      const nextCoreRadiusKm = payload.coreRadiusKm ?? trip.coreRadiusKm;
      if (
        nextAlgorithm === trip.algorithm &&
        nextEpsKm === trip.epsKm &&
        nextSectorDeg === trip.sectorDeg &&
        nextCoreRadiusKm === trip.coreRadiusKm
      ) {
        return cloneTrip(trip);
      }
      trip.algorithm = nextAlgorithm;
      trip.epsKm = nextEpsKm;
      trip.sectorDeg = nextSectorDeg;
      trip.coreRadiusKm = nextCoreRadiusKm;
      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
      return cloneTrip(trip);
    },

    deleteTrip: async (tripId) => {
      const state = loadOrInitState();
      state.trips = state.trips.filter((trip) => trip.id !== tripId);
      state.dirtyTripIds = state.dirtyTripIds.filter((id) => id !== tripId);
      writePersistedState(state);
    },

    seedDalat: async (title) => seedGuestTemplate('dalat', title),

    seedTemplate: async (templateId, title) => seedGuestTemplate(templateId, title),

    importTrip: async (payload) => {
      const state = loadOrInitState();
      if (state.trips.length >= GUEST_MAX_TRIPS) {
        throw new GuestTripLimitError();
      }
      const trip = buildImportedTrip(payload);
      state.trips = [trip, ...state.trips];
      state.dirtyTripIds = [trip.id, ...state.dirtyTripIds];
      writePersistedState(state);
      return cloneTrip(trip);
    },

    exportTrip: async (tripId, format) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      const slug = slugify(trip.title);
      if (format === ExportFormat.CSV) {
        return {
          filename: `${slug}.csv`,
          contentType: 'text/csv; charset=utf-8',
          content: spotsToCsv(trip.spots),
        };
      }
      const payload: TripExport = {
        version: 1,
        exportedAt: new Date().toISOString(),
        trip: {
          id: trip.id,
          title: trip.title,
          description: trip.description,
          baseName: trip.baseName,
          baseLat: trip.baseLat,
          baseLng: trip.baseLng,
          startDate: trip.startDate ?? null,
          epsKm: trip.epsKm,
          sectorDeg: trip.sectorDeg,
          coreRadiusKm: trip.coreRadiusKm,
          algorithm: trip.algorithm,
          spots: trip.spots,
          clusterMeta: trip.clusterMeta,
          createdAt: trip.createdAt,
          updatedAt: trip.updatedAt,
        },
      };
      return {
        filename: `${slug}.json`,
        contentType: 'application/json; charset=utf-8',
        content: JSON.stringify(payload, null, 2),
      };
    },

    createSpot: async (tripId, payload) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      if (
        typeof payload.manualClusterId === 'string' &&
        isDayClusterKey(payload.manualClusterId.trim())
      ) {
        throw new ApiError(400, MessageCode.VALIDATION_INVALID_INPUT);
      }
      const spot: Spot = {
        id: generateLocalId(),
        tripId,
        name: payload.name?.trim() ?? '',
        address: payload.address?.trim() || null,
        lat: payload.lat ?? 0,
        lng: payload.lng ?? 0,
        category: payload.category ?? SpotCategory.OTHER,
        notes: payload.notes ?? null,
        openingHours: payload.openingHours ?? null,
        isCustomName: payload.isCustomName === true,
        visited: payload.visited ?? false,
        manualClusterId: payload.manualClusterId ?? null,
        sortOrder: payload.sortOrder ?? trip.spots.length,
        dayNumber: sanitizeDayNumber(payload.dayNumber),
      };
      trip.spots = [...trip.spots, spot];
      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
      return cloneSpot(spot);
    },

    updateSpot: async (tripId, spotId, payload) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      const spot = trip.spots.find((entry) => entry.id === spotId);
      if (!spot) {
        throw new ApiError(404, MessageCode.SPOT_NOT_FOUND);
      }
      if (
        typeof payload.manualClusterId === 'string' &&
        isDayClusterKey(payload.manualClusterId.trim())
      ) {
        throw new ApiError(400, MessageCode.VALIDATION_INVALID_INPUT);
      }
      const locationChanged =
        (payload.lat !== undefined && payload.lat !== spot.lat) ||
        (payload.lng !== undefined && payload.lng !== spot.lng);
      const unlocking = payload.isCustomName === true;
      if (
        !spot.isCustomName &&
        !unlocking &&
        !locationChanged &&
        payload.name !== undefined &&
        payload.name.trim() !== spot.name
      ) {
        throw new ApiError(400, MessageCode.VALIDATION_INVALID_INPUT);
      }
      if (payload.name !== undefined) {
        spot.name = payload.name.trim();
      }
      if (payload.address !== undefined) {
        spot.address = payload.address?.trim() || null;
      }
      if (payload.lat !== undefined) {
        spot.lat = payload.lat;
      }
      if (payload.lng !== undefined) {
        spot.lng = payload.lng;
      }
      if (payload.category !== undefined) {
        spot.category = payload.category;
      }
      if (payload.notes !== undefined) {
        spot.notes = payload.notes;
      }
      if (payload.openingHours !== undefined) {
        spot.openingHours = payload.openingHours;
      }
      if (payload.visited !== undefined) {
        spot.visited = payload.visited;
      }
      if (payload.manualClusterId !== undefined) {
        spot.manualClusterId = payload.manualClusterId;
      }
      if (payload.sortOrder !== undefined) {
        spot.sortOrder = payload.sortOrder;
      }
      if (payload.dayNumber !== undefined) {
        spot.dayNumber = sanitizeDayNumber(payload.dayNumber);
      }
      if (payload.isCustomName !== undefined) {
        spot.isCustomName = payload.isCustomName === true;
      } else {
        spot.isCustomName = spot.isCustomName === true;
      }
      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
      return cloneSpot(spot);
    },

    deleteSpot: async (tripId, spotId) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      trip.spots = trip.spots.filter((spot) => spot.id !== spotId);
      trip.clusterMeta = trip.clusterMeta
        .map((meta) => ({
          ...meta,
          customOrder: (meta.customOrder ?? []).filter((id) => id !== spotId),
        }))
        .filter((meta) => !isClusterMetaEmpty(meta));
      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
    },

    batchAssignSpotDays: async (tripId, payload: BatchAssignSpotDaysPayload) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      const spotById = new Map(trip.spots.map((spot) => [spot.id, spot]));
      const assignments = new Map<string, number | null>();
      for (const assignment of payload.assignments) {
        if (!spotById.has(assignment.spotId)) {
          throw new ApiError(404, MessageCode.SPOT_NOT_FOUND);
        }
        assignments.set(assignment.spotId, sanitizeDayNumber(assignment.dayNumber));
      }

      const effectiveDayBySpotId = new Map<string, number | null>();
      for (const spot of trip.spots) {
        effectiveDayBySpotId.set(spot.id, sanitizeDayNumber(spot.dayNumber));
      }
      for (const [spotId, dayNumber] of assignments) {
        effectiveDayBySpotId.set(spotId, dayNumber);
        const spot = spotById.get(spotId);
        if (spot) {
          spot.dayNumber = dayNumber;
        }
      }

      trip.clusterMeta = trip.clusterMeta.flatMap((meta) => {
        const day = parseDayClusterKey(meta.clusterKey);
        if (typeof day !== 'number') {
          return [meta];
        }
        const currentOrder = meta.customOrder ?? [];
        const prunedOrder = currentOrder.filter(
          (spotId) => effectiveDayBySpotId.get(spotId) === day,
        );
        if (prunedOrder.length === currentOrder.length) {
          return [meta];
        }
        const next: ClusterMetaEntry = { ...meta, customOrder: prunedOrder };
        return isClusterMetaEmpty(next) ? [] : [next];
      });

      if (payload.clearLegacyClusterDays === true) {
        trip.clusterMeta = trip.clusterMeta.flatMap((meta) => {
          if (isDayClusterKey(meta.clusterKey)) {
            return [meta];
          }
          if (meta.dayNumber === null || meta.dayNumber === undefined) {
            return [meta];
          }
          const next: ClusterMetaEntry = { ...meta, dayNumber: null };
          return isClusterMetaEmpty(next) ? [] : [next];
        });
      }

      if (payload.dayStartTimes) {
        for (const patch of payload.dayStartTimes) {
          if (!isValidDayNumber(patch.dayNumber)) {
            continue;
          }
          const clusterKey = dayClusterKey(patch.dayNumber);
          const existing = trip.clusterMeta.find((meta) => meta.clusterKey === clusterKey);
          upsertMeta(
            trip,
            clusterKey,
            existing?.customName ?? '',
            existing?.customOrder ? [...existing.customOrder] : [],
            existing?.dayNumber ?? null,
            sanitizeStartTime(patch.startTime),
          );
        }
      }

      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
      return cloneTrip(trip);
    },

    deleteTripDay: async (tripId, dayNumber) => {
      if (!isValidDayNumber(dayNumber)) {
        throw new ApiError(400, MessageCode.VALIDATION_INVALID_INPUT);
      }
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      for (const spot of trip.spots) {
        const current = sanitizeDayNumber(spot.dayNumber);
        if (current === dayNumber) {
          spot.dayNumber = null;
        } else if (current !== null && current > dayNumber) {
          spot.dayNumber = current - 1;
        }
      }

      const removedKey = dayClusterKey(dayNumber);
      trip.clusterMeta = trip.clusterMeta
        .filter((meta) => meta.clusterKey !== removedKey)
        .map((meta) => {
          const day = parseDayClusterKey(meta.clusterKey);
          if (typeof day === 'number' && day > dayNumber) {
            return { ...meta, clusterKey: dayClusterKey(day - 1) };
          }
          return meta;
        })
        .flatMap((meta) => {
          if (isDayClusterKey(meta.clusterKey)) {
            return [meta];
          }
          const legacyDay = sanitizeDayNumber(meta.dayNumber);
          if (legacyDay === null || legacyDay < dayNumber) {
            return [meta];
          }
          const nextDay = legacyDay === dayNumber ? null : legacyDay - 1;
          const next: ClusterMetaEntry = { ...meta, dayNumber: nextDay };
          return isClusterMetaEmpty(next) ? [] : [next];
        });

      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
      return cloneTrip(trip);
    },

    renameCluster: async (tripId, clusterKey, customName) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      const entry = renameClusterMeta(trip, clusterKey, customName);
      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
      return cloneMeta(entry);
    },

    reorderCluster: async (tripId, clusterKey, spotIds) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      const entry = reorderClusterMeta(trip, clusterKey, spotIds);
      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
      return cloneMeta(entry);
    },

    updateClusterSchedule: async (tripId, clusterKey, payload: ClusterSchedulePayload) => {
      const state = loadOrInitState();
      const trip = requireTrip(state, tripId);
      const existing = trip.clusterMeta.find((meta) => meta.clusterKey === clusterKey);

      let nextDayNumber: number | null = sanitizeDayNumber(existing?.dayNumber);
      let nextStartTime: string | null = sanitizeStartTime(existing?.startTime);

      if (payload.dayNumber !== undefined) {
        if (payload.dayNumber === null) {
          nextDayNumber = null;
        } else if (isValidDayNumber(payload.dayNumber)) {
          nextDayNumber = payload.dayNumber;
        } else {
          throw new ApiError(400, MessageCode.VALIDATION_INVALID_INPUT);
        }
      }

      if (payload.startTime !== undefined) {
        if (payload.startTime === null) {
          nextStartTime = null;
        } else if (typeof payload.startTime === 'string' && isValidStartTime(payload.startTime)) {
          nextStartTime = payload.startTime;
        } else {
          throw new ApiError(400, MessageCode.VALIDATION_INVALID_INPUT);
        }
      }

      const entry = upsertMeta(
        trip,
        clusterKey,
        existing?.customName ?? '',
        existing?.customOrder ? [...existing.customOrder] : [],
        nextDayNumber,
        nextStartTime,
      );
      trip.updatedAt = new Date().toISOString();
      markDirty(state, tripId);
      writePersistedState(state);
      return cloneMeta(entry);
    },
  };
}

/**
 * Migrates every dirty guest trip into the authenticated account. Successfully
 * migrated trips are removed and persisted immediately so an interrupted run
 * never loses or duplicates a trip.
 */
export async function migrateGuestTrips(remoteClient: ApiClient): Promise<GuestMigrationResult> {
  const dirtyTrips = getDirtyGuestTrips();
  if (dirtyTrips.length === 0) {
    clearGuestStorage();
    return { migratedCount: 0, firstMigratedTripId: null, failedCount: 0 };
  }

  const state = loadOrInitState();
  const dirtyIds = new Set(state.dirtyTripIds);
  const pending = state.trips.filter((trip) => dirtyIds.has(trip.id));

  let migratedCount = 0;
  let firstMigratedTripId: string | null = null;
  let failedCount = 0;

  for (const trip of pending) {
    try {
      const imported = await remoteClient.importTrip(buildImportPayload(trip));
      migratedCount += 1;
      firstMigratedTripId ??= imported.id;
      state.trips = state.trips.filter((entry) => entry.id !== trip.id);
      state.dirtyTripIds = state.dirtyTripIds.filter((id) => id !== trip.id);
      writePersistedState(state);
    } catch {
      failedCount += 1;
    }
  }

  if (failedCount === 0) {
    clearGuestStorage();
  }

  return { migratedCount, firstMigratedTripId, failedCount };
}
