import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ExportFormat, type Trip, type TripShareStatus } from '@travel-planner/shared';
import type { Response } from 'express';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser, JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import {
  BatchAssignSpotDaysDto,
  CreateTripDto,
  ImportTripDto,
  SeedDalatDto,
  TripSettingsDto,
  UpdateTripDto,
  UpdateTripShareDto,
} from './dto/trip.dto.js';
import { TripsService } from './trips.service.js';

@Controller('trips')
@UseGuards(JwtAuthGuard)
export class TripsController {
  constructor(private readonly tripsService: TripsService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser): Promise<Trip[]> {
    return this.tripsService.list(user);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTripDto,
  ): Promise<Trip> {
    return this.tripsService.create(user, dto);
  }

  @Post('seed/dalat')
  seedDalat(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SeedDalatDto,
  ): Promise<Trip> {
    return this.tripsService.seedDalat(user, dto);
  }

  @Post('seed/:templateId')
  seedTemplate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('templateId') templateId: string,
    @Body() dto: SeedDalatDto,
  ): Promise<Trip> {
    return this.tripsService.seedTemplate(user, templateId, dto);
  }

  @Post('import')
  import(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ImportTripDto,
  ): Promise<Trip> {
    return this.tripsService.import(user, dto);
  }

  @Get(':id')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Trip> {
    return this.tripsService.get(user, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTripDto,
  ): Promise<Trip> {
    return this.tripsService.update(user, id, dto);
  }

  @Put(':id/settings')
  updateSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TripSettingsDto,
  ): Promise<Trip> {
    return this.tripsService.updateSettings(user, id, dto);
  }

  @Put(':id/spots/days')
  batchAssignSpotDays(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BatchAssignSpotDaysDto,
  ): Promise<Trip> {
    return this.tripsService.batchAssignSpotDays(user, id, dto);
  }

  @Delete(':id/days/:dayNumber')
  deleteDay(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('dayNumber') dayNumber: string,
  ): Promise<Trip> {
    return this.tripsService.deleteDay(user, id, dayNumber);
  }

  @Post(':id/share')
  @HttpCode(HttpStatus.OK)
  updateShare(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTripShareDto,
  ): Promise<TripShareStatus> {
    return this.tripsService.updateShare(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.tripsService.remove(user, id);
  }

  @Get(':id/export')
  async export(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const resolved = parseExportFormat(format);
    const result = await this.tripsService.export(user, id, resolved);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`,
    );
    return result.body;
  }
}

export function parseExportFormat(format: string | undefined): ExportFormat {
  return format?.toLowerCase() === ExportFormat.CSV
    ? ExportFormat.CSV
    : ExportFormat.JSON;
}
