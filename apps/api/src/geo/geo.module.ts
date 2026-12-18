import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GeoController } from './geo.controller.js';
import { GeoRateLimitGuard } from './geo-rate-limit.guard.js';
import { GeocodingService } from './geocoding.service.js';
import { HttpClient } from './http-client.js';
import { LinkResolverService } from './link-resolver.service.js';
import { PoiService } from './poi.service.js';
import { RoutingService } from './routing.service.js';

@Module({
  imports: [AuthModule],
  controllers: [GeoController],
  providers: [
    HttpClient,
    LinkResolverService,
    GeocodingService,
    RoutingService,
    PoiService,
    GeoRateLimitGuard,
  ],
  exports: [LinkResolverService, GeocodingService, RoutingService, PoiService, GeoRateLimitGuard],
})
export class GeoModule {}
