import { MessageCode } from '@travel-planner/shared';
import { IsString, Length } from 'class-validator';

export class UpdateProfileDto {
  @IsString({ message: MessageCode.VALIDATION_DISPLAY_NAME_REQUIRED })
  @Length(1, 80, { message: MessageCode.VALIDATION_DISPLAY_NAME_LENGTH })
  displayName!: string;
}
