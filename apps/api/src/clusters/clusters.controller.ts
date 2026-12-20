import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import type {
  ClusterMetaEntry,
  ComputeResult,
} from '@travel-planner/shared';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser, JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { ClustersService } from './clusters.service.js';
import {
  ComputeClustersDto,
  RenameClusterDto,
  ReorderClusterDto,
  UpdateClusterScheduleDto,
} from './dto/cluster.dto.js';

@Controller('trips/:tripId')
@UseGuards(JwtAuthGuard)
export class ClustersController {
  constructor(private readonly clustersService: ClustersService) {}

  @Put('clusters/:clusterKey')
  rename(
    @CurrentUser() user: AuthenticatedUser,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Param('clusterKey') clusterKey: string,
    @Body() dto: RenameClusterDto,
  ): Promise<ClusterMetaEntry> {
    return this.clustersService.rename(user, tripId, clusterKey, dto);
  }

  @Put('clusters/:clusterKey/order')
  reorder(
    @CurrentUser() user: AuthenticatedUser,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Param('clusterKey') clusterKey: string,
    @Body() dto: ReorderClusterDto,
  ): Promise<ClusterMetaEntry> {
    return this.clustersService.reorder(user, tripId, clusterKey, dto);
  }

  @Put('clusters/:clusterKey/schedule')
  updateSchedule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Param('clusterKey') clusterKey: string,
    @Body() dto: UpdateClusterScheduleDto,
  ): Promise<ClusterMetaEntry> {
    return this.clustersService.updateSchedule(user, tripId, clusterKey, dto);
  }

  @Post('compute')
  @HttpCode(HttpStatus.OK)
  compute(
    @CurrentUser() user: AuthenticatedUser,
    @Param('tripId', ParseUUIDPipe) tripId: string,
    @Body() dto: ComputeClustersDto,
  ): Promise<ComputeResult> {
    return this.clustersService.compute(user, tripId, dto);
  }
}
