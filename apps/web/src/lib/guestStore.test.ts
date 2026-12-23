import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ClusteringAlgorithm,
  ExportFormat,
  MessageCode,
  type SampleTripTemplateId,
  type SharedTrip,
  type Trip,
} from '@travel-planner/shared';
import { buildLegacyMaterializePayload } from '../hooks/useTripPlanner';
import { type ApiClient } from './api';
import {
  GUEST_MAX_TRIPS,
  GUEST_STORAGE_KEY,
  GuestTripLimitError,
  clearGuestStorage,
  countDirtyGuestTrips,
  countGuestTrips,
  createGuestClient,
  getDirtyGuestTrips,
  isGuestStorageAvailable,
  loadGuestTrips,
  migrateGuestTrips,
  saveSharedTripAsGuest,
} from './guestStore';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => {
      map.clear();
    },
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  };
}

function rawGuestStorage(): string | null {
  const storage = (globalThis as { localStorage: Storage }).localStorage;
  return storage.getItem(GUEST_STORAGE_KEY);
}

function makeRemoteClient(): ApiClient {
  const remote = {
    baseUrl: 'http://api.test',
    request: vi.fn(),
    register: vi.fn(),
    login: vi.fn(),
    refresh: vi.fn(),
    authProviders: vi.fn(),
    logout: vi.fn(),
    logoutAll: vi.fn(),
    me: vi.fn(),
    updateProfile: vi.fn(),
    changePassword: vi.fn(),
    forgotPassword: vi.fn(),
    resetPassword: vi.fn(),
    verifyEmail: vi.fn(),
    resendVerification: vi.fn(),
    listTrips: vi.fn(),
    createTrip: vi.fn(),
    getTrip: vi.fn(),
    updateTrip: vi.fn(),
    deleteTrip: vi.fn(),
    seedDalat: vi.fn(),
    seedTemplate: vi.fn(),
    importTrip: vi.fn(),
    updateSettings: vi.fn(),
    updateTripShare: vi.fn(),
    getSharedTrip: vi.fn(),
    cloneSharedTrip: vi.fn(),
    exportTrip: vi.fn(),
    createSpot: vi.fn(),
    updateSpot: vi.fn(),
    deleteSpot: vi.fn(),
    batchAssignSpotDays: vi.fn(),
    deleteTripDay: vi.fn(),
    renameCluster: vi.fn(),
    reorderCluster: vi.fn(),
    updateClusterSchedule: vi.fn(),
    resolveLink: vi.fn(),
    searchGeo: vi.fn(),
    getPlaceDetails: vi.fn(),
    route: vi.fn(),
    listPois: vi.fn(),
  };
  return remote as ApiClient;
}

function makeSharedTrip(overrides: Partial<SharedTrip> = {}): SharedTrip {
  return {
    shareToken: 'abc12345',
    sharedAt: '2026-12-20T08:00:00.000Z',
    ownerDisplayName: 'Chủ chuyến',
    title: 'Chuyến chia sẻ',
    description: 'Lịch trình miễn phí',
    baseName: 'Khách sạn trung tâm',
    baseLat: 11.94,
    baseLng: 108.45,
    startDate: '2026-12-24',
    epsKm: 2.5,
    sectorDeg: 120,
    coreRadiusKm: 1.5,
    algorithm: ClusteringAlgorithm.CORRIDOR,
    spots: [
      {
        id: 'server-spot-1',
        tripId: 'server-trip',
        name: 'Điểm 1',
        lat: 11.95,
        lng: 108.46,
        category: 'cafe',
        notes: 'Ghi chú 1',
        openingHours: '07:00 – 22:00',
        manualClusterId: 'cluster-1',
        sortOrder: 1,
      },
      {
        id: 'server-spot-2',
        tripId: 'server-trip',
        name: 'Điểm 2',
        lat: 11.96,
        lng: 108.47,
        category: 'food',
        notes: null,
        openingHours: null,
        manualClusterId: null,
        sortOrder: 0,
      },
      {
        id: 'server-spot-3',
        tripId: 'server-trip',
        name: 'Điểm 3',
        lat: 11.97,
        lng: 108.48,
        category: 'landmark',
        sortOrder: 2,
      },
    ],
    clusterMeta: [
      {
        clusterKey: 'cluster-1',
        customName: 'Trung tâm',
        customOrder: ['server-spot-2', 'missing', 'server-spot-1', 'server-spot-2'],
        dayNumber: 2,
        startTime: '08:30',
      },
      {
        clusterKey: 'cluster-2',
        customName: '',
        customOrder: ['missing'],
        dayNumber: 99,
        startTime: '25:00',
      },
      {
        clusterKey: 'cluster-3',
        customName: 'Hồ',
        customOrder: [],
        dayNumber: null,
        startTime: null,
      },
    ],
    updatedAt: '2026-12-20T09:00:00.000Z',
    ...overrides,
  };
}

function seedCleanTripInStorage(trip: Trip): void {
  clearGuestStorage();
  const storage = (globalThis as { localStorage: Storage }).localStorage;
  storage.setItem(
    GUEST_STORAGE_KEY,
    JSON.stringify({ version: 1, initialized: true, trips: [trip], dirtyTripIds: [] }),
  );
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  clearGuestStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadGuestTrips (empty fresh state)', () => {
  it('fresh storage returns an empty guest store without marking anything dirty', () => {
    const trips = loadGuestTrips();

    expect(trips).toEqual([]);
    expect(countGuestTrips()).toBe(0);
    expect(countDirtyGuestTrips()).toBe(0);
    expect(getDirtyGuestTrips()).toEqual([]);
  });

  it('persists the empty initialized store to localStorage for the next load', () => {
    expect(loadGuestTrips()).toEqual([]);

    const raw = rawGuestStorage();
    expect(raw).not.toBeNull();
    const state = JSON.parse(raw ?? '{}') as {
      version: number;
      initialized: boolean;
      trips: Trip[];
      dirtyTripIds: string[];
    };
    expect(state).toEqual({ version: 1, initialized: true, trips: [], dirtyTripIds: [] });
  });

  it('deleting an explicitly seeded trip returns [] and does not resurrect Da Lat', async () => {
    const client = createGuestClient(makeRemoteClient());
    const seeded = await client.seedTemplate('dalat');

    await client.deleteTrip(seeded.id);
    await expect(client.listTrips()).resolves.toEqual([]);
    await expect(client.listTrips()).resolves.toEqual([]);
  });

  it('resets cleanly to an empty state when the stored JSON is corrupted', () => {
    const storage = (globalThis as { localStorage: Storage }).localStorage;
    storage.setItem(GUEST_STORAGE_KEY, '{not-json');

    expect(loadGuestTrips()).toEqual([]);
    expect(countDirtyGuestTrips()).toBe(0);
  });
});

describe('dirty tracking and cluster metadata', () => {
  it('marks the trip dirty when editing a spot, changing settings or a cluster', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.seedTemplate('dalat');
    expect(countDirtyGuestTrips()).toBe(1);

    // Reset to a clean (non-dirty) seeded state to verify dirty marking on edits.
    seedCleanTripInStorage(trip);
    expect(countDirtyGuestTrips()).toBe(0);

    await client.updateSettings(trip.id, { epsKm: 3 });
    expect(countDirtyGuestTrips()).toBe(1);

    const spot = await client.createSpot(trip.id, { name: 'Quán cà phê', lat: 11.9, lng: 108.4 });
    await client.updateSpot(trip.id, spot.id, { visited: true });
    expect(countDirtyGuestTrips()).toBe(1);

    await client.renameCluster(trip.id, 'cluster-1', 'Khu trung tâm');
    expect(countDirtyGuestTrips()).toBe(1);
  });

  it('rename and reorder preserve each sibling field and prune empty rows', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.seedTemplate('dalat');
    const tripId = trip.id;
    const spots = (await client.getTrip(tripId)).spots;
    const [a, b, c] = spots;

    await client.renameCluster(tripId, 'cluster-1', 'Trung tâm mới');
    const reordered = await client.reorderCluster(tripId, 'cluster-1', [b?.id ?? '', a?.id ?? '']);
    expect(reordered.customName).toBe('Trung tâm mới');
    expect(reordered.customOrder).toEqual([b?.id, a?.id]);

    await client.reorderCluster(tripId, 'cluster-2', [c?.id ?? '']);
    const renamed = await client.renameCluster(tripId, 'cluster-2', 'Trại Mát mới');
    expect(renamed.customName).toBe('Trại Mát mới');
    expect(renamed.customOrder).toEqual([c?.id]);

    const empty = await client.renameCluster(tripId, 'cluster-3', '   ');
    expect(empty.customName).toBe('');
    expect(empty.customOrder).toEqual([]);
    const after = await client.getTrip(tripId);
    expect(after.clusterMeta.find((meta) => meta.clusterKey === 'cluster-3')).toBeUndefined();
  });

  it('deleteSpot scrubs the removed id from customOrder and prunes empty rows', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.seedTemplate('dalat');
    const tripId = trip.id;
    const spots = (await client.getTrip(tripId)).spots;
    const [a, b] = spots;

    await client.reorderCluster(tripId, 'cluster-1', [a?.id ?? '', b?.id ?? '']);
    await client.deleteSpot(tripId, a?.id ?? '');

    const after = await client.getTrip(tripId);
    expect(after.spots.some((spot) => spot.id === a?.id)).toBe(false);
    const meta = after.clusterMeta.find((entry) => entry.clusterKey === 'cluster-1');
    expect(meta?.customOrder).toEqual([b?.id]);

    await client.reorderCluster(tripId, 'trung-tam', [b?.id ?? '']);
    await client.deleteSpot(tripId, b?.id ?? '');
    const pruned = await client.getTrip(tripId);
    expect(pruned.clusterMeta.find((entry) => entry.clusterKey === 'trung-tam')).toBeUndefined();
  });

  it('getTrip throws 404 for a missing trip', async () => {
    const client = createGuestClient(makeRemoteClient());
    await expect(client.getTrip('missing')).rejects.toMatchObject({
      status: 404,
      message: MessageCode.TRIP_NOT_FOUND,
    });
  });
});

describe('itinerary schedule and startDate', () => {
  it('updateClusterSchedule creates, merges and clears while preserving name and order', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.seedTemplate('dalat');
    const tripId = trip.id;
    const spots = (await client.getTrip(tripId)).spots;

    const created = await client.updateClusterSchedule(tripId, 'cluster-1', {
      dayNumber: 2,
      startTime: '08:30',
    });
    expect(created).toMatchObject({
      clusterKey: 'cluster-1',
      dayNumber: 2,
      startTime: '08:30',
    });

    await client.renameCluster(tripId, 'cluster-1', 'Trung tâm');
    await client.reorderCluster(tripId, 'cluster-1', [spots[1]?.id ?? '', spots[0]?.id ?? '']);

    const merged = await client.updateClusterSchedule(tripId, 'cluster-1', { startTime: '09:15' });
    expect(merged.dayNumber).toBe(2);
    expect(merged.startTime).toBe('09:15');
    expect(merged.customName).toBe('Trung tâm');
    expect(merged.customOrder).toEqual([spots[1]?.id, spots[0]?.id]);

    const clearedDay = await client.updateClusterSchedule(tripId, 'cluster-1', { dayNumber: null });
    expect(clearedDay).toMatchObject({ dayNumber: null, startTime: '09:15' });

    await expect(
      client.updateClusterSchedule(tripId, 'cluster-1', { dayNumber: 31 }),
    ).rejects.toMatchObject({ status: 400, message: MessageCode.VALIDATION_INVALID_INPUT });
    await expect(
      client.updateClusterSchedule(tripId, 'cluster-1', { startTime: '25:00' }),
    ).rejects.toMatchObject({ status: 400, message: MessageCode.VALIDATION_INVALID_INPUT });

    const preserved = (await client.getTrip(tripId)).clusterMeta.find(
      (meta) => meta.clusterKey === 'cluster-1',
    );
    expect(preserved).toMatchObject({ dayNumber: null, startTime: '09:15' });
  });

  it('removes the meta row when the schedule clears and no name or order remains', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.seedTemplate('dalat');
    const tripId = trip.id;

    await client.updateClusterSchedule(tripId, 'cluster-9', { dayNumber: 1 });
    expect(
      (await client.getTrip(tripId)).clusterMeta.find((meta) => meta.clusterKey === 'cluster-9'),
    ).toBeDefined();

    const cleared = await client.updateClusterSchedule(tripId, 'cluster-9', { dayNumber: null });
    expect(cleared).toMatchObject({
      customName: '',
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });
    expect(
      (await client.getTrip(tripId)).clusterMeta.find((meta) => meta.clusterKey === 'cluster-9'),
    ).toBeUndefined();
  });

  it('deleteSpot and reorderCluster([]) preserve dayNumber and startTime', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.seedTemplate('dalat');
    const tripId = trip.id;
    const spots = (await client.getTrip(tripId)).spots;
    const first = spots[0]?.id ?? '';
    const second = spots[1]?.id ?? '';

    await client.updateClusterSchedule(tripId, 'cluster-1', { dayNumber: 1, startTime: '08:00' });
    await client.reorderCluster(tripId, 'cluster-1', [first, second]);

    const clearedOrder = await client.reorderCluster(tripId, 'cluster-1', []);
    expect(clearedOrder).toMatchObject({ customOrder: [], dayNumber: 1, startTime: '08:00' });
    const afterReorder = (await client.getTrip(tripId)).clusterMeta.find(
      (entry) => entry.clusterKey === 'cluster-1',
    );
    expect(afterReorder).toMatchObject({ dayNumber: 1, startTime: '08:00' });

    await client.reorderCluster(tripId, 'cluster-1', [first, second]);
    await client.deleteSpot(tripId, first);
    const afterDelete = (await client.getTrip(tripId)).clusterMeta.find(
      (entry) => entry.clusterKey === 'cluster-1',
    );
    expect(afterDelete).toMatchObject({
      customOrder: [second],
      dayNumber: 1,
      startTime: '08:00',
    });
  });

  it('createTrip and updateTrip persist, sanitize and clear startDate', async () => {
    const client = createGuestClient(makeRemoteClient());
    const created = await client.createTrip({ title: 'Có ngày đi', startDate: '2026-12-20' });
    expect(created.startDate).toBe('2026-12-20');

    const updated = await client.updateTrip(created.id, { startDate: '2026-12-22' });
    expect(updated.startDate).toBe('2026-12-22');

    const invalid = await client.updateTrip(created.id, { startDate: '2026-02-30' });
    expect(invalid.startDate).toBeNull();

    await client.updateTrip(created.id, { startDate: '2026-12-24' });
    const cleared = await client.updateTrip(created.id, { startDate: null });
    expect(cleared.startDate).toBeNull();
  });

  it('exportTrip and importTrip round-trip startDate and cluster schedule', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.createTrip({ title: 'Xuất nhập lịch', startDate: '2026-12-20' });
    await client.updateClusterSchedule(trip.id, 'cluster-1', { dayNumber: 2, startTime: '08:30' });

    const exported = await client.exportTrip(trip.id, ExportFormat.JSON);
    const parsed = JSON.parse(exported.content) as {
      trip: {
        startDate: string | null;
        clusterMeta: Array<{
          clusterKey: string;
          dayNumber?: number | null;
          startTime?: string | null;
        }>;
      };
    };
    expect(parsed.trip.startDate).toBe('2026-12-20');
    expect(parsed.trip.clusterMeta[0]).toMatchObject({
      clusterKey: 'cluster-1',
      dayNumber: 2,
      startTime: '08:30',
    });

    const imported = await client.importTrip(parsed);
    expect(imported.startDate).toBe('2026-12-20');
    expect(imported.clusterMeta.find((meta) => meta.clusterKey === 'cluster-1')).toMatchObject({
      dayNumber: 2,
      startTime: '08:30',
    });
  });
});

describe('guest trip limit and title rules', () => {
  it('rejects createTrip, seedTemplate and importTrip at the limit', async () => {
    const client = createGuestClient(makeRemoteClient());
    await client.createTrip({ title: 'Chuyến 1' });
    await client.createTrip({ title: 'Chuyến 2' });
    await client.createTrip({ title: 'Chuyến 3' });

    await expect(client.createTrip({ title: 'Chuyến 4' })).rejects.toBeInstanceOf(GuestTripLimitError);
    await expect(client.seedTemplate('saigon')).rejects.toBeInstanceOf(GuestTripLimitError);
    await expect(client.importTrip({ trip: { title: 'Nhập khẩu' } })).rejects.toBeInstanceOf(
      GuestTripLimitError,
    );
    expect(GUEST_MAX_TRIPS).toBe(3);
  });

  it('exposes the limit on the GuestTripLimitError', async () => {
    const client = createGuestClient(makeRemoteClient());
    await client.createTrip({ title: 'A' });
    await client.createTrip({ title: 'B' });
    await client.createTrip({ title: 'C' });

    const error = await client.createTrip({ title: 'D' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GuestTripLimitError);
    expect((error as GuestTripLimitError).limit).toBe(3);
  });

  it('rejects a duplicate title case-insensitively', async () => {
    const client = createGuestClient(makeRemoteClient());
    await client.createTrip({ title: 'Chuyến đi' });

    await expect(client.createTrip({ title: '  chuyến ĐI ' })).rejects.toMatchObject({
      status: 409,
      message: MessageCode.TRIP_DUPLICATE_TITLE,
    });
  });

  it('auto-suffixes a duplicate title when seeding a template', async () => {
    const client = createGuestClient(makeRemoteClient());
    await client.seedTemplate('dalat');
    const second = await client.seedTemplate('dalat');

    expect(second.title).toBe('Đà Lạt 2N1Đ (2)');
  });

  it('throws 404 when seeding an unknown template', async () => {
    const client = createGuestClient(makeRemoteClient());
    await expect(
      client.seedTemplate('not-a-template' as SampleTripTemplateId),
    ).rejects.toMatchObject({ status: 404, message: MessageCode.TRIP_NOT_FOUND });
  });

  it('exports JSON and CSV in memory', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.seedTemplate('dalat');
    const tripId = trip.id;

    const json = await client.exportTrip(tripId, ExportFormat.JSON);
    expect(json.contentType).toContain('application/json');
    const parsed = JSON.parse(json.content) as { trip: { title: string } };
    expect(parsed.trip.title).toBe('Đà Lạt 2N1Đ');

    const csv = await client.exportTrip(tripId, ExportFormat.CSV);
    expect(csv.contentType).toContain('text/csv');
    expect(csv.content).toContain('spotId');
  });
});

describe('shared trip guest clone', () => {
  it('countGuestTrips reflects seeded and added guest trips', async () => {
    expect(countGuestTrips()).toBe(0);
    const client = createGuestClient(makeRemoteClient());
    await client.createTrip({ title: 'Chuyến mới' });
    expect(countGuestTrips()).toBe(1);
  });

  it('saveSharedTripAsGuest clones spots with fresh ids, remaps order and persists dirty', () => {
    expect(countGuestTrips()).toBe(0);

    const saved = saveSharedTripAsGuest(makeSharedTrip());

    expect(saved.userId).toBe('guest');
    expect(saved.title).toBe('Chuyến chia sẻ');
    expect(saved.shareToken).toBeNull();
    expect(saved.sharedAt).toBeNull();
    expect(saved.description).toBe('Lịch trình miễn phí');
    expect(saved.baseName).toBe('Khách sạn trung tâm');
    expect(saved.baseLat).toBe(11.94);
    expect(saved.baseLng).toBe(108.45);
    expect(saved.startDate).toBe('2026-12-24');
    expect(saved.epsKm).toBe(2.5);
    expect(saved.sectorDeg).toBe(120);
    expect(saved.coreRadiusKm).toBe(1.5);
    expect(saved.algorithm).toBe(ClusteringAlgorithm.CORRIDOR);
    expect(saved.createdAt).toBe(saved.updatedAt);

    expect(saved.spots.map((spot) => spot.name)).toEqual(['Điểm 2', 'Điểm 1', 'Điểm 3']);
    expect(new Set(saved.spots.map((spot) => spot.id)).size).toBe(3);
    expect(saved.spots.some((spot) => spot.id.startsWith('server'))).toBe(false);
    expect(saved.spots.every((spot) => spot.tripId === saved.id)).toBe(true);
    expect(saved.spots.every((spot) => spot.visited === false)).toBe(true);
    expect(saved.spots.map((spot) => spot.sortOrder)).toEqual([0, 1, 2]);

    const first = saved.spots[1];
    expect(first).toMatchObject({
      name: 'Điểm 1',
      category: 'cafe',
      notes: 'Ghi chú 1',
      openingHours: '07:00 – 22:00',
      manualClusterId: 'cluster-1',
    });
    const third = saved.spots[2];
    expect(third).toMatchObject({
      name: 'Điểm 3',
      notes: null,
      openingHours: null,
      manualClusterId: null,
    });

    expect(saved.clusterMeta).toHaveLength(2);
    expect(saved.clusterMeta[0]).toMatchObject({
      clusterKey: 'cluster-1',
      customName: 'Trung tâm',
      customOrder: [saved.spots[0]?.id, saved.spots[1]?.id],
      dayNumber: 2,
      startTime: '08:30',
    });
    expect(saved.clusterMeta[1]).toMatchObject({
      clusterKey: 'cluster-3',
      customName: 'Hồ',
      customOrder: [],
      dayNumber: null,
      startTime: null,
    });
    expect(saved.clusterMeta.some((meta) => meta.clusterKey === 'cluster-2')).toBe(false);

    expect(countGuestTrips()).toBe(1);
    expect(countDirtyGuestTrips()).toBe(1);
    expect(getDirtyGuestTrips().map((trip) => trip.id)).toEqual([saved.id]);
    expect(loadGuestTrips()[0]?.id).toBe(saved.id);
  });

  it('saveSharedTripAsGuest auto-suffixes a duplicate title', () => {
    const first = saveSharedTripAsGuest(makeSharedTrip());
    const second = saveSharedTripAsGuest(makeSharedTrip());

    expect(first.title).toBe('Chuyến chia sẻ');
    expect(second.title).toBe('Chuyến chia sẻ (2)');
    expect(countGuestTrips()).toBe(2);
  });

  it('saveSharedTripAsGuest throws GuestTripLimitError when at the limit', async () => {
    const client = createGuestClient(makeRemoteClient());
    await client.createTrip({ title: 'Chuyến 1' });
    await client.createTrip({ title: 'Chuyến 2' });
    await client.createTrip({ title: 'Chuyến 3' });
    expect(countGuestTrips()).toBe(3);

    expect(() => saveSharedTripAsGuest(makeSharedTrip())).toThrow(GuestTripLimitError);
    expect(countGuestTrips()).toBe(3);
  });

  it('guest client rejects updateTripShare with 401 AUTH_UNAUTHENTICATED', async () => {
    const remote = makeRemoteClient();
    const client = createGuestClient(remote);

    await expect(client.updateTripShare('trip-1', { enabled: true })).rejects.toMatchObject({
      status: 401,
      message: MessageCode.AUTH_UNAUTHENTICATED,
    });
    expect(vi.mocked(remote.updateTripShare)).not.toHaveBeenCalled();
  });
});

describe('spot isCustomName', () => {
  it('defaults isCustomName to false for seeded and imported spots and preserves it on shared clone', async () => {
    const client = createGuestClient(makeRemoteClient());
    const seeded = await client.seedTemplate('dalat');
    expect(seeded.spots.length).toBeGreaterThan(0);
    expect(seeded.spots.every((spot) => spot.isCustomName === false)).toBe(true);

    const shared = makeSharedTrip({
      spots: [
        {
          ...makeSharedTrip().spots[0]!,
          id: 'shared-custom',
          name: 'Custom pin',
          isCustomName: true,
        },
        {
          ...makeSharedTrip().spots[1]!,
          id: 'shared-map',
          name: 'Map place',
          isCustomName: false,
        },
      ],
    });
    const cloned = saveSharedTripAsGuest(shared);
    expect(cloned.spots.find((spot) => spot.name === 'Custom pin')?.isCustomName).toBe(true);
    expect(cloned.spots.find((spot) => spot.name === 'Map place')?.isCustomName).toBe(false);
  });

  it('creates and renames custom spots, rejects locked renames, and allows rename when location changes', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.seedTemplate('dalat');
    const tripId = trip.id;

    const custom = await client.createSpot(tripId, {
      name: 'My custom pin',
      lat: 11.9,
      lng: 108.4,
      isCustomName: true,
    });
    expect(custom.isCustomName).toBe(true);

    const renamedCustom = await client.updateSpot(tripId, custom.id, { name: 'Renamed pin' });
    expect(renamedCustom.name).toBe('Renamed pin');
    expect(renamedCustom.isCustomName).toBe(true);

    const locked = await client.createSpot(tripId, {
      name: 'Map place',
      lat: 11.91,
      lng: 108.41,
      isCustomName: false,
    });
    expect(locked.isCustomName).toBe(false);

    await expect(client.updateSpot(tripId, locked.id, { name: 'Hacked name' })).rejects.toMatchObject({
      status: 400,
      message: MessageCode.VALIDATION_INVALID_INPUT,
    });

    const renamedByMove = await client.updateSpot(tripId, locked.id, {
      name: 'Moved place',
      lat: 11.92,
    });
    expect(renamedByMove.name).toBe('Moved place');
    expect(renamedByMove.lat).toBe(11.92);
    expect(renamedByMove.isCustomName).toBe(false);

    const unlocked = await client.updateSpot(tripId, locked.id, {
      name: 'Now custom',
      isCustomName: true,
    });
    expect(unlocked.name).toBe('Now custom');
    expect(unlocked.isCustomName).toBe(true);
  });

  it('preserves isCustomName through import payload and migration', async () => {
    const remote = makeRemoteClient();
    const importTrip = vi.mocked(remote.importTrip);
    importTrip.mockResolvedValue({ id: 'imported-custom' } as Trip);

    const client = createGuestClient(remote);
    const trip = await client.createTrip({ title: 'Custom trip' });
    await client.createSpot(trip.id, { name: 'Pinned', lat: 1, lng: 2, isCustomName: true });
    await client.createSpot(trip.id, { name: 'Mapped', lat: 3, lng: 4, isCustomName: false });

    const result = await migrateGuestTrips(remote);
    expect(result.migratedCount).toBe(1);

    const payload = importTrip.mock.calls[0]?.[0] as {
      trip: { spots: Array<{ name: string; isCustomName?: boolean }> };
    };
    expect(payload.trip.spots.map((spot) => ({ name: spot.name, isCustomName: spot.isCustomName }))).toEqual([
      { name: 'Pinned', isCustomName: true },
      { name: 'Mapped', isCustomName: false },
    ]);
  });
});

describe('private mode fallback', () => {
  it('keeps working in memory when localStorage.setItem throws', async () => {
    const base = createMemoryStorage();
    const blocked: Storage = {
      ...base,
      setItem: () => {
        throw new Error('blocked');
      },
    };
    vi.stubGlobal('localStorage', blocked);

    expect(isGuestStorageAvailable()).toBe(false);

    const client = createGuestClient(makeRemoteClient());
    const trips = await client.listTrips();
    expect(trips).toHaveLength(0);

    const created = await client.createTrip({ title: 'Chuyến offline' });
    expect(created.title).toBe('Chuyến offline');
    await expect(client.listTrips()).resolves.toHaveLength(1);
  });
});

describe('migrateGuestTrips', () => {
  it('returns empty result and clears storage on empty fresh storage', async () => {
    const remote = makeRemoteClient();
    loadGuestTrips();

    const result = await migrateGuestTrips(remote);

    expect(result).toEqual({ migratedCount: 0, firstMigratedTripId: null, failedCount: 0 });
    expect(vi.mocked(remote.importTrip)).not.toHaveBeenCalled();
    expect(rawGuestStorage()).toBeNull();
  });

  it('skips a clean non-dirty trip and clears storage', async () => {
    const remote = makeRemoteClient();
    const client = createGuestClient(remote);
    const trip = await client.seedTemplate('dalat');
    seedCleanTripInStorage(trip);

    const result = await migrateGuestTrips(remote);

    expect(result).toEqual({ migratedCount: 0, firstMigratedTripId: null, failedCount: 0 });
    expect(vi.mocked(remote.importTrip)).not.toHaveBeenCalled();
    expect(rawGuestStorage()).toBeNull();
  });

  it('migrates dirty trips with clientId and customOrder, then clears storage', async () => {
    const remote = makeRemoteClient();
    const importTrip = vi.mocked(remote.importTrip);
    importTrip.mockResolvedValue({ id: 'imported-1' } as Trip);

    const client = createGuestClient(remote);
    const trip = await client.createTrip({ title: 'Chuyến của khách' });
    await client.createSpot(trip.id, { name: 'Điểm A', lat: 1, lng: 2 });
    const spots = (await client.getTrip(trip.id)).spots;
    await client.reorderCluster(trip.id, 'cluster-1', spots.map((spot) => spot.id));

    const result = await migrateGuestTrips(remote);

    expect(result.migratedCount).toBe(1);
    expect(result.firstMigratedTripId).toBe('imported-1');
    expect(result.failedCount).toBe(0);
    expect(importTrip).toHaveBeenCalledTimes(1);

    interface ImportedSpotPayload {
      clientId: string;
    }
    interface ImportedPayload {
      version: number;
      trip: {
        title: string;
        spots: ImportedSpotPayload[];
        clusterMeta: Array<{ customOrder: string[] }>;
      };
    }
    const payload = importTrip.mock.calls[0]?.[0] as ImportedPayload;
    expect(payload.version).toBe(1);
    expect(payload.trip.title).toBe('Chuyến của khách');
    expect(payload.trip.spots.map((spot) => spot.clientId)).toEqual(spots.map((spot) => spot.id));
    expect(payload.trip.clusterMeta[0]?.customOrder).toEqual(spots.map((spot) => spot.id));

    expect(rawGuestStorage()).toBeNull();
  });

  it('removes only migrated trips and retains failed ones on partial failure', async () => {
    const remote = makeRemoteClient();
    const importTrip = vi.mocked(remote.importTrip);
    importTrip
      .mockResolvedValueOnce({ id: 'ok-1' } as Trip)
      .mockRejectedValueOnce(new Error('network'));

    const client = createGuestClient(remote);
    await client.createTrip({ title: 'Chuyến 1' });
    await client.createTrip({ title: 'Chuyến 2' });

    const result = await migrateGuestTrips(remote);

    expect(result.migratedCount).toBe(1);
    expect(result.firstMigratedTripId).toBe('ok-1');
    expect(result.failedCount).toBe(1);

    const remaining = getDirtyGuestTrips();
    expect(remaining.map((trip) => trip.title)).toEqual(['Chuyến 1']);
    expect(rawGuestStorage()).not.toBeNull();
  });

  it('does not mark a clean non-dirty trip dirty on no-op updateSettings', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.seedTemplate('dalat');
    seedCleanTripInStorage(trip);

    const [demo] = await client.listTrips();
    expect(demo).toBeDefined();
    expect(countDirtyGuestTrips()).toBe(0);

    await client.updateSettings(demo!.id, {
      algorithm: demo!.algorithm,
      epsKm: demo!.epsKm,
      sectorDeg: demo!.sectorDeg,
      coreRadiusKm: demo!.coreRadiusKm,
    });

    expect(countDirtyGuestTrips()).toBe(0);
    expect(getDirtyGuestTrips()).toEqual([]);
  });

  it('sends startDate and cluster schedule in the import payload', async () => {
    const remote = makeRemoteClient();
    const importTrip = vi.mocked(remote.importTrip);
    importTrip.mockResolvedValue({ id: 'imported-sched' } as Trip);

    const client = createGuestClient(remote);
    const trip = await client.createTrip({ title: 'Chuyến có lịch', startDate: '2026-12-20' });
    await client.updateClusterSchedule(trip.id, 'cluster-1', { dayNumber: 2, startTime: '08:30' });

    const result = await migrateGuestTrips(remote);
    expect(result.migratedCount).toBe(1);

    interface ScheduledImportPayload {
      trip: {
        startDate: string | null;
        clusterMeta: Array<{
          clusterKey: string;
          dayNumber?: number | null;
          startTime?: string | null;
        }>;
      };
    }
    const payload = importTrip.mock.calls[0]?.[0] as ScheduledImportPayload;
    expect(payload.trip.startDate).toBe('2026-12-20');
    expect(payload.trip.clusterMeta[0]).toMatchObject({
      clusterKey: 'cluster-1',
      dayNumber: 2,
      startTime: '08:30',
    });
  });
});

describe('spot day assignments (batchAssignSpotDays)', () => {
  it('assigns spots with last-write-wins dedupe, persists, marks dirty and validates ids', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.createTrip({
      title: 'Batch days',
      spots: [
        { name: 'A', lat: 11.9, lng: 108.4 },
        { name: 'B', lat: 11.95, lng: 108.5 },
      ],
    });
    seedCleanTripInStorage(trip);
    const [a, b] = trip.spots;
    expect(a).toBeDefined();
    expect(b).toBeDefined();

    const updated = await client.batchAssignSpotDays(trip.id, {
      assignments: [
        { spotId: a!.id, dayNumber: 1 },
        { spotId: b!.id, dayNumber: 2 },
        { spotId: a!.id, dayNumber: 3 },
      ],
    });

    expect(updated.spots.find((spot) => spot.id === a!.id)?.dayNumber).toBe(3);
    expect(updated.spots.find((spot) => spot.id === b!.id)?.dayNumber).toBe(2);
    const persisted = await client.getTrip(trip.id);
    expect(persisted.spots.find((spot) => spot.id === a!.id)?.dayNumber).toBe(3);
    expect(countDirtyGuestTrips()).toBe(1);

    await expect(
      client.batchAssignSpotDays(trip.id, {
        assignments: [{ spotId: 'missing-spot', dayNumber: 1 }],
      }),
    ).rejects.toMatchObject({ status: 404, message: MessageCode.SPOT_NOT_FOUND });
    await expect(
      client.batchAssignSpotDays('missing-trip', { assignments: [] }),
    ).rejects.toMatchObject({ status: 404, message: MessageCode.TRIP_NOT_FOUND });
  });

  it('prunes day customOrder, clears legacy cluster days and upserts/prunes day start times', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.createTrip({
      title: 'Legacy schedule',
      spots: [
        { name: 'A', lat: 11.9, lng: 108.4 },
        { name: 'B', lat: 11.95, lng: 108.5 },
        { name: 'C', lat: 11.97, lng: 108.47 },
      ],
    });
    const [a, b, c] = trip.spots;
    expect(a && b && c).toBeTruthy();

    await client.updateClusterSchedule(trip.id, 'cluster-1', { dayNumber: 1, startTime: '08:00' });
    await client.reorderCluster(trip.id, 'cluster-1', [a!.id, b!.id]);
    await client.renameCluster(trip.id, 'cluster-1', 'Khu A');
    await client.updateClusterSchedule(trip.id, 'cluster-2', { dayNumber: 2 });
    await client.updateClusterSchedule(trip.id, 'cluster-3', { dayNumber: 3 });
    await client.reorderCluster(trip.id, 'day-1', [a!.id, b!.id]);
    await client.updateClusterSchedule(trip.id, 'day-1', { startTime: '07:30' });
    await client.reorderCluster(trip.id, 'day-2', [a!.id]);

    const updated = await client.batchAssignSpotDays(trip.id, {
      assignments: [
        { spotId: a!.id, dayNumber: 3 },
        { spotId: b!.id, dayNumber: 1 },
        { spotId: c!.id, dayNumber: 1 },
      ],
      clearLegacyClusterDays: true,
      dayStartTimes: [
        { dayNumber: 1, startTime: '08:30' },
        { dayNumber: 3, startTime: '10:00' },
        { dayNumber: 4, startTime: null },
      ],
    });

    expect(updated.spots.find((spot) => spot.id === a!.id)?.dayNumber).toBe(3);
    expect(updated.spots.find((spot) => spot.id === b!.id)?.dayNumber).toBe(1);
    expect(updated.spots.find((spot) => spot.id === c!.id)?.dayNumber).toBe(1);

    const dayOne = updated.clusterMeta.find((meta) => meta.clusterKey === 'day-1');
    expect(dayOne).toMatchObject({ customOrder: [b!.id], startTime: '08:30' });
    expect(updated.clusterMeta.find((meta) => meta.clusterKey === 'day-2')).toBeUndefined();
    expect(updated.clusterMeta.find((meta) => meta.clusterKey === 'day-3')).toMatchObject({
      startTime: '10:00',
    });
    expect(updated.clusterMeta.find((meta) => meta.clusterKey === 'day-4')).toBeUndefined();

    const legacyOne = updated.clusterMeta.find((meta) => meta.clusterKey === 'cluster-1');
    expect(legacyOne).toMatchObject({
      customName: 'Khu A',
      customOrder: [a!.id, b!.id],
      dayNumber: null,
    });
    expect(updated.clusterMeta.find((meta) => meta.clusterKey === 'cluster-2')).toBeUndefined();
    expect(updated.clusterMeta.find((meta) => meta.clusterKey === 'cluster-3')).toBeUndefined();
  });

  it('materializes legacy cluster days and start times through the shared helper payload', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.createTrip({
      title: 'Materialize legacy',
      spots: [
        { name: 'A', lat: 11.9, lng: 108.4 },
        { name: 'B', lat: 11.95, lng: 108.5 },
        { name: 'C', lat: 11.97, lng: 108.47 },
      ],
    });
    const [a, b, c] = trip.spots;
    expect(a && b && c).toBeTruthy();
    await client.updateSpot(trip.id, a!.id, { manualClusterId: 'cluster-1' });
    await client.updateSpot(trip.id, b!.id, { manualClusterId: 'cluster-1' });
    await client.updateSpot(trip.id, c!.id, { manualClusterId: 'cluster-2' });
    const rawLegacy = await client.updateClusterSchedule(trip.id, 'cluster-1', {
      dayNumber: 2,
      startTime: '09:00',
    });
    expect(rawLegacy.dayNumber).toBe(2);
    await client.reorderCluster(trip.id, 'cluster-1', [a!.id, b!.id]);
    await client.renameCluster(trip.id, 'cluster-1', 'Khu B');
    await client.updateClusterSchedule(trip.id, 'cluster-2', {
      dayNumber: 1,
      startTime: '07:45',
    });
    const stored = await client.getTrip(trip.id);
    const legacyPayload = buildLegacyMaterializePayload(stored);
    expect(legacyPayload).not.toBeNull();
    expect(legacyPayload?.clearLegacyClusterDays).toBe(true);
    expect(legacyPayload?.dayStartTimes).toEqual([
      { dayNumber: 1, startTime: '07:45' },
      { dayNumber: 2, startTime: '09:00' },
    ]);
    expect(legacyPayload?.assignments).toHaveLength(3);

    const materialized = await client.batchAssignSpotDays(
      trip.id,
      legacyPayload!,
    );
    expect(materialized.spots.find((spot) => spot.id === a!.id)?.dayNumber).toBe(2);
    expect(materialized.spots.find((spot) => spot.id === b!.id)?.dayNumber).toBe(2);
    expect(materialized.spots.find((spot) => spot.id === c!.id)?.dayNumber).toBe(1);
    expect(materialized.clusterMeta.find((meta) => meta.clusterKey === 'day-1')).toMatchObject({
      startTime: '07:45',
    });
    expect(materialized.clusterMeta.find((meta) => meta.clusterKey === 'day-2')).toMatchObject({
      startTime: '09:00',
    });
    expect(materialized.clusterMeta.find((meta) => meta.clusterKey === 'cluster-1')).toMatchObject({
      customName: 'Khu B',
      dayNumber: null,
    });
    expect(materialized.clusterMeta.find((meta) => meta.clusterKey === 'cluster-2')).toMatchObject({
      dayNumber: null,
      startTime: '07:45',
    });
    expect(buildLegacyMaterializePayload(materialized)).toBeNull();
  });
});

describe('deleteTripDay', () => {
  it('clears the deleted day, shifts later days down and prunes legacy schedule rows', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.createTrip({
      title: 'Delete day',
      spots: [
        { name: 'A', lat: 11.9, lng: 108.4 },
        { name: 'B', lat: 11.95, lng: 108.5 },
        { name: 'C', lat: 11.97, lng: 108.47 },
        { name: 'D', lat: 11.99, lng: 108.49 },
      ],
    });
    const [a, b, c, d] = trip.spots;
    expect(a && b && c && d).toBeTruthy();

    await client.batchAssignSpotDays(trip.id, {
      assignments: [
        { spotId: a!.id, dayNumber: 1 },
        { spotId: b!.id, dayNumber: 2 },
        { spotId: c!.id, dayNumber: 3 },
        { spotId: d!.id, dayNumber: 3 },
      ],
    });
    await client.updateClusterSchedule(trip.id, 'day-1', { startTime: '08:00' });
    await client.updateClusterSchedule(trip.id, 'day-2', { startTime: '09:00' });
    await client.updateClusterSchedule(trip.id, 'day-3', { startTime: '10:00' });
    await client.updateClusterSchedule(trip.id, 'cluster-1', { dayNumber: 2 });
    await client.updateClusterSchedule(trip.id, 'cluster-2', { dayNumber: 3 });
    await client.updateClusterSchedule(trip.id, 'cluster-3', { dayNumber: 1 });
    await client.renameCluster(trip.id, 'cluster-3', 'Keep');

    const before = await client.getTrip(trip.id);
    seedCleanTripInStorage(before);
    const after = await client.deleteTripDay(trip.id, 2);

    expect(after.spots.find((spot) => spot.id === a!.id)?.dayNumber).toBe(1);
    expect(after.spots.find((spot) => spot.id === b!.id)?.dayNumber).toBeNull();
    expect(after.spots.find((spot) => spot.id === c!.id)?.dayNumber).toBe(2);
    expect(after.spots.find((spot) => spot.id === d!.id)?.dayNumber).toBe(2);

    expect(after.clusterMeta.find((meta) => meta.clusterKey === 'day-1')).toMatchObject({
      startTime: '08:00',
    });
    expect(after.clusterMeta.find((meta) => meta.clusterKey === 'day-2')).toMatchObject({
      startTime: '10:00',
    });
    expect(after.clusterMeta.find((meta) => meta.clusterKey === 'day-3')).toBeUndefined();
    expect(after.clusterMeta.find((meta) => meta.clusterKey === 'cluster-1')).toBeUndefined();
    expect(after.clusterMeta.find((meta) => meta.clusterKey === 'cluster-2')).toMatchObject({
      dayNumber: 2,
    });
    expect(after.clusterMeta.find((meta) => meta.clusterKey === 'cluster-3')).toMatchObject({
      customName: 'Keep',
      dayNumber: 1,
    });
    expect(countDirtyGuestTrips()).toBe(1);

    await expect(client.deleteTripDay(trip.id, 0)).rejects.toMatchObject({
      status: 400,
      message: MessageCode.VALIDATION_INVALID_INPUT,
    });
    await expect(client.deleteTripDay(trip.id, 31)).rejects.toMatchObject({
      status: 400,
      message: MessageCode.VALIDATION_INVALID_INPUT,
    });
  });
});

describe('spot dayNumber persistence', () => {
  it('preserves and sanitizes dayNumber on create, update, import/export and shared clone', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.createTrip({
      title: 'Persist days',
      spots: [
        { name: 'A', lat: 11.9, lng: 108.4, dayNumber: 2 },
        { name: 'B', lat: 11.95, lng: 108.5, dayNumber: 99 },
      ],
    });
    expect(trip.spots.find((spot) => spot.name === 'A')?.dayNumber).toBe(2);
    expect(trip.spots.find((spot) => spot.name === 'B')?.dayNumber).toBeNull();

    const created = await client.createSpot(trip.id, {
      name: 'C',
      lat: 11.97,
      lng: 108.47,
      dayNumber: 3,
    });
    expect(created.dayNumber).toBe(3);
    const moved = await client.updateSpot(trip.id, created.id, { dayNumber: 1 });
    expect(moved.dayNumber).toBe(1);
    const cleared = await client.updateSpot(trip.id, created.id, { dayNumber: null });
    expect(cleared.dayNumber).toBeNull();

    await client.updateClusterSchedule(trip.id, 'day-1', { startTime: '08:00' });
    const exported = await client.exportTrip(trip.id, ExportFormat.JSON);
    const csv = await client.exportTrip(trip.id, ExportFormat.CSV);
    expect(csv.content).toContain('dayNumber');
    const imported = await client.importTrip(JSON.parse(exported.content) as unknown);
    expect(imported.spots.find((spot) => spot.name === 'A')?.dayNumber).toBe(2);
    expect(imported.clusterMeta.find((meta) => meta.clusterKey === 'day-1')).toMatchObject({
      startTime: '08:00',
    });

    const shared = makeSharedTrip({
      spots: makeSharedTrip().spots.map((spot, index) => ({
        ...spot,
        dayNumber: index === 0 ? 2 : null,
      })),
    });
    const cloned = saveSharedTripAsGuest(shared);
    expect(cloned.spots.find((spot) => spot.name === 'Điểm 1')?.dayNumber).toBe(2);
    expect(cloned.spots.find((spot) => spot.name === 'Điểm 2')?.dayNumber).toBeNull();
  });

  it('rejects reserved day cluster keys in manualClusterId on createSpot and updateSpot', async () => {
    const client = createGuestClient(makeRemoteClient());
    const trip = await client.createTrip({ title: 'Reserved keys' });
    const spot = await client.createSpot(trip.id, { name: 'A', lat: 11.9, lng: 108.4 });

    await expect(
      client.createSpot(trip.id, {
        name: 'Bad',
        lat: 11.95,
        lng: 108.5,
        manualClusterId: 'day-1',
      }),
    ).rejects.toMatchObject({ status: 400, message: MessageCode.VALIDATION_INVALID_INPUT });
    await expect(
      client.updateSpot(trip.id, spot.id, { manualClusterId: ' day-unscheduled ' }),
    ).rejects.toMatchObject({ status: 400, message: MessageCode.VALIDATION_INVALID_INPUT });
  });

  it('includes spot dayNumber and day cluster metadata in the migration payload', async () => {
    const remote = makeRemoteClient();
    const importTrip = vi.mocked(remote.importTrip);
    importTrip.mockResolvedValue({ id: 'imported-days' } as Trip);
    const client = createGuestClient(remote);
    const trip = await client.createTrip({
      title: 'Migrate day data',
      spots: [{ name: 'A', lat: 11.9, lng: 108.4 }],
    });
    const [spot] = trip.spots;
    expect(spot).toBeDefined();
    await client.batchAssignSpotDays(trip.id, {
      assignments: [{ spotId: spot!.id, dayNumber: 2 }],
      dayStartTimes: [{ dayNumber: 2, startTime: '08:00' }],
    });

    const result = await migrateGuestTrips(remote);
    expect(result.migratedCount).toBe(1);

    interface DayImportPayload {
      trip: {
        spots: Array<{ name: string; dayNumber?: number | null }>;
        clusterMeta: Array<{
          clusterKey: string;
          dayNumber?: number | null;
          startTime?: string | null;
        }>;
      };
    }
    const payload = importTrip.mock.calls[0]?.[0] as DayImportPayload;
    expect(payload.trip.spots[0]?.dayNumber).toBe(2);
    expect(payload.trip.clusterMeta.find((meta) => meta.clusterKey === 'day-2')).toMatchObject({
      startTime: '08:00',
    });
  });
});
