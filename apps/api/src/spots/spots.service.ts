import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  isDayClusterKey,
  isValidDayNumber,
  MessageCode,
  type Spot,
} from '@travel-planner/shared';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { mapSpot } from '../trips/trip.mapper.js';
import type { CreateSpotDto, UpdateSpotDto } from './dto/spot.dto.js';

@Injectable()
export class SpotsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    user: AuthenticatedUser,
    tripId: string,
    dto: CreateSpotDto,
  ): Promise<Spot> {
    await this.assertTripOwned(user, tripId);
    if (
      dto.manualClusterId !== undefined &&
      dto.manualClusterId !== null &&
      isDayClusterKey(dto.manualClusterId.trim())
    ) {
      throw new BadRequestException(MessageCode.VALIDATION_INVALID_INPUT);
    }

    const nextOrder =
      dto.sortOrder ?? (await this.prisma.spot.count({ where: { tripId } }));

    const created = await this.prisma.spot.create({
      data: {
        tripId,
        name: dto.name.trim(),
        address: dto.address?.trim() || null,
        lat: dto.lat,
        lng: dto.lng,
        category: dto.category ?? 'other',
        notes: dto.notes?.trim() || null,
        openingHours: dto.openingHours?.trim() || null,
        isCustomName: dto.isCustomName ?? false,
        visited: dto.visited ?? false,
        manualClusterId: dto.manualClusterId?.trim() || null,
        dayNumber:
          dto.dayNumber !== undefined && isValidDayNumber(dto.dayNumber)
            ? dto.dayNumber
            : null,
        sortOrder: nextOrder,
      },
    });
    return mapSpot(created);
  }

  async update(
    user: AuthenticatedUser,
    tripId: string,
    spotId: string,
    dto: UpdateSpotDto,
  ): Promise<Spot> {
    const existing = await this.requireSpot(user, tripId, spotId);
    if (
      dto.manualClusterId !== undefined &&
      dto.manualClusterId !== null &&
      isDayClusterKey(dto.manualClusterId.trim())
    ) {
      throw new BadRequestException(MessageCode.VALIDATION_INVALID_INPUT);
    }

    const locationChanged =
      (dto.lat !== undefined && dto.lat !== existing.lat) ||
      (dto.lng !== undefined && dto.lng !== existing.lng);
    const unlocking = dto.isCustomName === true;
    if (
      !existing.isCustomName &&
      !unlocking &&
      !locationChanged &&
      dto.name !== undefined &&
      dto.name.trim() !== existing.name
    ) {
      throw new BadRequestException(MessageCode.VALIDATION_INVALID_INPUT);
    }

    const data: Record<string, unknown> = {};
    if (dto.name !== undefined) {
      data.name = dto.name.trim();
    }
    if (dto.address !== undefined) {
      data.address = dto.address?.trim() || null;
    }
    if (dto.lat !== undefined) {
      data.lat = dto.lat;
    }
    if (dto.lng !== undefined) {
      data.lng = dto.lng;
    }
    if (dto.category !== undefined) {
      data.category = dto.category;
    }
    if (dto.notes !== undefined) {
      data.notes = dto.notes?.trim() || null;
    }
    if (dto.openingHours !== undefined) {
      data.openingHours = dto.openingHours?.trim() || null;
    }
    if (dto.isCustomName !== undefined) {
      data.isCustomName = dto.isCustomName;
    }
    if (dto.visited !== undefined) {
      data.visited = dto.visited;
    }
    if (dto.manualClusterId !== undefined) {
      data.manualClusterId = dto.manualClusterId?.trim() || null;
    }
    if (dto.sortOrder !== undefined) {
      data.sortOrder = dto.sortOrder;
    }
    if (dto.dayNumber !== undefined) {
      data.dayNumber = dto.dayNumber === null ? null : dto.dayNumber;
    }

    const updated = await this.prisma.spot.update({
      where: { id: spotId },
      data,
    });
    return mapSpot(updated);
  }

  async remove(
    user: AuthenticatedUser,
    tripId: string,
    spotId: string,
  ): Promise<void> {
    await this.requireSpot(user, tripId, spotId);
    await this.prisma.spot.delete({ where: { id: spotId } });
  }

  private async assertTripOwned(
    user: AuthenticatedUser,
    tripId: string,
  ): Promise<void> {
    const trip = await this.prisma.trip.findFirst({
      where: { id: tripId, userId: user.id },
      select: { id: true },
    });
    if (!trip) {
      throw new NotFoundException(MessageCode.TRIP_NOT_FOUND);
    }
  }

  private async requireSpot(
    user: AuthenticatedUser,
    tripId: string,
    spotId: string,
  ): Promise<{ id: string; name: string; lat: number; lng: number; isCustomName: boolean }> {
    await this.assertTripOwned(user, tripId);
    const spot = await this.prisma.spot.findFirst({
      where: { id: spotId, tripId },
      select: { id: true, name: true, lat: true, lng: true, isCustomName: true },
    });
    if (!spot) {
      throw new NotFoundException(MessageCode.SPOT_NOT_FOUND);
    }
    return spot;
  }
}
