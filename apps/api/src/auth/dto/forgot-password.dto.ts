import { MessageCode } from '@travel-planner/shared';
import { IsEmail, IsIn, IsOptional } from 'class-validator';

export class ForgotPasswordDto {
  @IsEmail({}, { message: MessageCode.VALIDATION_EMAIL_INVALID })
  email!: string;

  @IsOptional()
  @IsIn(['vi', 'en'], { message: MessageCode.VALIDATION_INVALID_INPUT })
  locale?: 'vi' | 'en';
}
