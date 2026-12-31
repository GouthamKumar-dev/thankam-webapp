import { IsString, MaxLength } from 'class-validator';

export class ItemAliasDto {
  @IsString()
  @MaxLength(160)
  alias!: string;
}
