import { TemplateStyle } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
  ValidateNested,
  Allow,
} from 'class-validator';

class QuotationLineDto {
  @Allow()
  serviceDetails?: unknown | null;

  @Allow()
  privateOperationalNotes?: string | null;
  @IsOptional() @IsUUID()
  id?: string;

  @IsOptional() @IsString()
  clientId?: string;

  @Allow()
  sectionId?: string | null;

  @IsOptional() @IsInt() @Min(0)
  presentationSortOrder?: number | null;
  @IsOptional()
  @IsIn(['PER_PERSON', 'FIXED'])
  groupPricingMode?: string;

  @IsOptional()
  @IsString()
  pricingGroupId?: string;

  @IsOptional()
  @IsIn(['GROUP', 'GROUP_DISH', 'ITEM', 'SERVICE'])
  pricingKind?: string;

  @IsOptional()
  @IsUUID()
  itemId?: string;

  @IsString()
  name!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  quantity!: number;

  @IsOptional()
  @IsString()
  unit?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitPrice!: number;
}

export class CreateQuotationDto {
  @IsOptional() @IsInt() @IsIn([1])
  presentationSchemaVersion?: number;

  // The full collection is validated as a graph in the transactional service.
  @IsOptional() @IsArray()
  @Allow()
  presentationSections?: Array<{ id?: string; clientId?: string; parentId?: string | null; title: string; description?: string | null; sortOrder: number }>;

  @IsOptional() @IsArray() @IsUUID('all', { each: true })
  removeItemIds?: string[];
  @IsString()
  @IsNotEmpty()
  @Length(2, 120)
  customerName!: string;

  @IsString()
  @IsNotEmpty()
  customerPhone!: string;

  @IsOptional()
  @IsString()
  customerEmail?: string;

  @IsOptional()
  @IsString()
  customerAddress?: string;

  @IsDateString()
  eventDate!: string;

  @IsString()
  @IsNotEmpty()
  @Length(2, 120)
  eventType!: string;

  @IsString()
  @IsNotEmpty()
  @Length(2, 160)
  venue!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  guestCount!: number;

  @IsOptional()
  @IsUUID()
  menuId?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => QuotationLineDto)
  items!: QuotationLineDto[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  discountAmount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  extraChargesAmount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  gstPercent?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  terms?: string;

  @IsOptional()
  @IsIn(['COMPANY_DEFAULT', 'CUSTOM'])
  paymentPolicyMode?: 'COMPANY_DEFAULT' | 'CUSTOM';

  @IsOptional()
  @IsEnum(TemplateStyle)
  templateStyle?: TemplateStyle;
}

export { QuotationLineDto };
