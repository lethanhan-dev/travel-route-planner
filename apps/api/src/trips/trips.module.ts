import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ShareRateLimitGuard } from './share-rate-limit.guard.js';
import { SharedTripsController } from './shared-trips.controller.js';
import { TripsController } from './trips.controller.js';
import { TripsService } from './trips.service.js';

@Module({
  imports: [AuthModule],
  controllers: [TripsController, SharedTripsController],
  providers: [TripsService, ShareRateLimitGuard],
  exports: [TripsService, ShareRateLimitGuard],
})
export class TripsModule {}
