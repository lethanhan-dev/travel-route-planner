import {
  IsBoolean,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import { MAX_TRIP_DAYS, MessageCode } from '@travel-planner/shared';

export class CreateSpotDto {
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
  @IsInt()
  @Min(0)
  @Type(() => Number)
  sortOrder?: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Min(1, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Max(MAX_TRIP_DAYS, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  dayNumber?: number | null;
}

export class UpdateSpotDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @IsOptional()
  @IsLatitude()
  @Type(() => Number)
  lat?: number;

  @IsOptional()
  @IsLongitude()
  @Type(() => Number)
  lng?: number;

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
  @IsInt()
  @Min(0)
  @Type(() => Number)
  sortOrder?: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @Min(1, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Max(MAX_TRIP_DAYS, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @Type(() => Number)
  dayNumber?: number | null;
}
