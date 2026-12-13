import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class ChangePasswordDto {
  @IsOptional()
  @IsString({ message: 'Mật khẩu hiện tại không hợp lệ.' })
  @MaxLength(72, { message: 'Mật khẩu hiện tại không được vượt quá 72 ký tự.' })
  currentPassword?: string;

  @IsString({ message: 'Mật khẩu mới không hợp lệ.' })
  @Length(8, 72, { message: 'Mật khẩu mới phải có từ 8 đến 72 ký tự.' })
  newPassword!: string;
}
