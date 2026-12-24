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
  IsUUID,
  Max,
  MaxLength,
  Matches,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ClusteringAlgorithm, MAX_TRIP_DAYS, MessageCode } from '@travel-planner/shared';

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

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;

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
  isCustomName?: boolean;

  @IsOptional()
  @IsBoolean()
  visited?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  manualClusterId?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Min(1, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Max(MAX_TRIP_DAYS, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  dayNumber?: number | null;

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
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: MessageCode.VALIDATION_INVALID_INPUT })
  startDate?: string | null;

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
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: MessageCode.VALIDATION_INVALID_INPUT })
  startDate?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => GeoPointDto)
  base?: GeoPointDto | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => TripSettingsDto)
  settings?: TripSettingsDto;
}

export class UpdateTripShareDto {
  @IsBoolean({ message: MessageCode.VALIDATION_INVALID_INPUT })
  enabled!: boolean;

  @IsOptional()
  @IsBoolean({ message: MessageCode.VALIDATION_INVALID_INPUT })
  regenerate?: boolean;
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

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Min(1, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Max(MAX_TRIP_DAYS, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  dayNumber?: number | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: MessageCode.VALIDATION_INVALID_INPUT })
  startTime?: string | null;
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
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: MessageCode.VALIDATION_INVALID_INPUT })
  startDate?: string | null;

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

export class SpotDayAssignmentDto {
  @IsUUID(undefined, { message: MessageCode.VALIDATION_INVALID_INPUT })
  spotId!: string;

  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Min(1, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Max(MAX_TRIP_DAYS, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  dayNumber!: number | null;
}

export class DayStartTimeDto {
  @IsInt({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Min(1, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Max(MAX_TRIP_DAYS, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  dayNumber!: number;

  @ValidateIf((_, value) => value !== null)
  @IsString({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: MessageCode.VALIDATION_INVALID_INPUT })
  startTime!: string | null;
}

export class BatchAssignSpotDaysDto {
  @IsArray({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @ArrayMaxSize(200, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @ValidateNested({ each: true })
  @Type(() => SpotDayAssignmentDto)
  assignments!: SpotDayAssignmentDto[];

  @IsOptional()
  @IsBoolean({ message: MessageCode.VALIDATION_INVALID_INPUT })
  clearLegacyClusterDays?: boolean;

  @IsOptional()
  @IsArray({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @ArrayMaxSize(MAX_TRIP_DAYS, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @ValidateNested({ each: true })
  @Type(() => DayStartTimeDto)
  dayStartTimes?: DayStartTimeDto[];
}
