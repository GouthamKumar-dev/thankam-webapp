import { IsOptional, IsString } from 'class-validator';

export class InitiateAgreementDto {
  @IsOptional()
  @IsString()
  pdfBase64?: string;

  @IsOptional()
  @IsString()
  pdfFilename?: string;
}
