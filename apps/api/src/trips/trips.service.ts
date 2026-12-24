import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ClusteringAlgorithm,
  dayClusterKey,
  ExportFormat,
  getSampleTripTemplate,
  isClusterMetaEmpty,
  isDayClusterKey,
  isValidDayNumber,
  isValidIsoDate,
  isValidStartTime,
  MAX_TRIP_DAYS,
  MessageCode,
  parseDayClusterKey,
  type SharedTrip,
  type Trip,
  type TripExport,
  type TripShareStatus,
} from '@travel-planner/shared';
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import {
  BatchAssignSpotDaysDto,
  CreateTripDto,
  ImportTripDto,
  SeedDalatDto,
  TripSettingsDto,
  UpdateTripDto,
  UpdateTripShareDto,
} from './dto/trip.dto.js';
import { spotsToCsv } from './trip-export.js';
import {
  mapSharedTrip,
  mapTrip,
  SHARED_TRIP_WITH_RELATIONS,
  TRIP_WITH_RELATIONS,
} from './trip.mapper.js';

export const SHARE_TOKEN_REGEX = /^[A-Za-z0-9_-]{8,32}$/;

export interface ExportResult {
  contentType: string;
  filename: string;
  body: string;
}

const DEFAULT_SETTINGS = {
  epsKm: 2.5,
  sectorDeg: 30,
  coreRadiusKm: 1.5,
  algorithm: ClusteringAlgorithm.DBSCAN,
} as const;

@Injectable()
export class TripsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthenticatedUser): Promise<Trip[]> {
    const trips = await this.prisma.trip.findMany({
      where: { userId: user.id },
      include: TRIP_WITH_RELATIONS,
      orderBy: { updatedAt: 'desc' },
    });
    return trips.map(mapTrip);
  }

  async get(user: AuthenticatedUser, tripId: string): Promise<Trip> {
    return mapTrip(await this.requireTrip(user, tripId));
  }

  async create(user: AuthenticatedUser, dto: CreateTripDto): Promise<Trip> {
    const settings = dto.settings ?? {};
    const title = dto.title.trim();
    await this.ensureUniqueTitle(user, title);

    const spots = dto.spots ?? [];

    const created = await this.prisma.$transaction(async (tx) => {
      const trip = await tx.trip.create({
        data: {
          userId: user.id,
          title,
          description: dto.description?.trim() ?? null,
          baseName: dto.baseName?.trim() || null,
          baseLat: dto.base?.lat ?? null,
          baseLng: dto.base?.lng ?? null,
          startDate: dto.startDate !== undefined ? normalizeStartDate(dto.startDate) : null,
          epsKm: settings.epsKm ?? DEFAULT_SETTINGS.epsKm,
          sectorDeg: settings.sectorDeg ?? DEFAULT_SETTINGS.sectorDeg,
          coreRadiusKm: settings.coreRadiusKm ?? DEFAULT_SETTINGS.coreRadiusKm,
          algorithm: settings.algorithm ?? DEFAULT_SETTINGS.algorithm,
        },
      });

      if (spots.length > 0) {
        await tx.spot.createMany({
          data: spots.map((spot, index) => ({
            tripId: trip.id,
            name: spot.name.trim(),
            address: spot.address?.trim() || null,
            lat: spot.lat,
            lng: spot.lng,
            category: spot.category ?? 'other',
            notes: spot.notes?.trim() || null,
            openingHours: spot.openingHours?.trim() || null,
            isCustomName: spot.isCustomName ?? false,
            visited: spot.visited ?? false,
            manualClusterId: spot.manualClusterId?.trim() || null,
            dayNumber: isValidDayNumber(spot.dayNumber) ? spot.dayNumber : null,
            sortOrder: spot.sortOrder ?? index,
          })),
        });
      }

      return tx.trip.findUniqueOrThrow({
        where: { id: trip.id },
        include: TRIP_WITH_RELATIONS,
      });
    });

    return mapTrip(created);
  }

  async update(
    user: AuthenticatedUser,
    tripId: string,
    dto: UpdateTripDto,
  ): Promise<Trip> {
    await this.requireTrip(user, tripId);

    const data: Record<string, unknown> = {};
    if (dto.title !== undefined) {
      const title = dto.title.trim();
      await this.ensureUniqueTitle(user, title, tripId);
      data.title = title;
    }
    if (dto.description !== undefined) {
      data.description = dto.description.trim() || null;
    }
    if (dto.baseName !== undefined) {
      data.baseName = dto.baseName?.trim() || null;
    }
    if (dto.base !== undefined) {
      data.baseLat = dto.base?.lat ?? null;
      data.baseLng = dto.base?.lng ?? null;
    }
    if (dto.startDate !== undefined) {
      data.startDate = normalizeStartDate(dto.startDate);
    }
    Object.assign(data, settingsPatch(dto.settings));

    const updated = await this.prisma.trip.update({
      where: { id: tripId },
      data,
      include: TRIP_WITH_RELATIONS,
    });
    return mapTrip(updated);
  }

  async updateSettings(
    user: AuthenticatedUser,
    tripId: string,
    settings: TripSettingsDto,
  ): Promise<Trip> {
    await this.requireTrip(user, tripId);
    const updated = await this.prisma.trip.update({
      where: { id: tripId },
      data: settingsPatch(settings),
      include: TRIP_WITH_RELATIONS,
    });
    return mapTrip(updated);
  }

  async batchAssignSpotDays(
    user: AuthenticatedUser,
    tripId: string,
    dto: BatchAssignSpotDaysDto,
  ): Promise<Trip> {
    const trip = await this.requireTrip(user, tripId);
    const tripSpotIds = new Set(trip.spots.map((spot) => spot.id));

    const assignmentsBySpot = new Map<string, number | null>();
    for (const assignment of dto.assignments) {
      if (!tripSpotIds.has(assignment.spotId)) {
        throw new NotFoundException(MessageCode.SPOT_NOT_FOUND);
      }
      assignmentsBySpot.set(
        assignment.spotId,
        isValidDayNumber(assignment.dayNumber) ? assignment.dayNumber : null,
      );
    }

    const effectiveDayBySpotId = new Map<string, number | null>();
    for (const spot of trip.spots) {
      effectiveDayBySpotId.set(
        spot.id,
        isValidDayNumber(spot.dayNumber) ? spot.dayNumber : null,
      );
    }
    for (const [spotId, dayNumber] of assignmentsBySpot) {
      effectiveDayBySpotId.set(spotId, dayNumber);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const idsByDay = new Map<number | null, string[]>();
      for (const [spotId, dayNumber] of assignmentsBySpot) {
        const ids = idsByDay.get(dayNumber) ?? [];
        ids.push(spotId);
        idsByDay.set(dayNumber, ids);
      }
      for (const [dayNumber, ids] of idsByDay) {
        await tx.spot.updateMany({
          where: { tripId, id: { in: ids } },
          data: { dayNumber },
        });
      }

      for (const meta of trip.clusterMeta) {
        const day = parseDayClusterKey(meta.clusterKey);
        if (typeof day !== 'number') {
          continue;
        }
        const currentOrder = meta.customOrder ?? [];
        const prunedOrder = currentOrder.filter(
          (spotId) => effectiveDayBySpotId.get(spotId) === day,
        );
        if (prunedOrder.length === currentOrder.length) {
          continue;
        }
        const customName = meta.customName ?? '';
        const dayNumber = meta.dayNumber ?? null;
        const startTime = meta.startTime ?? null;
        if (
          isClusterMetaEmpty({
            customName,
            customOrder: prunedOrder,
            dayNumber,
            startTime,
          })
        ) {
          await tx.clusterMeta.delete({ where: { id: meta.id } });
        } else {
          await tx.clusterMeta.update({
            where: { id: meta.id },
            data: { customOrder: prunedOrder },
          });
        }
      }

      if (dto.clearLegacyClusterDays === true) {
        for (const meta of trip.clusterMeta) {
          if (isDayClusterKey(meta.clusterKey)) {
            continue;
          }
          if (meta.dayNumber === null || meta.dayNumber === undefined) {
            continue;
          }
          const customName = meta.customName ?? '';
          const customOrder = meta.customOrder ?? [];
          const startTime = meta.startTime ?? null;
          if (
            isClusterMetaEmpty({
              customName,
              customOrder,
              dayNumber: null,
              startTime,
            })
          ) {
            await tx.clusterMeta.delete({ where: { id: meta.id } });
          } else {
            await tx.clusterMeta.update({
              where: { id: meta.id },
              data: { dayNumber: null },
            });
          }
        }
      }

      if (dto.dayStartTimes) {
        for (const entry of dto.dayStartTimes) {
          const clusterKey = dayClusterKey(entry.dayNumber);
          const existing = await tx.clusterMeta.findUnique({
            where: { tripId_clusterKey: { tripId, clusterKey } },
          });
          const startTime = entry.startTime;
          if (
            isClusterMetaEmpty({
              customName: existing?.customName ?? '',
              customOrder: existing?.customOrder ?? [],
              dayNumber: null,
              startTime,
            })
          ) {
            if (existing) {
              await tx.clusterMeta.delete({ where: { id: existing.id } });
            }
          } else {
            await tx.clusterMeta.upsert({
              where: { tripId_clusterKey: { tripId, clusterKey } },
              create: { tripId, clusterKey, startTime },
              update: { startTime },
            });
          }
        }
      }

      return tx.trip.findUniqueOrThrow({
        where: { id: tripId },
        include: TRIP_WITH_RELATIONS,
      });
    });

    return mapTrip(updated);
  }

  async deleteDay(
    user: AuthenticatedUser,
    tripId: string,
    rawDayNumber: string | number,
  ): Promise<Trip> {
    const dayNumber =
      typeof rawDayNumber === 'number'
        ? rawDayNumber
        : /^\d+$/.test(rawDayNumber)
          ? Number(rawDayNumber)
          : Number.NaN;
    if (!isValidDayNumber(dayNumber) || dayNumber > MAX_TRIP_DAYS) {
      throw new BadRequestException(MessageCode.VALIDATION_INVALID_INPUT);
    }

    const trip = await this.requireTrip(user, tripId);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.spot.updateMany({
        where: { tripId, dayNumber },
        data: { dayNumber: null },
      });
      await tx.spot.updateMany({
        where: { tripId, dayNumber: { gt: dayNumber } },
        data: { dayNumber: { decrement: 1 } },
      });
      await tx.clusterMeta.deleteMany({
        where: { tripId, clusterKey: dayClusterKey(dayNumber) },
      });

      const dayMetas = trip.clusterMeta
        .map((meta) => ({ meta, day: parseDayClusterKey(meta.clusterKey) }))
        .filter(
          (entry): entry is { meta: (typeof trip.clusterMeta)[number]; day: number } =>
            typeof entry.day === 'number' && entry.day > dayNumber,
        )
        .sort((a, b) => a.day - b.day);
      for (const { meta, day } of dayMetas) {
        await tx.clusterMeta.update({
          where: { id: meta.id },
          data: { clusterKey: dayClusterKey(day - 1) },
        });
      }

      for (const meta of trip.clusterMeta) {
        if (isDayClusterKey(meta.clusterKey)) {
          continue;
        }
        if (meta.dayNumber === null || meta.dayNumber === undefined) {
          continue;
        }
        if (meta.dayNumber < dayNumber) {
          continue;
        }
        const nextDay = meta.dayNumber === dayNumber ? null : meta.dayNumber - 1;
        const customName = meta.customName ?? '';
        const customOrder = meta.customOrder ?? [];
        const startTime = meta.startTime ?? null;
        if (
          isClusterMetaEmpty({
            customName,
            customOrder,
            dayNumber: nextDay,
            startTime,
          })
        ) {
          await tx.clusterMeta.delete({ where: { id: meta.id } });
        } else {
          await tx.clusterMeta.update({
            where: { id: meta.id },
            data: { dayNumber: nextDay },
          });
        }
      }

      return tx.trip.findUniqueOrThrow({
        where: { id: tripId },
        include: TRIP_WITH_RELATIONS,
      });
    });

    return mapTrip(updated);
  }

  async remove(user: AuthenticatedUser, tripId: string): Promise<void> {
    await this.requireTrip(user, tripId);
    await this.prisma.trip.delete({ where: { id: tripId } });
  }

  generateShareToken(): string {
    return randomBytes(12).toString('base64url');
  }

  async updateShare(
    user: AuthenticatedUser,
    tripId: string,
    dto: UpdateTripShareDto,
  ): Promise<TripShareStatus> {
    const trip = await this.requireTrip(user, tripId);

    if (!dto.enabled) {
      await this.prisma.trip.update({
        where: { id: tripId },
        data: { shareToken: null, sharedAt: null },
      });
      return { enabled: false, shareToken: null, sharedAt: null };
    }

    if (!dto.regenerate && trip.shareToken) {
      return {
        enabled: true,
        shareToken: trip.shareToken,
        sharedAt: (trip.sharedAt ?? trip.updatedAt).toISOString(),
      };
    }

    const now = new Date();
    let shareToken = this.generateShareToken();
    try {
      await this.prisma.trip.update({
        where: { id: tripId },
        data: { shareToken, sharedAt: now },
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }
      shareToken = this.generateShareToken();
      await this.prisma.trip.update({
        where: { id: tripId },
        data: { shareToken, sharedAt: now },
      });
    }
    return { enabled: true, shareToken, sharedAt: now.toISOString() };
  }

  async getSharedTrip(shareToken: string): Promise<SharedTrip> {
    if (!SHARE_TOKEN_REGEX.test(shareToken)) {
      throw new NotFoundException(MessageCode.SHARE_NOT_FOUND);
    }
    const trip = await this.prisma.trip.findUnique({
      where: { shareToken },
      include: SHARED_TRIP_WITH_RELATIONS,
    });
    if (!trip || !trip.shareToken) {
      throw new NotFoundException(MessageCode.SHARE_NOT_FOUND);
    }
    return mapSharedTrip(trip);
  }

  async cloneSharedTrip(
    user: AuthenticatedUser,
    shareToken: string,
  ): Promise<Trip> {
    if (!SHARE_TOKEN_REGEX.test(shareToken)) {
      throw new NotFoundException(MessageCode.SHARE_NOT_FOUND);
    }
    const source = await this.prisma.trip.findUnique({
      where: { shareToken },
      include: TRIP_WITH_RELATIONS,
    });
    if (!source) {
      throw new NotFoundException(MessageCode.SHARE_NOT_FOUND);
    }

    const title = await this.nextAvailableTitle(user, source.title);

    const created = await this.prisma.$transaction(async (tx) => {
      const trip = await tx.trip.create({
        data: {
          userId: user.id,
          title,
          description: source.description,
          baseName: source.baseName,
          baseLat: source.baseLat,
          baseLng: source.baseLng,
          startDate: source.startDate,
          epsKm: source.epsKm,
          sectorDeg: source.sectorDeg,
          coreRadiusKm: source.coreRadiusKm,
          algorithm: source.algorithm,
          shareToken: null,
          sharedAt: null,
        },
      });

      const idMap = new Map<string, string>();
      const sortedSpots = [...source.spots].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
      );
      if (sortedSpots.length > 0) {
        await tx.spot.createMany({
          data: sortedSpots.map((spot, index) => {
            const id = randomUUID();
            idMap.set(spot.id, id);
            return {
              id,
              tripId: trip.id,
              name: spot.name,
              address: spot.address,
              lat: spot.lat,
              lng: spot.lng,
              category: spot.category,
              notes: spot.notes,
              openingHours: spot.openingHours,
              isCustomName: spot.isCustomName,
              visited: false,
              sortOrder: index,
              manualClusterId: spot.manualClusterId,
              dayNumber: isValidDayNumber(spot.dayNumber) ? spot.dayNumber : null,
            };
          }),
        });
      }

      const metaRows = source.clusterMeta.flatMap((meta) => {
        const customOrder = (meta.customOrder ?? [])
          .map((spotId) => idMap.get(spotId))
          .filter((id): id is string => id !== undefined)
          .filter((id, index, ids) => ids.indexOf(id) === index);
        const customName = meta.customName ?? '';
        const dayNumber = meta.dayNumber ?? null;
        const startTime = meta.startTime ?? null;
        if (isClusterMetaEmpty({ customName, customOrder, dayNumber, startTime })) {
          return [];
        }
        return [
          {
            tripId: trip.id,
            clusterKey: meta.clusterKey,
            customName,
            customOrder,
            dayNumber,
            startTime,
          },
        ];
      });

      if (metaRows.length > 0) {
        await tx.clusterMeta.createMany({ data: metaRows });
      }

      return tx.trip.findUniqueOrThrow({
        where: { id: trip.id },
        include: TRIP_WITH_RELATIONS,
      });
    });

    return mapTrip(created);
  }

  /** Creates the Da Lat demo trip: base hotel + 8 real spots in 3 areas. */
  async seedDalat(user: AuthenticatedUser, dto: SeedDalatDto = {}): Promise<Trip> {
    return this.seedTemplate(user, 'dalat', dto);
  }

  /** Seeds a curated sample-trip template (e.g. `'dalat'`, `'saigon'`) for a user. */
  async seedTemplate(
    user: AuthenticatedUser,
    templateId: string,
    dto: SeedDalatDto = {},
  ): Promise<Trip> {
    const template = getSampleTripTemplate(templateId);
    if (!template) {
      throw new NotFoundException(MessageCode.TRIP_NOT_FOUND);
    }

    const title = await this.nextAvailableTitle(
      user,
      dto.title?.trim() || template.title,
    );

    const created = await this.prisma.$transaction(async (tx) => {
      const trip = await tx.trip.create({
        data: {
          userId: user.id,
          title,
          description: template.description,
          baseName: template.baseName,
          baseLat: template.base.lat,
          baseLng: template.base.lng,
          epsKm: template.epsKm,
          sectorDeg: DEFAULT_SETTINGS.sectorDeg,
          coreRadiusKm: DEFAULT_SETTINGS.coreRadiusKm,
          algorithm: ClusteringAlgorithm.DBSCAN,
        },
      });

      await tx.spot.createMany({
        data: template.spots.map((spot, index) => ({
          tripId: trip.id,
          name: spot.name,
          address: spot.address,
          lat: spot.lat,
          lng: spot.lng,
          category: spot.category,
          notes: spot.notes,
          openingHours: spot.openingHours,
          isCustomName: false,
          sortOrder: index,
        })),
      });

      await tx.clusterMeta.createMany({
        data: template.clusters.map((cluster) => ({
          tripId: trip.id,
          clusterKey: cluster.key,
          customName: cluster.name,
        })),
      });

      return tx.trip.findUniqueOrThrow({
        where: { id: trip.id },
        include: TRIP_WITH_RELATIONS,
      });
    });

    return mapTrip(created);
  }

  async export(
    user: AuthenticatedUser,
    tripId: string,
    format: ExportFormat,
  ): Promise<ExportResult> {
    const trip = mapTrip(await this.requireTrip(user, tripId));
    const slug = slugify(trip.title);

    if (format === ExportFormat.CSV) {
      return {
        contentType: 'text/csv; charset=utf-8',
        filename: `${slug}.csv`,
        body: spotsToCsv(trip.spots),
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
      contentType: 'application/json; charset=utf-8',
      filename: `${slug}.json`,
      body: JSON.stringify(payload, null, 2),
    };
  }

  async import(user: AuthenticatedUser, dto: ImportTripDto): Promise<Trip> {
    const payload = dto.trip;
    const settings = payload.settings ?? {};
    const spots = payload.spots ?? [];
    const clusterMeta = payload.clusterMeta ?? [];
    const title = await this.nextAvailableTitle(user, payload.title.trim());

    const created = await this.prisma.$transaction(async (tx) => {
      const trip = await tx.trip.create({
        data: {
          userId: user.id,
          title,
          description: payload.description?.trim() ?? null,
          baseName: payload.baseName?.trim() || null,
          baseLat: payload.base?.lat ?? payload.baseLat ?? null,
          baseLng: payload.base?.lng ?? payload.baseLng ?? null,
          startDate: payload.startDate !== undefined ? normalizeStartDate(payload.startDate) : null,
          epsKm: settings.epsKm ?? payload.epsKm ?? DEFAULT_SETTINGS.epsKm,
          sectorDeg: settings.sectorDeg ?? payload.sectorDeg ?? DEFAULT_SETTINGS.sectorDeg,
          coreRadiusKm:
            settings.coreRadiusKm ?? payload.coreRadiusKm ?? DEFAULT_SETTINGS.coreRadiusKm,
          algorithm: settings.algorithm ?? payload.algorithm ?? DEFAULT_SETTINGS.algorithm,
        },
      });

      const idMap = new Map<string, string>();
      const createdSpotIds = new Set<string>();
      if (spots.length > 0) {
        await tx.spot.createMany({
          data: spots.map((spot, index) => {
            const id = randomUUID();
            createdSpotIds.add(id);
            const clientId = spot.clientId?.trim();
            if (clientId) {
              idMap.set(clientId, id);
            }
            return {
              id,
              tripId: trip.id,
              name: spot.name.trim(),
              address: spot.address?.trim() || null,
              lat: spot.lat,
              lng: spot.lng,
              category: spot.category ?? 'other',
              notes: spot.notes?.trim() || null,
              openingHours: spot.openingHours?.trim() || null,
              isCustomName: spot.isCustomName ?? false,
              visited: spot.visited ?? false,
              manualClusterId: spot.manualClusterId?.trim() || null,
              dayNumber: isValidDayNumber(spot.dayNumber) ? spot.dayNumber : null,
              sortOrder: spot.sortOrder ?? index,
            };
          }),
        });
      }

      const uniqueMeta = new Map<
        string,
        {
          customName: string;
          customOrder: string[];
          dayNumber: number | null;
          startTime: string | null;
        }
      >();
      for (const entry of clusterMeta) {
        const remappedOrder = (entry.customOrder ?? [])
          .map((value) => remapOrderId(value.trim(), idMap, createdSpotIds))
          .filter((mapped): mapped is string => mapped !== undefined)
          .filter((id, index, ids) => ids.indexOf(id) === index);
        const customName = entry.customName?.trim() ?? '';
        const dayNumber = isValidDayNumber(entry.dayNumber) ? entry.dayNumber : null;
        const trimmedStartTime = entry.startTime?.trim();
        const startTime = isValidStartTime(trimmedStartTime) ? trimmedStartTime : null;
        if (
          !isClusterMetaEmpty({
            customName,
            customOrder: remappedOrder,
            dayNumber,
            startTime,
          })
        ) {
          uniqueMeta.set(entry.clusterKey.trim(), {
            customName,
            customOrder: remappedOrder,
            dayNumber,
            startTime,
          });
        }
      }

      if (uniqueMeta.size > 0) {
        await tx.clusterMeta.createMany({
          data: [...uniqueMeta.entries()].map(([clusterKey, meta]) => ({
            tripId: trip.id,
            clusterKey,
            customName: meta.customName,
            customOrder: meta.customOrder,
            dayNumber: meta.dayNumber,
            startTime: meta.startTime,
          })),
        });
      }

      return tx.trip.findUniqueOrThrow({
        where: { id: trip.id },
        include: TRIP_WITH_RELATIONS,
      });
    });

    return mapTrip(created);
  }

  /** Rejects a title already used by another trip of the same user (`409`). */
  private async ensureUniqueTitle(
    user: AuthenticatedUser,
    title: string,
    excludeTripId?: string,
  ): Promise<void> {
    const clash = await this.prisma.trip.findFirst({
      where: {
        userId: user.id,
        title: { equals: title, mode: 'insensitive' },
        ...(excludeTripId ? { id: { not: excludeTripId } } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException(MessageCode.TRIP_DUPLICATE_TITLE);
    }
  }

  /** Appends ` (2)`, ` (3)`, ... until the title is free for this user. */
  private async nextAvailableTitle(
    user: AuthenticatedUser,
    baseTitle: string,
  ): Promise<string> {
    const existing = await this.prisma.trip.findMany({
      where: { userId: user.id },
      select: { title: true },
    });
    const taken = new Set(existing.map((trip) => trip.title.trim().toLowerCase()));
    if (!taken.has(baseTitle.toLowerCase())) {
      return baseTitle;
    }
    let suffix = 2;
    while (taken.has(`${baseTitle} (${suffix})`.toLowerCase())) {
      suffix += 1;
    }
    return `${baseTitle} (${suffix})`;
  }

  /** Ownership-scoped lookup; cross-user access surfaces as `404`. */
  async requireTrip(user: AuthenticatedUser, tripId: string) {
    const trip = await this.prisma.trip.findFirst({
      where: { id: tripId, userId: user.id },
      include: TRIP_WITH_RELATIONS,
    });
    if (!trip) {
      throw new NotFoundException(MessageCode.TRIP_NOT_FOUND);
    }
    return trip;
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function remapOrderId(
  value: string,
  idMap: ReadonlyMap<string, string>,
  createdSpotIds: ReadonlySet<string>,
): string | undefined {
  return idMap.get(value) ?? (createdSpotIds.has(value) ? value : undefined);
}

function normalizeStartDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (!isValidIsoDate(trimmed)) {
    throw new BadRequestException(MessageCode.VALIDATION_INVALID_INPUT);
  }
  return trimmed;
}

function settingsPatch(settings?: TripSettingsDto): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (!settings) {
    return patch;
  }
  if (settings.epsKm !== undefined) {
    patch.epsKm = settings.epsKm;
  }
  if (settings.sectorDeg !== undefined) {
    patch.sectorDeg = settings.sectorDeg;
  }
  if (settings.coreRadiusKm !== undefined) {
    patch.coreRadiusKm = settings.coreRadiusKm;
  }
  if (settings.algorithm !== undefined) {
    patch.algorithm = settings.algorithm;
  }
  return patch;
}

export function slugify(value: string): string {
  const slug = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return slug || 'trip';
}
