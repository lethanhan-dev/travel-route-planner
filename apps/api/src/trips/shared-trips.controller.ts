import {
  Controller,
  Get,
  Header,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { SharedTrip, Trip } from '@travel-planner/shared';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser, JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { ShareRateLimitGuard } from './share-rate-limit.guard.js';
import { TripsService } from './trips.service.js';

@Controller('shared')
export class SharedTripsController {
  constructor(private readonly tripsService: TripsService) {}

  @Get(':shareToken')
  @UseGuards(ShareRateLimitGuard)
  @Header('Cache-Control', 'no-store')
  getShared(@Param('shareToken') shareToken: string): Promise<SharedTrip> {
    return this.tripsService.getSharedTrip(shareToken);
  }

  @Post(':shareToken/clone')
  @UseGuards(JwtAuthGuard)
  cloneShared(
    @CurrentUser() user: AuthenticatedUser,
    @Param('shareToken') shareToken: string,
  ): Promise<Trip> {
    return this.tripsService.cloneSharedTrip(user, shareToken);
  }
}
