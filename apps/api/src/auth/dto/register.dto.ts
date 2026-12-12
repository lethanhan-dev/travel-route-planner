import { IsEmail, IsString, Length, MaxLength } from 'class-validator';

export class RegisterDto {
  @IsEmail({}, { message: 'email phải là địa chỉ email hợp lệ' })
  @MaxLength(254)
  email!: string;

  @IsString()
  @Length(8, 72, { message: 'mật khẩu phải có từ 8 đến 72 ký tự' })
  password!: string;

  @IsString()
  @Length(1, 80)
  displayName!: string;
}
