import { IsBoolean, IsEmail, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class RegisterDto {
  @IsEmail({}, { message: 'Email không hợp lệ. Vui lòng kiểm tra lại.' })
  @MaxLength(254, { message: 'Email không được vượt quá 254 ký tự.' })
  email!: string;

  @IsString({ message: 'Mật khẩu không hợp lệ.' })
  @Length(8, 72, { message: 'Mật khẩu phải có từ 8 đến 72 ký tự.' })
  password!: string;

  @IsString({ message: 'Tên hiển thị không hợp lệ.' })
  @Length(1, 80, { message: 'Tên hiển thị phải có từ 1 đến 80 ký tự.' })
  displayName!: string;

  @IsOptional()
  @IsBoolean({ message: 'Ghi nhớ đăng nhập không hợp lệ.' })
  rememberMe?: boolean;
}
