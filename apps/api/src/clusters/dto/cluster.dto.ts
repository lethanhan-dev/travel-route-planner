import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ClusteringAlgorithm } from '@travel-planner/shared';

export class ClusterKeyParamDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  clusterKey!: string;
}

export class RenameClusterDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  customName!: string;
}

export class ComputeClustersDto {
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
  @IsInt()
  @Min(1)
  @Max(50)
  @Type(() => Number)
  limit?: number;

  @IsOptional()
  @IsIn(['driving', 'walking'])
  profile?: 'driving' | 'walking';
}
