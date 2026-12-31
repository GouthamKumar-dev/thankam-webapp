import { IsIn, IsInt, Min, IsOptional, IsString, MinLength } from 'class-validator';

export class RespondPortalQuotationDto {
  @IsInt()
  @Min(1)
  reviewVersion!: number;
  @IsIn(['ACCEPT', 'DECLINE', 'INTERESTED'])
  action!: 'ACCEPT' | 'DECLINE' | 'INTERESTED';

  @IsOptional()
  @IsString()
  @MinLength(2)
  reason?: string;
}

