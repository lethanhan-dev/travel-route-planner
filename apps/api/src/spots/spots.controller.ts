import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { Spot } from '@travel-planner/shared';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser, JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { CreateSpotDto, UpdateSpotDto } from './dto/spot.dto.js';
import { SpotsService } from './spots.service.js';

@Controller('trips/:tripId/spots')
@UseGuards(JwtAuthGuard)
export class SpotsController {
  constructor(private readonly spotsService: SpotsService) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body() dto: CreateSpotDto,
  ): Promise<Spot> {
    return this.spotsService.create(user, tripId, dto);
  }

  @Patch(':spotId')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Param('spotId', ParseUUIDPipe) spotId: string,
    @Body() dto: UpdateSpotDto,
  ): Promise<Spot> {
    return this.spotsService.update(user, tripId, spotId, dto);
  }

  @Delete(':spotId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Param('spotId', ParseUUIDPipe) spotId: string,
  ): Promise<void> {
    await this.spotsService.remove(user, tripId, spotId);
  }
}
