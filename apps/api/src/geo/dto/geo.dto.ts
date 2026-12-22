import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { MessageCode } from '@travel-planner/shared';

export class ResolveLinkDto {
  @IsString()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  url!: string;
}

export class GeoPointQueryDto {
  @IsLatitude()
  @Type(() => Number)
  lat!: number;

  @IsLongitude()
  @Type(() => Number)
  lng!: number;
}

export class SearchQueryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  q!: string;

  @IsOptional()
  @IsLatitude()
  @Type(() => Number)
  lat?: number;

  @IsOptional()
  @IsLongitude()
  @Type(() => Number)
  lng?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  @Type(() => Number)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  sessionToken?: string;
}

export class PlaceDetailsQueryDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_.:=-]{4,512}$/)
  placeId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  sessionToken?: string;
}

export class PoiQueryDto {
  @IsLatitude({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  south!: number;

  @IsLongitude({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  west!: number;

  @IsLatitude({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  north!: number;

  @IsLongitude({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  east!: number;

  @IsOptional()
  @IsInt({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit?: number;
}

export class RouteStopDto {
  @IsLatitude()
  @Type(() => Number)
  lat!: number;

  @IsLongitude()
  @Type(() => Number)
  lng!: number;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;
}

export class RouteRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => RouteStopDto)
  stops!: RouteStopDto[];

  @IsOptional()
  @IsIn(['driving', 'walking'])
  profile?: 'driving' | 'walking';
}
