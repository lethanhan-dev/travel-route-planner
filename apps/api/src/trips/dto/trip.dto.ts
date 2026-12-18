import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ClusteringAlgorithm } from '@travel-planner/shared';

export class GeoPointDto {
  @IsLatitude()
  @Type(() => Number)
  lat!: number;

  @IsLongitude()
  @Type(() => Number)
  lng!: number;
}

export class TripSettingsDto {
  @IsOptional()
  @IsEnum(ClusteringAlgorithm)
  algorithm?: ClusteringAlgorithm;

  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(10)
  @Type(() => Number)
  epsKm?: number;

  @IsOptional()
  @IsNumber()
  @Min(5)
  @Max(180)
  @Type(() => Number)
  sectorDeg?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(10)
  @Type(() => Number)
  coreRadiusKm?: number;
}

export class SpotInputDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @IsLatitude()
  @Type(() => Number)
  lat!: number;

  @IsLongitude()
  @Type(() => Number)
  lng!: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  openingHours?: string | null;

  @IsOptional()
  @IsBoolean()
  visited?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  manualClusterId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  clientId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  sortOrder?: number;
}

export class CreateTripDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  baseName?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => GeoPointDto)
  base?: GeoPointDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SpotInputDto)
  spots?: SpotInputDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => TripSettingsDto)
  settings?: TripSettingsDto;
}

export class UpdateTripDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  baseName?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => GeoPointDto)
  base?: GeoPointDto | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => TripSettingsDto)
  settings?: TripSettingsDto;
}

export class SeedDalatDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;
}

export class ClusterMetaInputDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  clusterKey!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  customName?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  customOrder?: string[];
}

export class ImportTripPayloadDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  baseName?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => GeoPointDto)
  base?: GeoPointDto | null;

  @IsOptional()
  @IsLatitude()
  @Type(() => Number)
  baseLat?: number | null;

  @IsOptional()
  @IsLongitude()
  @Type(() => Number)
  baseLng?: number | null;

  @IsOptional()
  @IsEnum(ClusteringAlgorithm)
  algorithm?: ClusteringAlgorithm;

  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(10)
  @Type(() => Number)
  epsKm?: number;

  @IsOptional()
  @IsNumber()
  @Min(5)
  @Max(180)
  @Type(() => Number)
  sectorDeg?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(10)
  @Type(() => Number)
  coreRadiusKm?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => TripSettingsDto)
  settings?: TripSettingsDto;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SpotInputDto)
  spots?: SpotInputDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClusterMetaInputDto)
  clusterMeta?: ClusterMetaInputDto[];
}

export class ImportTripDto {
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  version?: number;

  @ValidateNested()
  @Type(() => ImportTripPayloadDto)
  trip!: ImportTripPayloadDto;
}
