import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class LoginDto {
  @IsEmail({}, { message: 'Email không hợp lệ. Vui lòng kiểm tra lại.' })
  @MaxLength(254, { message: 'Email không được vượt quá 254 ký tự.' })
  email!: string;

  @IsString({ message: 'Mật khẩu không hợp lệ.' })
  @MaxLength(72, { message: 'Mật khẩu không được vượt quá 72 ký tự.' })
  password!: string;

  @IsOptional()
  @IsBoolean({ message: 'Ghi nhớ đăng nhập không hợp lệ.' })
  rememberMe?: boolean;
}
