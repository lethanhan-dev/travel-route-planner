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

function createTripsService() {
  const tx = {
    trip: {
      create: vi.fn().mockResolvedValue({ id: 'trip-new' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(sampleTrip({ id: 'trip-new' })),
    },
    spot: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    clusterMeta: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    trip: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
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
});
