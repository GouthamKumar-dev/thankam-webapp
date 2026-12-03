import { IsNotEmpty, IsObject, IsString, Matches } from 'class-validator';

export class UpsertSettingDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'key must not be blank' })
  key!: string;

  @IsObject()
  value!: Record<string, unknown>;
}
