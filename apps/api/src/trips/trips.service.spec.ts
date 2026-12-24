import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ClusteringAlgorithm, ExportFormat, MessageCode } from '@travel-planner/shared';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ImportTripDto } from './dto/trip.dto.js';
import { UTF8_BOM } from './trip-export.js';
import { slugify, TripsService } from './trips.service.js';

const USER = { id: 'user-1', email: 'a@example.com' };
const NOW = new Date('2026-01-01T00:00:00.000Z');

function sampleTrip(overrides?: Record<string, unknown>) {
  return {
    id: 'trip-1',
    userId: USER.id,
    title: 'Đà Lạt 2N1Đ',
    description: 'Trip note',
    baseName: 'Khách sạn: Chợ Đà Lạt',
    baseLat: 11.9404,
    baseLng: 108.4419,
    epsKm: 2.5,
    sectorDeg: 30,
    coreRadiusKm: 1.5,
    algorithm: 'dbscan',
    shareToken: null,
    sharedAt: null,
    spots: [
      {
        id: 'spot-1',
        tripId: 'trip-1',
        name: 'Chợ Đà Lạt',
        lat: 11.9428,
        lng: 108.4374,
        category: 'shopping',
        notes: 'Ăn sáng, mua đặc sản',
        visited: true,
        sortOrder: 0,
        manualClusterId: 'trung-tam',
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    clusterMeta: [{ clusterKey: 'trung-tam', customName: 'Trung tâm' }],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function sharedTripRecord(overrides?: Record<string, unknown>) {
  return {
    ...sampleTrip(),
    shareToken: 'ValidToken_12345',
    sharedAt: new Date('2026-01-02T00:00:00.000Z'),
    spots: [
      {
        id: 'spot-1',
        tripId: 'trip-1',
        name: 'Chợ Đà Lạt',
        lat: 11.9428,
        lng: 108.4374,
        category: 'shopping',
        notes: 'Ăn sáng',
        openingHours: '06:00 – 22:00',
        visited: true,
        sortOrder: 0,
        manualClusterId: 'trung-tam',
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    clusterMeta: [
      {
        id: 'meta-1',
        tripId: 'trip-1',
        clusterKey: 'trung-tam',
        customName: 'Trung tâm',
        customOrder: ['spot-1'],
        dayNumber: 1,
        startTime: '08:00',
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    user: { displayName: '  User A  ', email: 'a@example.com' },
    ...overrides,
  };
}

function createTripsService() {
  const tx = {
    trip: {
      create: vi.fn().mockResolvedValue({ id: 'trip-new' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(sampleTrip({ id: 'trip-new' })),
    },
    spot: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    clusterMeta: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    trip: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };

  return {
    service: new TripsService(prisma as unknown as PrismaService),
    prisma,
    tx,
  };
}

describe('TripsService', () => {
  it('slugifies Vietnamese titles safely', () => {
    expect(slugify('Đà Lạt 3N2Đ!')).toBe('da-lat-3n2d');
    expect(slugify('   ')).toBe('trip');
  });

  it('throws 404 when accessing another user trip', async () => {
    const { service, prisma } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue(null);

    await expect(service.get(USER, 'trip-other')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('exports CSV with UTF-8 BOM and visited column', async () => {
    const { service, prisma } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue(sampleTrip());

    const exported = await service.export(USER, 'trip-1', ExportFormat.CSV);

    expect(exported.contentType).toBe('text/csv; charset=utf-8');
    expect(exported.filename).toBe('da-lat-2n1d.csv');
    expect(exported.body.startsWith(UTF8_BOM)).toBe(true);
    expect(exported.body).toContain('spotId,name,category,lat,lng,manualClusterId,visited,sortOrder,notes');
    expect(exported.body).toContain('trung-tam,true,0,"Ăn sáng, mua đặc sản"');
  });

  it('exports JSON including baseName and visited and imports flat fields', async () => {
    const { service, prisma, tx } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue(sampleTrip());

    const exported = await service.export(USER, 'trip-1', ExportFormat.JSON);
    const parsed = JSON.parse(exported.body) as {
      version: number;
      trip: Record<string, unknown>;
    };
    expect(parsed.version).toBe(1);
    expect(parsed.trip.baseName).toBe('Khách sạn: Chợ Đà Lạt');
    expect(parsed.trip.baseLat).toBe(11.9404);

    await service.import(USER, {
      version: 1,
      trip: {
        title: 'Imported',
        baseName: 'Base A',
        baseLat: 11.95,
        baseLng: 108.45,
        epsKm: 3.5,
        sectorDeg: 45,
        coreRadiusKm: 1.2,
        algorithm: ClusteringAlgorithm.CORRIDOR,
        spots: [
          {
            name: 'Spot A',
            lat: 11.96,
            lng: 108.46,
            visited: true,
            manualClusterId: 'cluster-2',
          },
        ],
        clusterMeta: [{ clusterKey: 'c1', customName: 'Cụm 1' }],
      },
    });

    expect(tx.trip.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        baseName: 'Base A',
        baseLat: 11.95,
        baseLng: 108.45,
        epsKm: 3.5,
        sectorDeg: 45,
        coreRadiusKm: 1.2,
        algorithm: ClusteringAlgorithm.CORRIDOR,
      }),
    });
    expect(tx.spot.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          name: 'Spot A',
          visited: true,
          manualClusterId: 'cluster-2',
        }),
      ],
    });
  });

  it('remaps import clientId into clusterMeta customOrder and preserves spot fields', async () => {
    const { service, tx } = createTripsService();

    await service.import(USER, {
      version: 1,
      trip: {
        title: 'Imported with order',
        spots: [
          {
            name: 'Spot A',
            lat: 11.96,
            lng: 108.46,
            clientId: 'c-a',
            openingHours: '07:00 – 22:00',
            visited: true,
            manualClusterId: 'cluster-1',
          },
          { name: 'Spot B', lat: 11.97, lng: 108.47, clientId: 'c-b', openingHours: '24/7' },
          { name: 'Spot C', lat: 11.98, lng: 108.48, clientId: 'c-c' },
        ],
        clusterMeta: [
          {
            clusterKey: 'c1',
            customName: 'Cụm 1',
            customOrder: ['c-a', 'c-b', 'unknown-id', 'c-a', 'c-c'],
          },
        ],
      },
    });

    const spotCall = tx.spot.createMany.mock.calls[0]?.[0] as {
      data: Array<{
        id: string;
        openingHours: string | null;
        visited: boolean;
        manualClusterId: string | null;
      }>;
    };
    expect(spotCall.data).toHaveLength(3);
    expect(spotCall.data[0]).toEqual(
      expect.objectContaining({
        openingHours: '07:00 – 22:00',
        visited: true,
        manualClusterId: 'cluster-1',
      }),
    );
    expect(spotCall.data[1]).toEqual(expect.objectContaining({ openingHours: '24/7' }));

    const metaCall = tx.clusterMeta.createMany.mock.calls[0]?.[0] as {
      data: Array<{
        clusterKey: string;
        customName: string;
        customOrder: string[];
        dayNumber: number | null;
        startTime: string | null;
      }>;
    };
    expect(metaCall.data).toEqual([
      {
        tripId: 'trip-new',
        clusterKey: 'c1',
        customName: 'Cụm 1',
        customOrder: [spotCall.data[0]!.id, spotCall.data[1]!.id, spotCall.data[2]!.id],
        dayNumber: null,
        startTime: null,
      },
    ]);
  });

  it('seeds Da Lat demo trip with 8 spots and 3 clusters in a transaction', async () => {
    const { service, tx } = createTripsService();
    await service.seedDalat(USER, {});

    expect(tx.trip.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: USER.id,
        baseName: 'Khách sạn: Chợ Đà Lạt',
      }),
    });
    const spotCall = tx.spot.createMany.mock.calls[0]?.[0] as { data: unknown[] };
    const metaCall = tx.clusterMeta.createMany.mock.calls[0]?.[0] as { data: unknown[] };
    expect(spotCall.data).toHaveLength(8);
    expect(metaCall.data).toHaveLength(3);
  });

  it('seeds Da Lat spots without manual cluster pins', async () => {
    const { service, tx } = createTripsService();
    await service.seedDalat(USER, {});

    const spotCall = tx.spot.createMany.mock.calls[0]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    for (const spot of spotCall.data) {
      expect(spot).not.toHaveProperty('manualClusterId');
    }
    const metaCall = tx.clusterMeta.createMany.mock.calls[0]?.[0] as {
      data: Array<{ clusterKey: string }>;
    };
    expect(metaCall.data.map((entry) => entry.clusterKey)).toEqual([
      'cluster-1',
      'cluster-2',
      'cluster-3',
    ]);
  });

  it('seeds a Saigon template with opening hours and clusters', async () => {
    const { service, tx } = createTripsService();
    await service.seedTemplate(USER, 'saigon', {});

    expect(tx.trip.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: USER.id,
        baseName: 'Khách sạn: Quận 1 (Chợ Bến Thành)',
        baseLat: 10.7725,
        baseLng: 106.698,
        epsKm: 2.2,
        algorithm: ClusteringAlgorithm.DBSCAN,
      }),
    });

    const spotCall = tx.spot.createMany.mock.calls[0]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    expect(spotCall.data).toHaveLength(8);
    expect(spotCall.data[0]).toEqual(
      expect.objectContaining({
        name: 'Chợ Bến Thành',
        openingHours: '06:00 – 22:00',
      }),
    );
    for (const spot of spotCall.data) {
      expect(spot).not.toHaveProperty('manualClusterId');
    }

    const metaCall = tx.clusterMeta.createMany.mock.calls[0]?.[0] as {
      data: Array<{ clusterKey: string; customName: string }>;
    };
    expect(metaCall.data).toHaveLength(3);
    expect(metaCall.data.map((entry) => entry.clusterKey)).toEqual([
      'cluster-1',
      'cluster-2',
      'cluster-3',
    ]);
    expect(metaCall.data.map((entry) => entry.customName)).toEqual([
      'Quận 1',
      'Chợ Lớn',
      'Thảo Điền',
    ]);
  });

  it('throws 404 when seeding an unknown template', async () => {
    const { service } = createTripsService();
    await expect(service.seedTemplate(USER, 'invalid')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects creating a trip with a duplicate title', async () => {
    const { service, prisma } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue({ id: 'trip-existing' });

    await expect(
      service.create(USER, { title: 'Đà Lạt 2N1Đ' }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(service.create(USER, { title: '  Đà Lạt 2N1Đ  ' })).rejects.toThrow(
      MessageCode.TRIP_DUPLICATE_TITLE,
    );
  });

  it('rejects renaming a trip to a title used by another trip', async () => {
    const { service, prisma } = createTripsService();
    prisma.trip.findFirst
      .mockResolvedValueOnce(sampleTrip())
      .mockResolvedValueOnce({ id: 'trip-other' });

    await expect(
      service.update(USER, 'trip-1', { title: 'Đà Lạt 2N1Đ' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('creates a trip together with its spots atomically', async () => {
    const { service, tx } = createTripsService();

    await service.create(USER, {
      title: 'Trip with spots',
      spots: [
        { name: 'Spot A', lat: 11.96, lng: 108.46 },
        { name: 'Spot B', lat: 11.97, lng: 108.47, category: 'food', visited: true },
      ],
    });

    const spotCall = tx.spot.createMany.mock.calls[0]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    expect(spotCall.data).toHaveLength(2);
    expect(spotCall.data[0]).toEqual(
      expect.objectContaining({ name: 'Spot A', tripId: 'trip-new', sortOrder: 0 }),
    );
    expect(spotCall.data[1]).toEqual(
      expect.objectContaining({
        name: 'Spot B',
        tripId: 'trip-new',
        category: 'food',
        visited: true,
        sortOrder: 1,
      }),
    );
  });

  it('auto-numbers seeded and imported trip titles', async () => {
    const { service, prisma, tx } = createTripsService();
    prisma.trip.findMany
      .mockResolvedValueOnce([{ title: 'Đà Lạt 2N1Đ' }])
      .mockResolvedValueOnce([{ title: 'Đà Lạt 3N2Đ' }]);

    await service.seedDalat(USER, {});
    expect(tx.trip.create).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({ title: 'Đà Lạt 2N1Đ (2)' }),
    });

    await service.import(USER, { version: 1, trip: { title: 'Đà Lạt 3N2Đ' } });
    expect(tx.trip.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({ title: 'Đà Lạt 3N2Đ (2)' }),
    });
  });

  it('normalizes startDate on create and update, and clears it with null', async () => {
    const { service, prisma, tx } = createTripsService();

    await service.create(USER, { title: 'Trip có ngày', startDate: ' 2026-12-20 ' });
    expect(tx.trip.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ startDate: '2026-12-20' }),
    });

    await service.create(USER, { title: 'Trip không ngày' });
    expect(tx.trip.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ startDate: null }),
    });

    prisma.trip.findFirst.mockResolvedValue(sampleTrip({ startDate: '2026-12-20' }));
    prisma.trip.update.mockResolvedValue(sampleTrip({ startDate: '2026-12-21' }));
    const updated = await service.update(USER, 'trip-1', { startDate: '2026-12-21' });
    expect(prisma.trip.update).toHaveBeenLastCalledWith({
      where: { id: 'trip-1' },
      data: { startDate: '2026-12-21' },
      include: { spots: true, clusterMeta: true },
    });
    expect(updated.startDate).toBe('2026-12-21');

    prisma.trip.findFirst.mockResolvedValue(sampleTrip({ startDate: '2026-12-21' }));
    prisma.trip.update.mockResolvedValue(sampleTrip({ startDate: null }));
    const cleared = await service.update(USER, 'trip-1', { startDate: null });
    expect(prisma.trip.update).toHaveBeenLastCalledWith({
      where: { id: 'trip-1' },
      data: { startDate: null },
      include: { spots: true, clusterMeta: true },
    });
    expect(cleared.startDate).toBeNull();
  });

  it('rejects invalid calendar dates on create and update with BadRequestException', async () => {
    const { service, prisma, tx } = createTripsService();

    await expect(
      service.create(USER, { title: 'Sai ngày', startDate: '2026-02-30' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.trip.create).not.toHaveBeenCalled();

    prisma.trip.findFirst.mockResolvedValue(sampleTrip());
    await expect(
      service.update(USER, 'trip-1', { startDate: '2026-02-30' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.trip.update).not.toHaveBeenCalled();
  });

  it('exports startDate and schedule-only cluster meta rows', async () => {
    const { service, prisma } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue(
      sampleTrip({
        startDate: '2026-12-20',
        clusterMeta: [
          {
            clusterKey: 'c1',
            customName: 'Ngày 1',
            customOrder: [],
            dayNumber: 1,
            startTime: '08:00',
          },
          {
            clusterKey: 'c2',
            customName: '',
            customOrder: [],
            dayNumber: 2,
            startTime: '09:30',
          },
        ],
      }),
    );

    const exported = await service.export(USER, 'trip-1', ExportFormat.JSON);
    const parsed = JSON.parse(exported.body) as {
      version: 1;
      trip: { startDate: string | null; clusterMeta: Array<Record<string, unknown>> };
    };

    expect(parsed.trip.startDate).toBe('2026-12-20');
    expect(parsed.trip.clusterMeta).toEqual([
      {
        clusterKey: 'c1',
        customName: 'Ngày 1',
        customOrder: [],
        dayNumber: 1,
        startTime: '08:00',
      },
      {
        clusterKey: 'c2',
        customName: '',
        customOrder: [],
        dayNumber: 2,
        startTime: '09:30',
      },
    ]);
  });

  it('round-trips startDate and schedule-only cluster meta through export and import', async () => {
    const { service, prisma, tx } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue(
      sampleTrip({
        startDate: '2026-12-20',
        spots: [
          {
            id: 'spot-1',
            tripId: 'trip-1',
            name: 'Chợ Đà Lạt',
            lat: 11.9428,
            lng: 108.4374,
            category: 'shopping',
            notes: null,
            openingHours: null,
            visited: false,
            sortOrder: 0,
            manualClusterId: 'cluster-1',
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        clusterMeta: [
          {
            clusterKey: 'c1',
            customName: '',
            customOrder: [],
            dayNumber: 2,
            startTime: '08:30',
          },
        ],
      }),
    );

    const exported = await service.export(USER, 'trip-1', ExportFormat.JSON);
    const parsed = JSON.parse(exported.body) as { version: 1; trip: ImportTripDto['trip'] };
    await service.import(USER, { version: parsed.version, trip: parsed.trip });

    expect(tx.trip.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ startDate: '2026-12-20' }),
    });
    const metaCall = tx.clusterMeta.createMany.mock.calls[0]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    expect(metaCall.data).toEqual([
      {
        tripId: 'trip-new',
        clusterKey: 'c1',
        customName: '',
        customOrder: [],
        dayNumber: 2,
        startTime: '08:30',
      },
    ]);
  });

  it('imports valid schedule rows and omits invalid-only schedule rows', async () => {
    const { service, tx } = createTripsService();

    await service.import(USER, {
      version: 1,
      trip: {
        title: 'Scheduled import',
        startDate: '2026-12-20',
        clusterMeta: [
          { clusterKey: 'day-time', dayNumber: 2, startTime: '08:30' },
          { clusterKey: 'day-only', dayNumber: 3, startTime: '25:00' },
          { clusterKey: 'invalid-only', dayNumber: 31, startTime: 'bad' },
        ],
      },
    });

    expect(tx.trip.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ startDate: '2026-12-20' }),
    });
    const metaCall = tx.clusterMeta.createMany.mock.calls[0]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    expect(metaCall.data).toEqual([
      {
        tripId: 'trip-new',
        clusterKey: 'day-time',
        customName: '',
        customOrder: [],
        dayNumber: 2,
        startTime: '08:30',
      },
      {
        tripId: 'trip-new',
        clusterKey: 'day-only',
        customName: '',
        customOrder: [],
        dayNumber: 3,
        startTime: null,
      },
    ]);
  });

  it('batchAssignSpotDays assigns spots, prunes day clusters, clears legacy days, and upserts start times', async () => {
    const { service, prisma, tx } = createTripsService();
    const spots = [
      {
        id: 'spot-1',
        tripId: 'trip-1',
        name: 'Spot 1',
        lat: 11.94,
        lng: 108.44,
        category: 'cafe',
        notes: null,
        openingHours: null,
        isCustomName: false,
        visited: false,
        sortOrder: 0,
        manualClusterId: null,
        dayNumber: 1,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'spot-2',
        tripId: 'trip-1',
        name: 'Spot 2',
        lat: 11.95,
        lng: 108.45,
        category: 'cafe',
        notes: null,
        openingHours: null,
        isCustomName: false,
        visited: false,
        sortOrder: 1,
        manualClusterId: null,
        dayNumber: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'spot-3',
        tripId: 'trip-1',
        name: 'Spot 3',
        lat: 11.96,
        lng: 108.46,
        category: 'cafe',
        notes: null,
        openingHours: null,
        isCustomName: false,
        visited: false,
        sortOrder: 2,
        manualClusterId: null,
        dayNumber: 2,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];
    prisma.trip.findFirst.mockResolvedValue(
      sampleTrip({
        spots,
        clusterMeta: [
          {
            id: 'meta-day2',
            tripId: 'trip-1',
            clusterKey: 'day-2',
            customName: '',
            customOrder: ['spot-3', 'spot-2'],
            dayNumber: null,
            startTime: '08:00',
          },
          {
            id: 'meta-legacy-empty',
            tripId: 'trip-1',
            clusterKey: 'legacy-empty',
            customName: '',
            customOrder: [],
            dayNumber: 2,
            startTime: null,
          },
          {
            id: 'meta-legacy-named',
            tripId: 'trip-1',
            clusterKey: 'legacy-named',
            customName: 'Old cluster',
            customOrder: [],
            dayNumber: 2,
            startTime: null,
          },
        ],
      }),
    );
    tx.clusterMeta.findUnique.mockResolvedValue(null);

    await service.batchAssignSpotDays(USER, 'trip-1', {
      assignments: [
        { spotId: 'spot-1', dayNumber: 2 },
        { spotId: 'spot-1', dayNumber: 3 },
        { spotId: 'spot-2', dayNumber: 3 },
        { spotId: 'spot-3', dayNumber: 3 },
      ],
      clearLegacyClusterDays: true,
      dayStartTimes: [{ dayNumber: 3, startTime: '09:00' }],
    });

    expect(tx.spot.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.spot.updateMany).toHaveBeenCalledWith({
      where: { tripId: 'trip-1', id: { in: ['spot-1', 'spot-2', 'spot-3'] } },
      data: { dayNumber: 3 },
    });

    expect(tx.clusterMeta.update).toHaveBeenCalledWith({
      where: { id: 'meta-day2' },
      data: { customOrder: [] },
    });
    expect(tx.clusterMeta.delete).toHaveBeenCalledWith({
      where: { id: 'meta-legacy-empty' },
    });
    expect(tx.clusterMeta.update).toHaveBeenCalledWith({
      where: { id: 'meta-legacy-named' },
      data: { dayNumber: null },
    });
    expect(tx.clusterMeta.upsert).toHaveBeenCalledWith({
      where: { tripId_clusterKey: { tripId: 'trip-1', clusterKey: 'day-3' } },
      create: { tripId: 'trip-1', clusterKey: 'day-3', startTime: '09:00' },
      update: { startTime: '09:00' },
    });
  });

  it('batchAssignSpotDays throws 404 SPOT_NOT_FOUND for unknown or cross-trip spot ids', async () => {
    const { service, prisma } = createTripsService();
    prisma.trip.findFirst.mockResolvedValue(sampleTrip());

    await expect(
      service.batchAssignSpotDays(USER, 'trip-1', {
        assignments: [{ spotId: 'spot-unknown', dayNumber: 1 }],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.batchAssignSpotDays(USER, 'trip-1', {
        assignments: [{ spotId: 'spot-unknown', dayNumber: 1 }],
      }),
    ).rejects.toThrow(MessageCode.SPOT_NOT_FOUND);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('deleteDay validates dayNumber and shifts spots and cluster metadata', async () => {
    const { service, prisma, tx } = createTripsService();

    for (const invalid of ['abc', '0', '31', '1.5']) {
      await expect(
        service.deleteDay(USER, 'trip-1', invalid),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(prisma.trip.findFirst).not.toHaveBeenCalled();

    prisma.trip.findFirst.mockResolvedValue(
      sampleTrip({
        clusterMeta: [
          {
            id: 'meta-day1',
            tripId: 'trip-1',
            clusterKey: 'day-1',
            customName: '',
            customOrder: [],
            dayNumber: null,
            startTime: null,
          },
          {
            id: 'meta-day3',
            tripId: 'trip-1',
            clusterKey: 'day-3',
            customName: '',
            customOrder: [],
            dayNumber: null,
            startTime: null,
          },
          {
            id: 'meta-day4',
            tripId: 'trip-1',
            clusterKey: 'day-4',
            customName: '',
            customOrder: [],
            dayNumber: null,
            startTime: null,
          },
          {
            id: 'legacy-empty',
            tripId: 'trip-1',
            clusterKey: 'cluster-empty',
            customName: '',
            customOrder: [],
            dayNumber: 2,
            startTime: null,
          },
          {
            id: 'legacy-named',
            tripId: 'trip-1',
            clusterKey: 'cluster-named',
            customName: 'Old cluster',
            customOrder: [],
            dayNumber: 2,
            startTime: null,
          },
          {
            id: 'legacy-later',
            tripId: 'trip-1',
            clusterKey: 'cluster-later',
            customName: '',
            customOrder: [],
            dayNumber: 3,
            startTime: null,
          },
          {
            id: 'legacy-earlier',
            tripId: 'trip-1',
            clusterKey: 'cluster-earlier',
            customName: '',
            customOrder: [],
            dayNumber: 1,
            startTime: null,
          },
        ],
      }),
    );

    await service.deleteDay(USER, 'trip-1', '2');

    expect(tx.spot.updateMany).toHaveBeenNthCalledWith(1, {
      where: { tripId: 'trip-1', dayNumber: 2 },
      data: { dayNumber: null },
    });
    expect(tx.spot.updateMany).toHaveBeenNthCalledWith(2, {
      where: { tripId: 'trip-1', dayNumber: { gt: 2 } },
      data: { dayNumber: { decrement: 1 } },
    });
    expect(tx.clusterMeta.deleteMany).toHaveBeenCalledWith({
      where: { tripId: 'trip-1', clusterKey: 'day-2' },
    });

    const dayUpdates = tx.clusterMeta.update.mock.calls.filter(
      (call) => (call[0] as { data?: { clusterKey?: string } }).data?.clusterKey !== undefined,
    );
    expect(dayUpdates).toEqual([
      [
        {
          where: { id: 'meta-day3' },
          data: { clusterKey: 'day-2' },
        },
      ],
      [
        {
          where: { id: 'meta-day4' },
          data: { clusterKey: 'day-3' },
        },
      ],
    ]);

    expect(tx.clusterMeta.delete).toHaveBeenCalledWith({
      where: { id: 'legacy-empty' },
    });
    expect(tx.clusterMeta.update).toHaveBeenCalledWith({
      where: { id: 'legacy-named' },
      data: { dayNumber: null },
    });
    expect(tx.clusterMeta.update).toHaveBeenCalledWith({
      where: { id: 'legacy-later' },
      data: { dayNumber: 2 },
    });
    expect(tx.clusterMeta.update).not.toHaveBeenCalledWith({
      where: { id: 'legacy-earlier' },
      data: expect.anything(),
    });
  });

  it('cloneSharedTrip preserves spot dayNumber and remaps day cluster customOrder', async () => {
    const { service, prisma, tx } = createTripsService();
    prisma.trip.findUnique.mockResolvedValue({
      ...sharedTripRecord({ shareToken: 'ValidToken_12345' }),
      spots: [
        {
          id: 'old-1',
          tripId: 'trip-1',
          name: 'Spot A',
          lat: 11.94,
          lng: 108.44,
          category: 'cafe',
          notes: null,
          openingHours: null,
          isCustomName: false,
          visited: false,
          sortOrder: 0,
          manualClusterId: null,
          dayNumber: 1,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: 'old-2',
          tripId: 'trip-1',
          name: 'Spot B',
          lat: 11.95,
          lng: 108.45,
          category: 'food',
          notes: null,
          openingHours: null,
          isCustomName: false,
          visited: false,
          sortOrder: 1,
          manualClusterId: null,
          dayNumber: 2,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      clusterMeta: [
        {
          id: 'meta-day1',
          tripId: 'trip-1',
          clusterKey: 'day-1',
          customName: '',
          customOrder: ['old-1'],
          dayNumber: null,
          startTime: '08:00',
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    });
    prisma.trip.findMany.mockResolvedValue([]);

    await service.cloneSharedTrip(USER, 'ValidToken_12345');

    const spotCall = tx.spot.createMany.mock.calls[0]?.[0] as {
      data: Array<{ id: string; dayNumber: number | null }>;
    };
    expect(spotCall.data.map((spot) => spot.dayNumber)).toEqual([1, 2]);
    const metaCall = tx.clusterMeta.createMany.mock.calls[0]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    expect(metaCall.data).toEqual([
      {
        tripId: 'trip-new',
        clusterKey: 'day-1',
        customName: '',
        customOrder: [spotCall.data[0]!.id],
        dayNumber: null,
        startTime: '08:00',
      },
    ]);
  });

  it('preserves isCustomName in create, cloneSharedTrip, and import', async () => {
    const { service, prisma, tx } = createTripsService();

    await service.create(USER, {
      title: 'Trip custom name',
      spots: [
        { name: 'Map spot', lat: 11.96, lng: 108.46 },
        { name: 'My pin', lat: 11.97, lng: 108.47, isCustomName: true },
      ],
    });

    const createSpotCall = tx.spot.createMany.mock.calls[0]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    expect(createSpotCall.data[0]).toEqual(expect.objectContaining({ isCustomName: false }));
    expect(createSpotCall.data[1]).toEqual(expect.objectContaining({ isCustomName: true }));

    prisma.trip.findUnique.mockResolvedValue({
      ...sharedTripRecord({ shareToken: 'ValidToken_12345' }),
      spots: [
        {
          id: 'old-1',
          tripId: 'trip-1',
          name: 'Pinned spot',
          lat: 11.94,
          lng: 108.44,
          category: 'cafe',
          notes: null,
          openingHours: null,
          isCustomName: true,
          visited: true,
          sortOrder: 0,
          manualClusterId: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      clusterMeta: [],
    });
    prisma.trip.findMany.mockResolvedValue([]);

    await service.cloneSharedTrip(USER, 'ValidToken_12345');
    const cloneSpotCall = tx.spot.createMany.mock.calls[1]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    expect(cloneSpotCall.data[0]).toEqual(
      expect.objectContaining({ name: 'Pinned spot', isCustomName: true, visited: false }),
    );

    await service.import(USER, {
      version: 1,
      trip: {
        title: 'Imported custom',
        spots: [
          { name: 'Imported locked', lat: 11.96, lng: 108.46 },
          { name: 'Imported custom', lat: 11.97, lng: 108.47, isCustomName: true },
        ],
      },
    });
    const importSpotCall = tx.spot.createMany.mock.calls[2]?.[0] as {
      data: Array<Record<string, unknown>>;
    };
    expect(importSpotCall.data[0]).toEqual(expect.objectContaining({ isCustomName: false }));
    expect(importSpotCall.data[1]).toEqual(expect.objectContaining({ isCustomName: true }));
  });

  describe('sharing', () => {
    it('enables sharing with a 16-char base64url token', async () => {
      const { service, prisma } = createTripsService();
      prisma.trip.findFirst.mockResolvedValue(
        sampleTrip({ shareToken: null, sharedAt: null }),
      );

      const status = await service.updateShare(USER, 'trip-1', { enabled: true });

      expect(status.enabled).toBe(true);
      expect(status.shareToken).toMatch(/^[A-Za-z0-9_-]{16}$/);
      expect(status.sharedAt).toBeTruthy();
      expect(prisma.trip.update).toHaveBeenCalledWith({
        where: { id: 'trip-1' },
        data: {
          shareToken: status.shareToken,
          sharedAt: expect.any(Date),
        },
      });
    });

    it('keeps the existing token on idempotent enable', async () => {
      const { service, prisma } = createTripsService();
      const sharedAt = new Date('2026-01-02T03:04:05.000Z');
      prisma.trip.findFirst.mockResolvedValue(
        sampleTrip({ shareToken: 'existingtoken123', sharedAt }),
      );

      const status = await service.updateShare(USER, 'trip-1', { enabled: true });

      expect(status).toEqual({
        enabled: true,
        shareToken: 'existingtoken123',
        sharedAt: sharedAt.toISOString(),
      });
      expect(prisma.trip.update).not.toHaveBeenCalled();
    });

    it('regenerates the token when regenerate is true', async () => {
      const { service, prisma } = createTripsService();
      prisma.trip.findFirst.mockResolvedValue(
        sampleTrip({
          shareToken: 'existingtoken123',
          sharedAt: new Date('2026-01-02T03:04:05.000Z'),
        }),
      );

      const status = await service.updateShare(USER, 'trip-1', {
        enabled: true,
        regenerate: true,
      });

      expect(status.enabled).toBe(true);
      expect(status.shareToken).toMatch(/^[A-Za-z0-9_-]{16}$/);
      expect(status.shareToken).not.toBe('existingtoken123');
      expect(prisma.trip.update).toHaveBeenCalledTimes(1);
    });

    it('retries once with a new token on P2002 unique constraint conflicts', async () => {
      const { service, prisma } = createTripsService();
      prisma.trip.findFirst.mockResolvedValue(
        sampleTrip({ shareToken: null, sharedAt: null }),
      );
      prisma.trip.update
        .mockRejectedValueOnce({ code: 'P2002' })
        .mockResolvedValueOnce({});

      const status = await service.updateShare(USER, 'trip-1', { enabled: true });

      expect(status.enabled).toBe(true);
      expect(prisma.trip.update).toHaveBeenCalledTimes(2);
      const firstCall = prisma.trip.update.mock.calls[0]?.[0] as
        | { data: { shareToken: string } }
        | undefined;
      expect(status.shareToken).not.toBe(firstCall?.data.shareToken);
    });

    it('clears shareToken and sharedAt when disabling sharing', async () => {
      const { service, prisma } = createTripsService();
      prisma.trip.findFirst.mockResolvedValue(
        sampleTrip({
          shareToken: 'existingtoken123',
          sharedAt: new Date('2026-01-02T03:04:05.000Z'),
        }),
      );

      const status = await service.updateShare(USER, 'trip-1', { enabled: false });

      expect(status).toEqual({ enabled: false, shareToken: null, sharedAt: null });
      expect(prisma.trip.update).toHaveBeenCalledWith({
        where: { id: 'trip-1' },
        data: { shareToken: null, sharedAt: null },
      });
    });

    it('rejects sharing another user trip with 404 TRIP_NOT_FOUND', async () => {
      const { service, prisma } = createTripsService();
      prisma.trip.findFirst.mockResolvedValue(null);

      await expect(
        service.updateShare(USER, 'trip-other', { enabled: true }),
      ).rejects.toThrow(MessageCode.TRIP_NOT_FOUND);
      await expect(
        service.updateShare(USER, 'trip-other', { enabled: true }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.trip.update).not.toHaveBeenCalled();
    });

    it('returns a sanitized shared trip for a valid token', async () => {
      const { service, prisma } = createTripsService();
      prisma.trip.findUnique.mockResolvedValue(sharedTripRecord());

      const shared = await service.getSharedTrip('ValidToken_12345');

      expect(prisma.trip.findUnique).toHaveBeenCalledWith({
        where: { shareToken: 'ValidToken_12345' },
        include: {
          spots: true,
          clusterMeta: true,
          user: { select: { displayName: true } },
        },
      });
      expect(shared.ownerDisplayName).toBe('User A');
      expect(shared.title).toBe('Đà Lạt 2N1Đ');
      expect(shared.shareToken).toBe('ValidToken_12345');
      expect(shared.sharedAt).toBe('2026-01-02T00:00:00.000Z');
      expect(shared).not.toHaveProperty('id');
      expect(shared).not.toHaveProperty('userId');
      expect(shared).not.toHaveProperty('email');
      expect(shared.spots[0]).not.toHaveProperty('visited');
      expect(shared.spots[0]).toMatchObject({ openingHours: '06:00 – 22:00' });
      expect(JSON.stringify(shared)).not.toContain('a@example.com');
    });

    it('rejects invalid share token formats without hitting the database', async () => {
      const { service, prisma } = createTripsService();

      await expect(service.getSharedTrip('short')).rejects.toThrow(
        MessageCode.SHARE_NOT_FOUND,
      );
      await expect(service.getSharedTrip('bad token!')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.trip.findUnique).not.toHaveBeenCalled();
    });

    it('throws SHARE_NOT_FOUND when the share token is missing or revoked', async () => {
      const { service, prisma } = createTripsService();

      prisma.trip.findUnique.mockResolvedValueOnce(null);
      await expect(service.getSharedTrip('ValidToken_12345')).rejects.toThrow(
        MessageCode.SHARE_NOT_FOUND,
      );

      prisma.trip.findUnique.mockResolvedValueOnce(
        sharedTripRecord({ shareToken: null }),
      );
      await expect(service.getSharedTrip('ValidToken_12345')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('clones a shared trip privately with remapped spots and cluster order', async () => {
      const { service, prisma, tx } = createTripsService();
      prisma.trip.findUnique.mockResolvedValue({
        ...sharedTripRecord({ shareToken: 'ValidToken_12345' }),
        spots: [
          {
            id: 'old-2',
            tripId: 'trip-1',
            name: 'Spot B',
            lat: 11.95,
            lng: 108.45,
            category: 'food',
            notes: 'n2',
            openingHours: '24/7',
            visited: true,
            sortOrder: 1,
            manualClusterId: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
          {
            id: 'old-1',
            tripId: 'trip-1',
            name: 'Spot A',
            lat: 11.94,
            lng: 108.44,
            category: 'cafe',
            notes: 'n1',
            openingHours: '07:00',
            visited: true,
            sortOrder: 0,
            manualClusterId: 'c1',
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        clusterMeta: [
          {
            id: 'meta-1',
            tripId: 'trip-1',
            clusterKey: 'c1',
            customName: 'Ngày 1',
            customOrder: ['old-1', 'old-2', 'old-1', 'missing'],
            dayNumber: 1,
            startTime: '08:30',
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      });
      prisma.trip.findMany.mockResolvedValue([]);

      const cloned = await service.cloneSharedTrip(USER, 'ValidToken_12345');

      expect(cloned.id).toBe('trip-new');
      expect(tx.trip.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: USER.id,
          shareToken: null,
          sharedAt: null,
          title: 'Đà Lạt 2N1Đ',
        }),
      });
      const spotCall = tx.spot.createMany.mock.calls[0]?.[0] as {
        data: Array<{
          id: string;
          name: string;
          visited: boolean;
          openingHours: string | null;
          manualClusterId: string | null;
        }>;
      };
      expect(spotCall.data.map((spot) => spot.name)).toEqual(['Spot A', 'Spot B']);
      expect(spotCall.data.every((spot) => spot.visited === false)).toBe(true);
      expect(spotCall.data[0]?.id).not.toBe('old-1');
      expect(spotCall.data[0]?.openingHours).toBe('07:00');
      expect(spotCall.data[0]?.manualClusterId).toBe('c1');

      const metaCall = tx.clusterMeta.createMany.mock.calls[0]?.[0] as {
        data: Array<{
          tripId: string;
          clusterKey: string;
          customName: string;
          customOrder: string[];
          dayNumber: number | null;
          startTime: string | null;
        }>;
      };
      expect(metaCall.data).toEqual([
        {
          tripId: 'trip-new',
          clusterKey: 'c1',
          customName: 'Ngày 1',
          customOrder: [spotCall.data[0]!.id, spotCall.data[1]!.id],
          dayNumber: 1,
          startTime: '08:30',
        },
      ]);
    });

    it('suffixes duplicate cloned trip titles', async () => {
      const { service, prisma, tx } = createTripsService();
      prisma.trip.findUnique.mockResolvedValue(
        sharedTripRecord({ shareToken: 'ValidToken_12345' }),
      );
      prisma.trip.findMany.mockResolvedValue([{ title: 'Đà Lạt 2N1Đ' }]);

      await service.cloneSharedTrip(USER, 'ValidToken_12345');

      expect(tx.trip.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ title: 'Đà Lạt 2N1Đ (2)' }),
      });
    });

    it('rejects cloning with an invalid or missing token', async () => {
      const { service, prisma } = createTripsService();

      await expect(service.cloneSharedTrip(USER, 'bad token')).rejects.toThrow(
        MessageCode.SHARE_NOT_FOUND,
      );
      expect(prisma.trip.findUnique).not.toHaveBeenCalled();

      prisma.trip.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.cloneSharedTrip(USER, 'ValidToken_12345'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
