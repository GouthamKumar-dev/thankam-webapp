import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { CategoriesService } from '../categories/categories.service';
import { CreateQuotationDto } from './dto/create-quotation.dto';
import { RejectAgreementDto } from './dto/reject-agreement.dto';
import { RespondAgreementDto } from './dto/respond-agreement.dto';
import { RespondPortalQuotationDto } from './dto/respond-portal-quotation.dto';
import { RequestCustomerOtpDto } from './dto/request-customer-otp.dto';
import { VerifyCustomerOtpDto } from './dto/verify-customer-otp.dto';
import { CurrentCustomerPhone } from './decorators/current-customer-phone.decorator';
import { CustomerPortalAuthGuard } from './guards/customer-portal-auth.guard';
import { QuotationsService } from './quotations.service';
import { presentQuotation } from './quotation-presentation';
import { projectCustomerQuotation } from './quotation-customer-presentation';
import { customerQuotation } from './customer-projection';
import { resolveApplicableAgreementTerms } from './agreement-snapshot-v2';

@Controller('portal')
export class QuotationsPublicController {
  constructor(
    private readonly quotationsService: QuotationsService,
    private readonly categoriesService: CategoriesService,
  ) {}

  @Get('catalog')
  catalog() {
    return this.categoriesService.findPublicTree();
  }

  @Get('templates')
  templates() {
    return this.quotationsService.getTemplates();
  }

  @Get('website-content')
  websiteContent() {
    return this.quotationsService.getPublicWebsiteContent();
  }

  @Post('quotation-request')
  @UseGuards(CustomerPortalAuthGuard)
  createQuotationRequest(
    @Body() dto: CreateQuotationDto,
    @CurrentCustomerPhone() phone: string,
  ) {
    return this.quotationsService.createPublicRequest(dto, phone);
  }

  @Post('auth/request-otp')
  requestOtp(@Body() dto: RequestCustomerOtpDto) {
    return this.quotationsService.requestCustomerOtp(dto.phone, dto.channel);
  }

  @Post('auth/resend-otp')
  resendOtp(@Body() body: { phone: string; channel?: string }) {
    return this.quotationsService.resendCustomerOtp(body.phone, body.channel);
  }

  @Post('auth/verify-otp')
  verifyOtp(@Body() dto: VerifyCustomerOtpDto) {
    return this.quotationsService.verifyCustomerOtp(
      dto.phone,
      dto.otp,
      dto.name,
      dto.email,
      dto.msg91Token,
    );
  }

  @Get('quotations/my')
  @UseGuards(CustomerPortalAuthGuard)
  async myQuotations(@CurrentCustomerPhone() phone: string) {
    const quotations = await this.quotationsService.getMyPortalQuotations(phone);
    const structuredEnabled =
      process.env.QUOTATION_PRESENTATION_FOUNDATION === 'true';
    const filtered = quotations.filter((quotation) =>
      structuredEnabled
        ? quotation.presentationSchemaVersion == null ||
          quotation.presentationSchemaVersion === 1
        : quotation.presentationSchemaVersion == null,
    );
    const termsList =
      typeof this.quotationsService.resolveApplicableTermsBatch === 'function'
        ? await this.quotationsService.resolveApplicableTermsBatch(filtered)
        : filtered.map((q) =>
            resolveApplicableAgreementTerms(q as any, null, {
              failClosedOnMissing: false,
              quotationTotal: (q as any).grandTotal ?? null,
            }),
          );
    return filtered.map((quotation, index) => ({
      ...customerQuotation(quotation),
      applicableTerms: termsList[index],
      presentationSchemaVersion: quotation.presentationSchemaVersion ?? null,
      presentation: presentQuotation(quotation),
      ...(structuredEnabled && quotation.presentationSchemaVersion === 1
        ? { structuredPresentation: projectCustomerQuotation(quotation as any) }
        : {}),
    }));
  }

  @Get('quotations/my/:id')
  @UseGuards(CustomerPortalAuthGuard)
  async myQuotationById(
    @CurrentCustomerPhone() phone: string,
    @Param('id') id: string,
  ) {
    const quotation = await this.quotationsService.getMyPortalQuotationById(phone, id);
    const structuredEnabled =
      process.env.QUOTATION_PRESENTATION_FOUNDATION === 'true';
    if (quotation.presentationSchemaVersion != null) {
      if (
        !structuredEnabled ||
        quotation.presentationSchemaVersion !== 1
      ) {
        throw new BadRequestException(
          'Structured quotation presentation is not yet available',
        );
      }
    }
    const applicableTerms =
      typeof this.quotationsService.getApplicableTermsForQuotation === 'function'
        ? await this.quotationsService.getApplicableTermsForQuotation(quotation)
        : resolveApplicableAgreementTerms(quotation as any, null, {
            failClosedOnMissing: false,
            quotationTotal: (quotation as any).grandTotal ?? null,
          });
    return {
      ...customerQuotation(quotation),
      applicableTerms,
      presentationSchemaVersion: quotation.presentationSchemaVersion ?? null,
      presentation: presentQuotation(quotation),
      ...(structuredEnabled && quotation.presentationSchemaVersion === 1
        ? { structuredPresentation: projectCustomerQuotation(quotation as any) }
        : {}),
    };
  }

  @Get('quotations/my/:id/pdf')
  @UseGuards(CustomerPortalAuthGuard)
  async downloadMyQuotationPdf(
    @CurrentCustomerPhone() phone: string,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.quotationsService.generatePortalPdfStream(phone, id, 'QUOTATION');
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Get('quotations/my/:id/html')
  @UseGuards(CustomerPortalAuthGuard)
  myQuotationHtml(@CurrentCustomerPhone() phone: string, @Param('id') id: string) {
    return this.quotationsService.getMyPortalQuotationHtml(phone, id);
  }

  @Get('quotations/my/:id/reference-images/:imageId/content')
  @UseGuards(CustomerPortalAuthGuard)
  async getMyQuotationReferenceImageContent(
    @CurrentCustomerPhone() phone: string,
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @Res() res: Response,
  ) {
    const img = await this.quotationsService.getPortalReferenceImageContent(phone, id, imageId);
    res.set({
      'Content-Type': img.mimeType,
      'Content-Length': img.buffer.length,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(img.buffer);
  }

  @Get('quotations/my/:id/agreement-pdf')
  @UseGuards(CustomerPortalAuthGuard)
  async downloadMyQuotationAgreementPdf(
    @CurrentCustomerPhone() phone: string,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.quotationsService.generatePortalPdfStream(phone, id, 'AGREEMENT');
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Patch('quotations/my/:id')
  @UseGuards(CustomerPortalAuthGuard)
  updateMyQuotation(
    @CurrentCustomerPhone() phone: string,
    @Param('id') id: string,
    @Body() dto: CreateQuotationDto,
  ) {
    return this.quotationsService.updateMyPortalQuotation(phone, id, dto);
  }

  @Post('quotations/my/:id/respond')
  @UseGuards(CustomerPortalAuthGuard)
  respondToMyQuotation(
    @CurrentCustomerPhone() phone: string,
    @Param('id') id: string,
    @Body() dto: RespondPortalQuotationDto,
  ) {
    return this.quotationsService.respondMyPortalQuotation(
      phone,
      id,
      dto.action,
      dto.reason,
      dto.reviewVersion,
    );
  }

  @Get('quotations/my/:id/agreement-html')
  @UseGuards(CustomerPortalAuthGuard)
  myQuotationAgreementHtml(
    @CurrentCustomerPhone() phone: string,
    @Param('id') id: string,
  ) {
    return this.quotationsService.getMyPortalAgreementHtml(phone, id);
  }

  @Post('quotations/my/:id/agreement/accept')
  @UseGuards(CustomerPortalAuthGuard)
  acceptMyQuotationAgreement(
    @CurrentCustomerPhone() phone: string,
    @Param('id') id: string,
    @Body() dto: RespondAgreementDto,
  ) {
    return this.quotationsService.acceptMyPortalAgreement(
      phone,
      id,
      dto.agreementId,
      dto.commercialVersion,
    );
  }

  @Post('quotations/my/:id/agreement/reject')
  @UseGuards(CustomerPortalAuthGuard)
  rejectMyQuotationAgreement(
    @CurrentCustomerPhone() phone: string,
    @Param('id') id: string,
    @Body() dto: RejectAgreementDto,
  ) {
    return this.quotationsService.rejectMyPortalAgreement(
      phone,
      id,
      dto.reason,
      dto.agreementId,
      dto.commercialVersion,
    );
  }
}
