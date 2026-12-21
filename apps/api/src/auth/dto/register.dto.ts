import { MessageCode } from '@travel-planner/shared';
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class RegisterDto {
  @IsEmail({}, { message: MessageCode.VALIDATION_EMAIL_INVALID })
  @MaxLength(254, { message: MessageCode.VALIDATION_EMAIL_INVALID })
  email!: string;

  @IsString({ message: MessageCode.VALIDATION_PASSWORD_REQUIRED })
  @Length(8, 72, { message: MessageCode.VALIDATION_PASSWORD_LENGTH })
  password!: string;

  @IsString({ message: MessageCode.VALIDATION_DISPLAY_NAME_REQUIRED })
  @Length(1, 80, { message: MessageCode.VALIDATION_DISPLAY_NAME_LENGTH })
  displayName!: string;

  @IsOptional()
  @IsBoolean({ message: MessageCode.VALIDATION_INVALID_INPUT })
  rememberMe?: boolean;

  @IsOptional()
  @IsIn(['vi', 'en'], { message: MessageCode.VALIDATION_INVALID_INPUT })
  locale?: 'vi' | 'en';
}

