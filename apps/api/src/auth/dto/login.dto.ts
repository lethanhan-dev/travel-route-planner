import { MessageCode } from '@travel-planner/shared';
import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class LoginDto {
  @IsEmail({}, { message: MessageCode.VALIDATION_EMAIL_INVALID })
  @MaxLength(254, { message: MessageCode.VALIDATION_EMAIL_INVALID })
  email!: string;

  @IsString({ message: MessageCode.VALIDATION_PASSWORD_REQUIRED })
  @MaxLength(72, { message: MessageCode.VALIDATION_PASSWORD_LENGTH })
  password!: string;

  @IsOptional()
  @IsBoolean({ message: MessageCode.VALIDATION_INVALID_INPUT })
  rememberMe?: boolean;
}
