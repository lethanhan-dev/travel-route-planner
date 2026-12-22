import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import type {
  GeoSearchResult,
  MapPoi,
  PlaceDetailsResult,
  ResolvedMapLink,
  RoutePlan,
} from '@travel-planner/shared';
import { GeoRateLimitGuard } from './geo-rate-limit.guard.js';
import { GeocodingService } from './geocoding.service.js';
import {
  PlaceDetailsQueryDto,
  PoiQueryDto,
  ResolveLinkDto,
  RouteRequestDto,
  SearchQueryDto,
} from './dto/geo.dto.js';
import { LinkResolverService } from './link-resolver.service.js';
import { PoiService } from './poi.service.js';
import { RoutingService } from './routing.service.js';
import { VietmapPlacesService } from './vietmap-places.service.js';

@Controller('geo')
@UseGuards(GeoRateLimitGuard)
export class GeoController {
  constructor(
    private readonly linkResolver: LinkResolverService,
    private readonly geocoding: GeocodingService,
    private readonly routing: RoutingService,
    private readonly poi: PoiService,
    private readonly vietmapPlaces: VietmapPlacesService,
  ) {}

  @Post('resolve-link')
  resolveLink(@Body() dto: ResolveLinkDto): Promise<ResolvedMapLink> {
    return this.linkResolver.resolve(dto.url);
  }

  @Get('search')
  search(@Query() query: SearchQueryDto): Promise<GeoSearchResult[]> {
    return this.geocoding.search(query.q, {
      lat: query.lat,
      lng: query.lng,
      limit: query.limit,
      sessionToken: query.sessionToken,
    });
  }

  @Get('place-details')
  placeDetails(@Query() query: PlaceDetailsQueryDto): Promise<PlaceDetailsResult> {
    return this.vietmapPlaces.getPlaceDetails(query.placeId);
  }

  @Post('route')
  route(@Body() dto: RouteRequestDto): Promise<RoutePlan> {
    return this.routing.route(dto);
  }

  @Get('pois')
  pois(@Query() query: PoiQueryDto): Promise<MapPoi[]> {
    return this.poi.listPois(query);
  }
}
