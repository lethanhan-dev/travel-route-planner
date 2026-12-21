import { MessageCode } from '@travel-planner/shared';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ResetPasswordDto {
  @IsString({ message: MessageCode.VALIDATION_INVALID_INPUT })
  @MinLength(16, { message: MessageCode.VALIDATION_INVALID_INPUT })
  @MaxLength(128, { message: MessageCode.VALIDATION_INVALID_INPUT })
  token!: string;

  @IsString({ message: MessageCode.VALIDATION_PASSWORD_REQUIRED })
  @MinLength(8, { message: MessageCode.VALIDATION_PASSWORD_LENGTH })
  @MaxLength(72, { message: MessageCode.VALIDATION_PASSWORD_LENGTH })
  newPassword!: string;
}
