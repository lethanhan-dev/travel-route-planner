import { MessageCode } from '@travel-planner/shared';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class ChangePasswordDto {
  @IsOptional()
  @IsString({ message: MessageCode.VALIDATION_CURRENT_PASSWORD_INVALID })
  @MaxLength(72, { message: MessageCode.VALIDATION_CURRENT_PASSWORD_INVALID })
  currentPassword?: string;

  @IsString({ message: MessageCode.VALIDATION_PASSWORD_REQUIRED })
  @Length(8, 72, { message: MessageCode.VALIDATION_PASSWORD_LENGTH })
  newPassword!: string;
}
