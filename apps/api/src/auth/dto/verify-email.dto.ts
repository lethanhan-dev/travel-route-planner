import { MessageCode } from '@travel-planner/shared';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class VerifyEmailDto {
  @IsString({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @MinLength(16, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @MaxLength(128, { message: MessageCode.VALIDATION_INVALID_INPUT })
  token!: string;
}

export class ResendVerificationDto {
  @IsOptional()
  @IsIn(['vi', 'en'], { message: MessageCode.VALIDATION_INVALID_INPUT })
  locale?: 'vi' | 'en';
}
