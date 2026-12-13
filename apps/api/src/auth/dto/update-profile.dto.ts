import { IsString, Length } from 'class-validator';

export class UpdateProfileDto {
  @IsString({ message: 'Tên hiển thị không hợp lệ.' })
  @Length(1, 80, { message: 'Tên hiển thị phải có từ 1 đến 80 ký tự.' })
  displayName!: string;
}
