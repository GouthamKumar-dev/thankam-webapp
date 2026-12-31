import { IsUUID } from 'class-validator';

export class ItemSecondaryCategoryDto {
  @IsUUID()
  categoryId!: string;
}
