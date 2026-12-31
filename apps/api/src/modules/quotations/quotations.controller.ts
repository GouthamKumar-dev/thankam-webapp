import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { QuotationStatus, Role } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { JwtUser } from '../../common/types/jwt-user.type';
import { CustomerRequestQueryDto } from './dto/customer-request-query.dto';
import { CreateQuotationDto } from './dto/create-quotation.dto';
import { InitiateAgreementDto } from './dto/initiate-agreement.dto';
import { UpdateCustomerRequestStatusDto } from './dto/update-customer-request-status.dto';
import { UpdateQuotationDto } from './dto/update-quotation.dto';
import { QuotationsService } from './quotations.service';
import { presentQuotation } from './quotation-presentation';
import {
  MAX_REFERENCE_IMAGE_BYTES,
  serializeQuotationReferenceImage,
  type ReferenceTargetType,
} from './quotation-reference-images';
import type { ApplyEventTemplateInput, EventTemplateWriteInput } from './event-quotation-templates';

@Controller('quotations')
@UseGuards(JwtAuthGuard, RolesGuard)
export class QuotationsController {
  constructor(private readonly quotationsService: QuotationsService) {}

  @Post()
  @Roles(Role.ADMIN)
  create(@Body() dto: CreateQuotationDto, @CurrentUser() user: JwtUser) {
    return this.quotationsService.create(dto, user.sub);
  }

  @Get()
  findAll(@Query() query: PaginationQueryDto) {
    return this.quotationsService.findAll(query);
  }

  @Get('customer-requests')
  @Roles(Role.ADMIN)
  findCustomerRequests(@Query() query: CustomerRequestQueryDto) {
    return this.quotationsService.findCustomerRequests(query);
  }

  @Get('templates/all')
  templates() {
    return this.quotationsService.getTemplates();
  }

  @Get('presentation-capability')
  @Roles(Role.ADMIN)
  presentationCapability() {
    return { structuredDrafts: process.env.QUOTATION_PRESENTATION_FOUNDATION === 'true', schemaVersion: 1 };
  }

  @Post('payment-terms/validate')
  @Roles(Role.ADMIN)
  validatePaymentTerms(
    @Body() body: { terms?: string | null; paymentPolicyMode?: string | null; quotationTotal?: number | string | null },
  ) {
    return this.quotationsService.evaluateQuotationPaymentPolicy(body);
  }

  // ─── Reusable Event Quotation Templates (placed before :id routes) ──────────

  @Get('event-templates')
  @Roles(Role.ADMIN)
  listEventTemplates(
    @Query('search') search?: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.quotationsService.listEventTemplates({
      search,
      includeArchived: includeArchived === 'true',
    });
  }

  @Post('event-templates')
  @Roles(Role.ADMIN)
  createEventTemplate(
    @Body() body: EventTemplateWriteInput,
    @CurrentUser() user: JwtUser,
  ) {
    return this.quotationsService.createEventTemplate(body, user.sub);
  }

  @Get('event-templates/:templateId')
  @Roles(Role.ADMIN)
  getEventTemplate(@Param('templateId') templateId: string) {
    return this.quotationsService.getEventTemplate(templateId);
  }

  @Patch('event-templates/:templateId')
  @Roles(Role.ADMIN)
  updateEventTemplate(
    @Param('templateId') templateId: string,
    @Body() body: Partial<EventTemplateWriteInput> & { isArchived?: boolean },
  ) {
    return this.quotationsService.updateEventTemplate(templateId, body);
  }

  @Post('event-templates/:templateId/duplicate')
  @Roles(Role.ADMIN)
  duplicateEventTemplate(
    @Param('templateId') templateId: string,
    @Body() body: { name?: string },
    @CurrentUser() user: JwtUser,
  ) {
    return this.quotationsService.duplicateEventTemplate(templateId, user.sub, body?.name);
  }

  @Delete('event-templates/:templateId')
  @Roles(Role.ADMIN)
  deleteEventTemplate(@Param('templateId') templateId: string) {
    return this.quotationsService.deleteEventTemplate(templateId);
  }

  @Post('event-templates/:templateId/apply')
  @Roles(Role.ADMIN)
  applyEventTemplate(
    @Param('templateId') templateId: string,
    @Body() body: ApplyEventTemplateInput,
    @CurrentUser() user: JwtUser,
  ) {
    return this.quotationsService.applyEventTemplate(templateId, body, user.sub);
  }

  @Post('event-templates/:templateId/images/upload')
  @Roles(Role.ADMIN)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_REFERENCE_IMAGE_BYTES },
    }),
  )
  uploadEventTemplateImage(
    @Param('templateId') templateId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body()
    body: {
      targetType: ReferenceTargetType;
      targetId: string;
      caption?: string;
      isCustomerVisible?: string | boolean;
    },
    @CurrentUser() user: JwtUser,
  ) {
    return this.quotationsService.uploadEventTemplateImage(templateId, user.sub, {
      targetType: body.targetType,
      targetId: body.targetId,
      file,
      caption: body.caption,
      isCustomerVisible: body.isCustomerVisible === true || body.isCustomerVisible === 'true',
    });
  }

  @Delete('event-templates/:templateId/images/:imageId')
  @Roles(Role.ADMIN)
  removeEventTemplateImage(
    @Param('templateId') templateId: string,
    @Param('imageId') imageId: string,
  ) {
    return this.quotationsService.removeEventTemplateImage(templateId, imageId);
  }

  @Get('event-templates/:templateId/images/:imageId/content')
  @Roles(Role.ADMIN)
  async getEventTemplateImageContent(
    @Param('templateId') templateId: string,
    @Param('imageId') imageId: string,
    @Res() res: Response,
  ) {
    const img = await this.quotationsService.getEventTemplateImageContent(templateId, imageId);
    res.set({
      'Content-Type': img.mimeType,
      'Content-Length': img.buffer.length,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(img.buffer);
  }

  @Get(':id')
  async findOne(@Param('id') id: string, @CurrentUser() user?: JwtUser) {
    const quotation = await this.quotationsService.findOne(id);
    const notes = quotation.presentationSchemaVersion === 1 && user?.role === Role.ADMIN && process.env.QUOTATION_PRESENTATION_FOUNDATION === 'true' ? await this.quotationsService.getAdminPrivateNotes(id) : [];
    const items = quotation.items.map(item => ({ ...item, ...(notes.some(note => note.quotationItemId === item.id) ? { privateOperationalNotes: notes.find(note => note.quotationItemId === item.id)!.note } : {}) }));
    const referenceImages = Array.isArray((quotation as any).referenceImages)
      ? (quotation as any).referenceImages.map(serializeQuotationReferenceImage)
      : [];
    const quotationStructure = quotation.presentationSchemaVersion === 1 ? {
      schemaVersion: 1,
      sections: quotation.sections.map(({ id, parentId, title, description, sortOrder }) => ({ id, parentId, title, description, sortOrder })),
      placements: quotation.items.map(({ id, sectionId, presentationSortOrder }) => ({ quotationItemId: id, sectionId, presentationSortOrder })),
    } : null;
    return { ...quotation, items, referenceImages, presentation: presentQuotation(quotation), quotationStructure };
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  update(@Param('id') id: string, @Body() dto: UpdateQuotationDto) {
    const { expectedUpdatedAt, ...changes } = dto;
    return this.quotationsService.update(id, changes, expectedUpdatedAt ? new Date(expectedUpdatedAt) : undefined);
  }

  @Patch(':id/request-status')
  @Roles(Role.ADMIN)
  updateRequestStatus(
    @Param('id') id: string,
    @Body() dto: UpdateCustomerRequestStatusDto,
  ) {
    return this.quotationsService.updateCustomerRequestStatus(
      id,
      dto.requestStatus,
    );
  }

  @Post(':id/finalize')
  @Roles(Role.ADMIN)
  finalize(@Param('id') id: string) {
    return this.quotationsService.setStatus(id, QuotationStatus.FINALIZED);
  }

  @Post(':id/draft')
  @Roles(Role.ADMIN)
  draft(@Param('id') id: string) {
    return this.quotationsService.setStatus(id, QuotationStatus.DRAFT);
  }

  @Post(':id/duplicate')
  @Roles(Role.ADMIN)
  duplicate(@Param('id') id: string, @CurrentUser() user: JwtUser) {
    return this.quotationsService.duplicate(id, user.sub);
  }

  @Get(':id/pdf-data')
  pdfData(@Param('id') id: string) {
    return this.quotationsService.getPdfData(id);
  }

  @Get(':id/pdf')
  async downloadPdf(@Param('id') id: string, @Res() res: Response) {
    const { buffer, filename } = await this.quotationsService.generatePdfStream(id, 'QUOTATION');
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Get(':id/agreement-pdf')
  @Roles(Role.ADMIN)
  async downloadAgreementPdf(@Param('id') id: string, @Res() res: Response) {
    const { buffer, filename } = await this.quotationsService.generatePdfStream(id, 'AGREEMENT');
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Get(':id/print-html')
  printHtml(@Param('id') id: string) {
    return this.quotationsService.getPrintableHtml(id);
  }

  @Get(':id/agreement-html')
  @Roles(Role.ADMIN)
  agreementHtml(@Param('id') id: string) {
    return this.quotationsService.getAgreementHtml(id);
  }

  @Post(':id/agreement/initiate')
  @Roles(Role.ADMIN)
  initiateAgreement(
    @Param('id') id: string,
    @Body() body?: InitiateAgreementDto,
  ) {
    return this.quotationsService.initiateAgreement(
      id,
      body?.pdfBase64,
      body?.pdfFilename,
    );
  }

  @Post(':id/send-email')
  @Roles(Role.ADMIN)
  sendEmail(
    @Param('id') id: string,
    @Body() body: { email?: string; pdfBase64?: string; pdfFilename?: string },
  ) {
    return this.quotationsService.manuallySendQuotationEmail(
      id,
      body?.email,
      body?.pdfBase64,
      body?.pdfFilename,
    );
  }

  @Post(':id/save-as-template')
  @Roles(Role.ADMIN)
  saveAsTemplate(
    @Param('id') id: string,
    @Body() body: { name: string; description?: string | null; includeInternalImages?: boolean },
    @CurrentUser() user: JwtUser,
  ) {
    return this.quotationsService.saveQuotationAsTemplate(id, body, user.sub);
  }

  @Post(':id/reference-images/upload')
  @Roles(Role.ADMIN)
  @UseInterceptors(
    FilesInterceptor('files', 6, {
      storage: memoryStorage(),
      limits: { fileSize: MAX_REFERENCE_IMAGE_BYTES },
    }),
  )
  uploadReferenceImages(
    @Param('id') id: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Body()
    body: {
      targetType: ReferenceTargetType;
      targetId: string;
      caption?: string;
      isCustomerVisible?: string | boolean;
    },
    @CurrentUser() user: JwtUser,
  ) {
    if (!body?.targetType || !body?.targetId) {
      throw new BadRequestException('targetType and targetId are required');
    }
    return this.quotationsService.uploadQuotationReferenceImages(id, user.sub, {
      targetType: body.targetType,
      targetId: body.targetId,
      caption: body.caption,
      isCustomerVisible: body.isCustomerVisible === true || body.isCustomerVisible === 'true',
      files,
    });
  }

  @Post(':id/reference-images/from-media')
  @Roles(Role.ADMIN)
  attachReferenceFromMedia(
    @Param('id') id: string,
    @Body()
    body: {
      mediaId: string;
      targetType: ReferenceTargetType;
      targetId: string;
      caption?: string | null;
      isCustomerVisible?: boolean;
    },
    @CurrentUser() user: JwtUser,
  ) {
    return this.quotationsService.attachQuotationReferenceFromMedia(id, user.sub, body);
  }

  @Post(':id/reference-images/from-event-service')
  @Roles(Role.ADMIN)
  attachReferenceFromEventService(
    @Param('id') id: string,
    @Body()
    body: {
      eventServiceId: string;
      targetType: ReferenceTargetType;
      targetId: string;
      caption?: string | null;
      isCustomerVisible?: boolean;
    },
  ) {
    return this.quotationsService.attachQuotationReferenceFromEventService(id, body);
  }

  @Patch(':id/reference-images/reorder')
  @Roles(Role.ADMIN)
  reorderReferenceImages(
    @Param('id') id: string,
    @Body() body: { targetType: ReferenceTargetType; targetId: string; orderedImageIds: string[] },
  ) {
    return this.quotationsService.reorderReferenceImages(id, body);
  }

  @Patch(':id/reference-images/:imageId')
  @Roles(Role.ADMIN)
  updateReferenceImage(
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @Body() body: { caption?: string | null; isCustomerVisible?: boolean; sortOrder?: number },
  ) {
    return this.quotationsService.updateReferenceImage(id, imageId, body);
  }

  @Put(':id/reference-images/:imageId/replace')
  @Roles(Role.ADMIN)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_REFERENCE_IMAGE_BYTES },
    }),
  )
  replaceReferenceImage(
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { caption?: string; isCustomerVisible?: string | boolean },
    @CurrentUser() user: JwtUser,
  ) {
    return this.quotationsService.replaceReferenceImage(id, user.sub, imageId, file, {
      caption: body?.caption,
      isCustomerVisible:
        body?.isCustomerVisible !== undefined
          ? body.isCustomerVisible === true || body.isCustomerVisible === 'true'
          : undefined,
    });
  }

  @Delete(':id/reference-images/:imageId')
  @Roles(Role.ADMIN)
  removeReferenceImage(@Param('id') id: string, @Param('imageId') imageId: string) {
    return this.quotationsService.deleteReferenceImage(id, imageId);
  }

  @Get(':id/reference-images/:imageId/content')
  @Roles(Role.ADMIN)
  async getReferenceImageContent(
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @Res() res: Response,
  ) {
    const img = await this.quotationsService.getAdminReferenceImageContent(id, imageId);
    res.set({
      'Content-Type': img.mimeType,
      'Content-Length': img.buffer.length,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(img.buffer);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  remove(@Param('id') id: string) {
    return this.quotationsService.remove(id);
  }
}
