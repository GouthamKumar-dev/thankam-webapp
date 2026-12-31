import { IsInt, IsUUID, Max, Min } from 'class-validator';

export class RespondAgreementDto {
  @IsUUID('all')
  agreementId!: string;

  @IsInt()
  @Min(1)
  @Max(2147483647)
  commercialVersion!: number;
}
