import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  AgreementStatus,
  CustomerRequestStatus,
  Prisma,
  QuotationSource,
  QuotationStatus,
  Role,
} from '@prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { toSkipTake } from '../../common/dto/pagination.util';
import { isLocalOrPrivateHost, isStrictDeploymentMode } from '../../common/utils/cors-config';
import {
  maskPhoneForLog,
  sanitizeNotificationError,
} from '../../common/utils/log-redaction.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Msg91Service } from '../notifications/msg91.service';
import { EmailNotificationService } from '../notifications/email.service';
import { QuotationPdfService } from './quotation-pdf.service';
import {
  CreateQuotationDto,
  QuotationLineDto,
} from './dto/create-quotation.dto';
import { UpdateQuotationDto } from './dto/update-quotation.dto';
import { QuotationsWorkflowGateway } from './quotations-workflow.gateway';
import { priceQuotationLines, calculateQuotationTotals } from './quotation-pricing';
import { presentQuotation } from './quotation-presentation';
import { renderCommercialSectionsHtml, renderCommercialTotalsHtml } from './quotation-commercial-renderer';
import { createHash, randomUUID } from 'crypto';
import { makeAgreementSnapshot } from './agreement-snapshot';
import { writeStructured } from './structured-quotation';
import { projectCustomerQuotation } from './quotation-customer-presentation';
import {
  cleanOptionalText,
  prepareLocalLogoDataUri,
  type DocumentBranding,
} from './quotation-document-tokens';
import { renderStructuredQuotationHtml } from './quotation-structured-html-renderer';
import { renderStructuredQuotationPdf } from './quotation-structured-pdf-renderer';
import {
  createAgreementSnapshotV2,
  evaluatePaymentTerms,
  projectAgreementPresentation,
  resolveApplicableAgreementTerms,
  verifyAgreementSnapshotV2,
  type AgreementPresentationV1,
  type AgreementSnapshotEnvelopeV2,
} from './agreement-snapshot-v2';
import {
  attachEventServiceImageToQuotation,
  attachExistingMediaToQuotation,
  attachValidatedImagesToQuotation,
  readQuotationReferenceImageContent,
  removeQuotationReferenceImage,
  reorderQuotationReferenceImages,
  replaceQuotationReferenceImage,
  sanitizeAndValidateReferenceImage,
  updateQuotationReferenceImage,
  type ReferenceTargetType,
} from './quotation-reference-images';
import {
  applyEventQuotationTemplate,
  attachUploadedImageToTemplate,
  createEventQuotationTemplate,
  deleteOrArchiveEventTemplate,
  duplicateEventQuotationTemplate,
  getEventQuotationTemplateById,
  listEventQuotationTemplates,
  readTemplateReferenceImageContent,
  removeTemplateReferenceImage,
  saveQuotationAsEventTemplate,
  updateEventQuotationTemplate,
  type ApplyEventTemplateInput,
  type EventTemplateWriteInput,
} from './event-quotation-templates';
import { renderStructuredAgreementHtml } from './agreement-structured-html-renderer';
import { renderStructuredAgreementPdf } from './agreement-structured-pdf-renderer';
import {
  retrieveProtectedAdminAgreementHtml,
  retrieveProtectedAdminAgreementPdf,
  retrieveProtectedAgreementEmailPdf,
  retrieveProtectedPortalAgreementHtml,
  retrieveProtectedPortalAgreementPdf,
} from './agreement-revision-retrieval';
import {
  captureAuthoritativeInitiationState,
  persistProtectedInitiation,
  prepareAndVerifyCandidateAgreement,
  validateCustomAgreementPdfRejected,
} from './agreement-protected-initiation';
import {
  persistProtectedAcceptance,
  persistProtectedRejection,
} from './agreement-protected-response';
import {
  ACCEPTED_EVIDENCE_NULL_AND_PREDICATES,
  hasAcceptedAgreementMarkers,
  persistProtectedQuotationDeletion,
  persistProtectedRequestStatusUpdate,
} from './agreement-accepted-protection';

@Injectable()
export class QuotationsService {
  private static readonly ALLOWED_TEMPLATE_STYLES = new Set([
    'MODERN_MINIMAL',
    'PREMIUM_GOLD',
    'TRADITIONAL_KERALA',
    'ELEGANT_CORPORATE',
    'CLEAN_SIMPLE',
  ]);
  private readonly logger = new Logger(QuotationsService.name);
  private readonly customerInterestedTag = '[CUSTOMER_INTERESTED]';

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly workflowGateway: QuotationsWorkflowGateway,
    private readonly msg91: Msg91Service,
    private readonly emailService: EmailNotificationService,
    private readonly pdfService: QuotationPdfService,
  ) {}

  async create(
    dto: CreateQuotationDto,
    createdById: string,
    source: QuotationSource = QuotationSource.ADMIN,
    preserveExistingItems = false,
  ) {
    if (dto.presentationSchemaVersion !== undefined || dto.presentationSections !== undefined) {
      if (source !== QuotationSource.ADMIN) throw new BadRequestException('Structured presentation is unavailable for customer requests');
      const result = await writeStructured(this.prisma, dto, { createdById, quotationNumber: await this.generateQuotationNumber() });
      return { ...result.quotation, presentationIdentityMap: { sections: result.sectionIds, items: result.itemIds } };
    }
    if (dto.items?.some(item => item.id !== undefined || item.clientId !== undefined || item.sectionId !== undefined || item.presentationSortOrder !== undefined || item.serviceDetails !== undefined || item.privateOperationalNotes !== undefined) || dto.removeItemIds !== undefined) throw new BadRequestException('Structured line fields require presentation schema version 1');
    const normalized = await this.normalizeItems(dto.items, preserveExistingItems ? undefined : dto.menuId);
    const totals = this.calculateTotals(normalized, dto);
    const resolvedEmail =
      dto.customerEmail?.trim().toLowerCase() ||
      this.extractCustomerEmail(dto.notes, dto.customerAddress);

    const created = await (async () => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const quotationNumber = await this.generateQuotationNumber();
        try {
          return await this.prisma.quotation.create({
            data: {
              quotationNumber,
              customerName: dto.customerName,
              customerPhone: dto.customerPhone,
              customerEmail: resolvedEmail || null,
              customerAddress: dto.customerAddress,
              eventDate: new Date(dto.eventDate),
              eventType: dto.eventType,
              venue: dto.venue,
              guestCount: dto.guestCount,
              menuId: dto.menuId,
              notes: dto.notes,
              terms: dto.terms,
              paymentPolicyMode: dto.paymentPolicyMode ?? null,
              templateStyle: dto.templateStyle,
              discountAmount: totals.discountAmount,
              extraChargesAmount: totals.extraChargesAmount,
              gstPercent: totals.gstPercent,
              subTotal: totals.subTotal,
              gstAmount: totals.gstAmount,
              grandTotal: totals.grandTotal,
              createdById,
              source,
              requestStatus:
                source === QuotationSource.CUSTOMER_PORTAL
                  ? CustomerRequestStatus.NEW
                  : undefined,
              items: {
                create: normalized.map((item, index) => ({
                  itemId: item.itemId,
                  pricingGroupId: item.pricingGroupId,
                  pricingKind: item.pricingKind,
                  groupPricingMode: item.groupPricingMode,
                  name: item.name,
                  quantity: item.quantity,
                  unit: item.unit,
                  unitPrice: item.unitPrice,
                  amount: item.amount,
                  sortOrder: index,
                })),
              },
            },
            include: {
              items: { orderBy: { sortOrder: 'asc' } },
              menu: true,
            },
          });
        } catch (error) {
          const target = error instanceof Prisma.PrismaClientKnownRequestError
            ? error.meta?.target
            : undefined;
          const numberConflict = error instanceof Prisma.PrismaClientKnownRequestError
            && error.code === 'P2002'
            && (Array.isArray(target) ? target.includes('quotationNumber') : typeof target === 'string' && target.includes('quotationNumber'));
          if (!numberConflict || attempt === 4) throw error;
        }
      }
      throw new Error('Could not allocate a quotation number');
    })();

    // Only emit for non-portal creations; public portal requests emit once fully configured in createPublicRequest
    if (created.source !== QuotationSource.CUSTOMER_PORTAL) {
      this.workflowGateway.emitRequestCreated({
        quotationId: created.id,
        quotationNumber: created.quotationNumber,
        customerPhone: created.customerPhone,
        requestStatus: created.requestStatus,
      });
    }

    return created;
  }

  async createPublicRequest(dto: CreateQuotationDto, customerPhone: string) {
    const normalizedPhone = this.normalizePhone(customerPhone);
    const payloadPhone = this.normalizePhone(dto.customerPhone);
    if (payloadPhone && payloadPhone !== normalizedPhone) {
      throw new UnauthorizedException(
        'You can submit requests only for your logged-in phone number',
      );
    }

    const adminUser = await this.prisma.user.findFirst({
      where: {
        role: Role.ADMIN,
        isActive: true,
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    if (!adminUser) {
      throw new BadRequestException(
        'No active admin user available to receive customer requests',
      );
    }

    const resolvedPublicEmail =
      dto.customerEmail?.trim().toLowerCase() ||
      this.extractCustomerEmail(dto.notes, dto.customerAddress) ||
      (await this.findMostRecentCustomerEmail(normalizedPhone));

    const created = await this.create(
      {
        ...dto,
        customerPhone: normalizedPhone,
        customerEmail: resolvedPublicEmail || undefined,
        notes: dto.notes
          ? `${dto.notes}\n\n[Submitted from customer portal]`
          : '[Submitted from customer portal]',
      },
      adminUser.id,
      QuotationSource.CUSTOMER_PORTAL,
    );

    await this.prisma.quotation.update({
      where: { id: created.id },
      data: {
        source: QuotationSource.CUSTOMER_PORTAL,
        requestStatus: CustomerRequestStatus.NEW,
        requestStatusUpdatedAt: new Date(),
      },
    });

    const result = await this.findOne(created.id);
    this.workflowGateway.emitRequestCreated({
      quotationId: result.id,
      quotationNumber: result.quotationNumber,
      customerPhone: result.customerPhone,
      requestStatus: result.requestStatus,
    });
    // Immediately send confirmation email to customer if email is available
    void this.notifyCustomerByEmail(result.id, 'QUOTATION_CREATED');
    return result;
  }

  async findAll(query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const { skip, take } = toSkipTake(page, limit);

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.quotation.findMany({
        where: { isDeleted: false },
        skip,
        take,
        include: {
          menu: true,
          createdBy: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.quotation.count({ where: { isDeleted: false } }),
    ]);

    return {
      data: rows,
      meta: { page, limit, total },
    };
  }

  async findCustomerRequests(query: {
    page?: number;
    limit?: number;
    status?: string;
    search?: string;
  }) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const { skip, take } = toSkipTake(page, limit);

    const where: Prisma.QuotationWhereInput = {
      isDeleted: false,
      source: 'CUSTOMER_PORTAL',
      ...(query.status
        ? { requestStatus: this.mapPublicRequestStatusToDb(query.status) }
        : {}),
      ...(query.search
        ? {
            OR: [
              { quotationNumber: { contains: query.search, mode: 'insensitive' } },
              { customerName: { contains: query.search, mode: 'insensitive' } },
              { customerPhone: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.quotation.findMany({
        where,
        skip,
        take,
        include: {
          menu: true,
          createdBy: { select: { id: true, name: true, email: true } },
        },
        orderBy: [{ createdAt: 'desc' }],
      }),
      this.prisma.quotation.count({ where }),
    ]);

    return {
      data: rows,
      meta: { page, limit, total },
    };
  }

  async findOne(id: string) {
    const quotation = await this.prisma.quotation.findFirst({
      where: { id, isDeleted: false },
      include: {
        sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        items: {
          orderBy: { sortOrder: 'asc' },
          include: {
            item: {
              include: {
                category: true,
              },
            },
          },
        },
        menu: true,
        createdBy: { select: { id: true, name: true, email: true } },
        referenceImages: {
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          include: { asset: true },
        },
      },
    });

    if (!quotation) {
      throw new NotFoundException('Quotation not found');
    }

    return quotation;
  }

  getTemplates() {
    return this.prisma.quotationTemplate.findMany({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getAdminPrivateNotes(quotationId: string) {
    if (process.env.QUOTATION_PRESENTATION_FOUNDATION !== 'true') throw new BadRequestException('Structured presentation is unavailable');
    return this.prisma.quotationItemPrivateNote.findMany({ where: { item: { quotationId } }, select: { quotationItemId: true, note: true } });
  }

  async update(id: string, dto: UpdateQuotationDto, expectedUpdatedAt?: Date) {
    const existing = await this.findOne(id);

    if (existing.presentationSchemaVersion != null) {
      const result = await writeStructured(this.prisma, dto, { id, expectedUpdatedAt });
      return { ...result.quotation, presentationIdentityMap: { sections: result.sectionIds, items: result.itemIds } };
    }
    if (dto.presentationSchemaVersion !== undefined || dto.presentationSections !== undefined || dto.removeItemIds !== undefined || dto.items?.some(item => item.id !== undefined || item.clientId !== undefined || item.sectionId !== undefined || item.presentationSortOrder !== undefined || item.serviceDetails !== undefined || item.privateOperationalNotes !== undefined)) throw new BadRequestException('Legacy quotations cannot be implicitly converted');

    if (expectedUpdatedAt && existing.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw new ConflictException('Quotation changed; reload before editing');

    if (hasAcceptedAgreementMarkers(existing)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'ACCEPTED_AGREEMENT_PROTECTED',
        message: 'Accepted agreements cannot be modified.',
      });
    }

    if (Object.keys(dto).length > 0 && (existing.status === QuotationStatus.FINALIZED || existing.agreementStatus === AgreementStatus.INITIATED)) {
      throw new BadRequestException('Commercial details cannot be changed while a quotation is finalized or an agreement is active or accepted');
    }

    const itemsInput = dto.items ?? existing.items.map((item) => ({
      itemId: item.itemId ?? undefined,
      pricingGroupId: item.pricingGroupId ?? undefined,
      pricingKind: item.pricingKind ?? undefined,
      groupPricingMode: item.groupPricingMode ?? undefined,
      name: item.name,
      quantity: Number(item.quantity),
      unit: item.unit ?? undefined,
      unitPrice: Number(item.unitPrice),
    }));

    const allowedExistingItemIds = new Set(
      existing.items.map((item) => item.itemId).filter((iid): iid is string => Boolean(iid)),
    );
    const normalized = await this.normalizeItems(itemsInput, dto.menuId, allowedExistingItemIds);

    const totals = this.calculateTotals(normalized, {
      ...dto,
      discountAmount: dto.discountAmount ?? Number(existing.discountAmount),
      extraChargesAmount:
        dto.extraChargesAmount ?? Number(existing.extraChargesAmount),
      gstPercent:
        dto.gstPercent !== undefined
          ? Number(dto.gstPercent)
          : Number(existing.gstPercent),
    });

    const resolvedUpdateEmail =
      dto.customerEmail !== undefined
        ? (dto.customerEmail ? dto.customerEmail.trim().toLowerCase() : null)
        : existing.customerEmail;

    // Notes appear on customer documents, so editing them changes reviewed terms.
    const commercialKeys = ['customerName', 'customerPhone', 'customerEmail', 'customerAddress', 'eventDate', 'eventType', 'venue', 'guestCount', 'menuId', 'notes', 'terms', 'paymentPolicyMode', 'templateStyle', 'discountAmount', 'extraChargesAmount', 'gstPercent'] as const;
    const commercialChanged = commercialKeys.some(key => {
      const incoming = dto[key];
      if (incoming === undefined) return false;
      const previous = existing[key];
      if (key === 'eventDate') return new Date(String(incoming)).getTime() !== new Date(String(previous)).getTime();
      if (['discountAmount', 'extraChargesAmount', 'gstPercent', 'guestCount'].includes(key)) return Number(incoming) !== Number(previous);
      return (incoming ?? null) !== (previous ?? null);
    }) || (dto.items !== undefined && JSON.stringify(normalized.map((item: any) => [item.itemId ?? null, item.pricingGroupId ?? null, item.pricingKind ?? null, item.groupPricingMode ?? null, item.name, String(item.quantity), item.unit ?? null, String(item.unitPrice)])) !== JSON.stringify(existing.items.map(item => [item.itemId ?? null, item.pricingGroupId ?? null, item.pricingKind ?? null, item.groupPricingMode ?? null, item.name, String(item.quantity), item.unit ?? null, String(item.unitPrice)])));

    const updated = await this.prisma.quotation.update({
      where: {
        id,
        updatedAt: existing.updatedAt,
        status: QuotationStatus.DRAFT,
        agreementStatus: { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] },
        isDeleted: false,
        AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
      },
      data: {
        commercialVersion: commercialChanged ? { increment: 1 } : undefined,
        reviewVersion: commercialChanged ? { increment: 1 } : undefined,
        customerName: dto.customerName,
        customerPhone: dto.customerPhone,
        customerEmail: resolvedUpdateEmail,
        customerAddress: dto.customerAddress,
        eventDate: dto.eventDate ? new Date(dto.eventDate) : undefined,
        eventType: dto.eventType,
        venue: dto.venue,
        guestCount: dto.guestCount,
        menuId: dto.menuId,
        notes: dto.notes,
        terms: dto.terms,
        paymentPolicyMode: dto.paymentPolicyMode,
        templateStyle: dto.templateStyle,
        discountAmount: commercialChanged ? totals.discountAmount : undefined,
        extraChargesAmount: commercialChanged ? totals.extraChargesAmount : undefined,
        gstPercent: commercialChanged ? totals.gstPercent : undefined,
        subTotal: commercialChanged ? totals.subTotal : undefined,
        gstAmount: commercialChanged ? totals.gstAmount : undefined,
        grandTotal: commercialChanged ? totals.grandTotal : undefined,
        items: commercialChanged && (dto.items !== undefined || dto.menuId !== undefined) ? {
          deleteMany: {},
          create: normalized.map((item, index) => ({
            itemId: item.itemId,
            pricingGroupId: item.pricingGroupId,
            pricingKind: item.pricingKind,
            groupPricingMode: item.groupPricingMode,
            name: item.name,
            quantity: item.quantity,
            unit: item.unit,
            unitPrice: item.unitPrice,
            amount: item.amount,
            sortOrder: index,
          })),
        } : undefined,
      },
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
        menu: true,
      },
    }).catch((error: unknown) => this.rethrowWriteConflict(error));

    this.workflowGateway.emitRequestUpdated({
      quotationId: updated.id,
      quotationNumber: updated.quotationNumber,
      customerPhone: updated.customerPhone,
      requestStatus: updated.requestStatus,
    });

    void this.notifyCustomerByEmail(updated.id, 'QUOTATION_UPDATED');

    return updated;
  }

  async setStatus(id: string, status: QuotationStatus) {
    const existing = await this.findOne(id);
    if (status === QuotationStatus.FINALIZED) this.assertDocumentCompatible(existing);
    if (hasAcceptedAgreementMarkers(existing)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'ACCEPTED_AGREEMENT_PROTECTED',
        message: 'Accepted agreements cannot have their status modified.',
      });
    }
    if (status === QuotationStatus.DRAFT && existing.agreementStatus === AgreementStatus.INITIATED) {
      throw new BadRequestException('An active or accepted agreement cannot be returned to draft');
    }

    const updated = await this.prisma.quotation.update({
      where: {
        id,
        updatedAt: existing.updatedAt,
        ...(typeof existing.reviewVersion === 'number' ? { reviewVersion: existing.reviewVersion } : {}),
        agreementStatus:
          status === QuotationStatus.DRAFT
            ? { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] }
            : { not: AgreementStatus.ACCEPTED },
        isDeleted: false,
        AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
      },
      data: { status, reviewVersion: status !== existing.status ? { increment: 1 } : undefined },
    }).catch((error: unknown) => this.rethrowWriteConflict(error));
    this.workflowGateway.emitQuotationStatusUpdated({
      quotationId: updated.id,
      quotationNumber: updated.quotationNumber,
      customerPhone: updated.customerPhone,
      status: updated.status,
    });

    if (status === QuotationStatus.FINALIZED) {
      void this.notifyCustomerByEmail(updated.id, 'QUOTATION_UPDATED');
    }

    return updated;
  }

  async updateCustomerRequestStatus(id: string, requestStatus: string) {
    const mappedRequestStatus = this.mapPublicRequestStatusToDb(requestStatus);
    const updated = await persistProtectedRequestStatusUpdate({
      prisma: this.prisma as any,
      quotationId: id,
      mappedRequestStatus,
      assertDocumentCompatible: (q) => this.assertDocumentCompatible(q),
    });

    try {
      this.workflowGateway.emitRequestStatusUpdated({
        quotationId: updated.id,
        quotationNumber: updated.quotationNumber,
        customerPhone: updated.customerPhone,
        requestStatus: updated.requestStatus ?? mappedRequestStatus,
      });
    } catch (err) {
      this.logger?.error?.(
        `Post-commit request status gateway notification failed for quotation=${updated.id} error=${
          err instanceof Error ? err.name : 'UnknownError'
        }`,
      );
    }

    if (mappedRequestStatus === CustomerRequestStatus.QUOTED) {
      void this.notifyCustomerByEmail(updated.id, 'QUOTATION_UPDATED');
    }

    return updated;
  }

  async duplicate(id: string, createdById: string) {
    const quotation = await this.findOne(id);

    if (quotation.presentationSchemaVersion === 1) {
      const groupIds = new Map(quotation.items.filter(item => item.pricingKind === 'GROUP' && item.pricingGroupId).map(item => [item.pricingGroupId!, randomUUID()]));
      const structured = {
        customerName: quotation.customerName, customerPhone: quotation.customerPhone, customerEmail: quotation.customerEmail, customerAddress: quotation.customerAddress,
        eventDate: quotation.eventDate.toISOString(), eventType: quotation.eventType, venue: quotation.venue, guestCount: quotation.guestCount, menuId: quotation.menuId,
        notes: quotation.notes, terms: quotation.terms, paymentPolicyMode: (quotation as any).paymentPolicyMode ?? undefined, templateStyle: quotation.templateStyle,
        discountAmount: Number(quotation.discountAmount), extraChargesAmount: Number(quotation.extraChargesAmount), gstPercent: Number(quotation.gstPercent), presentationSchemaVersion: 1,
        presentationSections: quotation.sections.map(section => ({ clientId: section.id, parentId: section.parentId, title: section.title, description: section.description, sortOrder: section.sortOrder })),
        items: quotation.items.map(item => ({ clientId: item.id, itemId: item.itemId, name: item.name, pricingKind: item.pricingKind, pricingGroupId: item.pricingGroupId ? groupIds.get(item.pricingGroupId) : null, groupPricingMode: item.groupPricingMode, quantity: Number(item.quantity), unit: item.unit, unitPrice: Number(item.unitPrice), sectionId: item.sectionId, presentationSortOrder: item.presentationSortOrder, serviceDetails: item.serviceDetails })),
      };
      const result = await writeStructured(this.prisma, structured, { createdById, quotationNumber: await this.generateQuotationNumber() });
      const existingRefs = (quotation as any).referenceImages ?? [];
      if (existingRefs.length > 0) {
        const clonedRefs = existingRefs
          .map((ref: any) => ({
            quotationId: result.quotation.id,
            sectionId: ref.sectionId ? result.sectionIds[ref.sectionId] ?? null : null,
            quotationItemId: ref.quotationItemId ? result.itemIds[ref.quotationItemId] ?? null : null,
            assetId: ref.assetId,
            caption: ref.caption ?? null,
            sortOrder: ref.sortOrder,
            isCustomerVisible: Boolean(ref.isCustomerVisible),
          }))
          .filter((row: any) => row.sectionId !== null || row.quotationItemId !== null);
        if (clonedRefs.length > 0) {
          await this.prisma.quotationReferenceImage.createMany({ data: clonedRefs });
        }
      }
      return { ...result.quotation, presentationIdentityMap: { sections: result.sectionIds, items: result.itemIds } };
    }

    const dto: CreateQuotationDto = {
      customerName: quotation.customerName,
      customerPhone: quotation.customerPhone,
      customerAddress: quotation.customerAddress ?? undefined,
      eventDate: quotation.eventDate.toISOString(),
      eventType: quotation.eventType,
      venue: quotation.venue,
      guestCount: quotation.guestCount,
      menuId: quotation.menuId ?? undefined,
      templateStyle: quotation.templateStyle,
      discountAmount: Number(quotation.discountAmount),
      extraChargesAmount: Number(quotation.extraChargesAmount),
      gstPercent: Number(quotation.gstPercent),
      notes: quotation.notes ?? undefined,
      terms: quotation.terms ?? undefined,
      paymentPolicyMode:
        (quotation as any).paymentPolicyMode === 'COMPANY_DEFAULT' ||
        (quotation as any).paymentPolicyMode === 'CUSTOM'
          ? (quotation as any).paymentPolicyMode
          : undefined,
      items: quotation.items.map((item) => ({
        itemId: item.itemId ?? undefined,
        pricingGroupId: item.pricingGroupId ?? undefined,
        pricingKind: item.pricingKind ?? undefined,
        groupPricingMode: item.groupPricingMode ?? undefined,
        name: item.name,
        quantity: Number(item.quantity),
        unit: item.unit ?? undefined,
        unitPrice: Number(item.unitPrice),
      })),
    };

    return this.create(dto, createdById, QuotationSource.ADMIN, true);
  }

  resolveQuotationApplicableTerms(
    quotation: { terms?: string | null; paymentPolicyMode?: string | null; grandTotal?: any },
    company?: { defaultTerms?: string | null } | null,
  ) {
    return resolveApplicableAgreementTerms(quotation, company, {
      failClosedOnMissing: false,
      quotationTotal: quotation?.grandTotal ?? null,
    });
  }

  async getApplicableTermsForQuotation(quotation: {
    terms?: string | null;
    paymentPolicyMode?: string | null;
    grandTotal?: any;
  }) {
    const company = await this.getCompanyBranding();
    return this.resolveQuotationApplicableTerms(quotation, company);
  }

  async resolveApplicableTermsBatch<
    T extends { terms?: string | null; paymentPolicyMode?: string | null; grandTotal?: any },
  >(quotations: T[]) {
    const company = await this.getCompanyBranding();
    return quotations.map((q) => this.resolveQuotationApplicableTerms(q, company));
  }

  async getPdfData(id: string) {
    const quotation = await this.findOne(id);
    this.assertDocumentCompatible(quotation);
    const settings = await this.prisma.setting.findMany();
    const companyRaw = settings.find((s) => s.key === 'company')?.value as Record<string, unknown> | undefined;
    const company = this.normalizeCompanySetting(companyRaw ?? null);
    const applicableTerms = this.resolveQuotationApplicableTerms(quotation, company);
    const isStructured =
      quotation.presentationSchemaVersion === 1 &&
      this.isStructuredPresentationEnabled();

    return {
      quotation,
      presentation: presentQuotation(quotation),
      applicableTerms,
      ...(isStructured
        ? { structuredPresentation: projectCustomerQuotation(quotation as any) }
        : {}),
      settings,
      generatedAt: new Date().toISOString(),
      print: {
        pageSize: 'A4',
        orientation: 'portrait',
        templateStyle: quotation.templateStyle,
      },
    };
  }

  async getPrintableHtml(id: string) {
    const quotation = await this.findOne(id);
    this.assertDocumentCompatible(quotation);
    const company = await this.getCompanyBranding();
    return this.renderPrintableHtml(quotation, company);
  }

  renderPrintableHtml(quotation: Awaited<ReturnType<QuotationsService['findOne']>>, company: Awaited<ReturnType<QuotationsService['getCompanyBranding']>>) {
    const applicableTerms = this.resolveQuotationApplicableTerms(quotation as any, company);
    if (
      quotation.presentationSchemaVersion === 1 &&
      this.isStructuredPresentationEnabled()
    ) {
      this.assertDocumentCompatible(quotation);
      const projection = projectCustomerQuotation(quotation as any);
      return renderStructuredQuotationHtml(
        projection,
        this.toDocumentBranding(company),
        { applicableTerms },
      );
    }
    const structured = quotation.items.some(item => item.pricingKind);
    const presentation = presentQuotation(quotation);
    const safeTemplateStyle = QuotationsService.ALLOWED_TEMPLATE_STYLES.has(
      String(quotation.templateStyle ?? ''),
    )
      ? String(quotation.templateStyle)
      : 'CLEAN_SIMPLE';
    const styles = this.getTemplateStyleCss(safeTemplateStyle);
    const safeLogoUrl = this.resolveCompanyAssetUrl(
      String(company.logoUrl ?? ''),
      String(company.website ?? ''),
    );
    const safeFaviconUrl = this.resolveCompanyAssetUrl(
      String(company.faviconUrl ?? ''),
      String(company.website ?? ''),
    );
    const companyLogoMarkup = safeLogoUrl
      ? `<img src="${this.escapeHtml(safeLogoUrl)}" alt="${this.escapeHtml(company.logoName || company.name)}" style="max-height:54px;max-width:140px;object-fit:contain;" />`
      : this.escapeHtml(company.logoName || 'Logo');
    const printableGroups = new Map(quotation.items.filter((item) => item.pricingKind === 'GROUP').map((item) => [item.pricingGroupId, item.name]));
    const rows = quotation.items
      .map(
        (item, index) => `
        <tr>
          <td>${this.escapeHtml(String(index + 1))}</td>
          <td>${this.escapeHtml(item.pricingKind === 'GROUP_DISH' ? `${printableGroups.get(item.pricingGroupId) ?? 'Group'} — ${item.name}` : item.name)}</td>
          <td>${item.pricingKind === 'GROUP_DISH' ? 'Included' : item.groupPricingMode === 'FIXED' ? 'Fixed' : this.escapeHtml(String(item.quantity))}</td>
          <td>${item.pricingKind === 'GROUP_DISH' || item.groupPricingMode === 'FIXED' ? '-' : this.escapeHtml(item.unit ?? '-')}</td>
          <td>${item.pricingKind === 'GROUP_DISH' || item.groupPricingMode === 'FIXED' ? '-' : this.escapeHtml(String(item.unitPrice))}</td>
          <td>${item.pricingKind === 'GROUP_DISH' ? '-' : this.escapeHtml(String(item.amount))}</td>
        </tr>`,
      )
      .join('');

    const eventDateText =
      quotation.eventDate instanceof Date
        ? quotation.eventDate.toDateString()
        : new Date(quotation.eventDate).toDateString();

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline';" />
<title>${this.escapeHtml(quotation.quotationNumber)}</title>
${safeFaviconUrl ? `<link rel="icon" href="${this.escapeHtml(safeFaviconUrl)}" />` : ''}
<style>
  body { font-family: Arial, sans-serif; margin: 30px; color: #222; }
  ${styles}
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #d5d5d5; padding: 8px; text-align: left; font-size: 12px; }
  th { background: #f7f7f7; }
  .summary { margin-top: 14px; text-align: right; }
  .summary p { margin: 4px 0; font-size: 13px; }
  .title { margin-bottom: 14px; }
</style>
</head>
<body class="${this.escapeHtml(safeTemplateStyle)}">
  <div class="title">
    <div style="display:flex;align-items:center;gap:12px;">
      <div style="min-width:54px;min-height:54px;border:1px solid #d8d8d8;border-radius:10px;padding:4px;display:flex;align-items:center;justify-content:center;">
        ${companyLogoMarkup}
      </div>
      <div>
        <h2 style="margin:0;">${this.escapeHtml(company.legalName || company.name)}</h2>
        <p style="margin:4px 0 0;font-size:12px;color:#555;">${this.escapeHtml(company.website)}</p>
      </div>
    </div>
    <p>Quotation Number: ${this.escapeHtml(quotation.quotationNumber)}</p>
  </div>
  <div>
    <p><strong>Customer:</strong> ${this.escapeHtml(quotation.customerName)}</p>
    <p><strong>Phone:</strong> ${this.escapeHtml(quotation.customerPhone)}</p>
    <p><strong>Event:</strong> ${this.escapeHtml(quotation.eventType)} on ${this.escapeHtml(eventDateText)}</p>
    <p><strong>Venue:</strong> ${this.escapeHtml(quotation.venue)}</p>
    <p><strong>Guests:</strong> ${this.escapeHtml(String(quotation.guestCount))}</p>
  </div>
  ${structured ? renderCommercialSectionsHtml(presentation) : `<table>
    <thead>
      <tr>
        <th>#</th>
        <th>Item</th>
        <th>Qty</th>
        <th>Unit</th>
        <th>Rate</th>
        <th>Amount</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`}
  ${structured ? renderCommercialTotalsHtml(presentation) : `<div class="summary">
    <p>Sub Total: ${this.escapeHtml(String(quotation.subTotal))}</p>
    <p>Discount: ${this.escapeHtml(String(quotation.discountAmount))}</p>
    <p>Extra Charges: ${this.escapeHtml(String(quotation.extraChargesAmount))}</p>
    <p>GST (${this.escapeHtml(String(quotation.gstPercent))}%): ${this.escapeHtml(String(quotation.gstAmount))}</p>
    <p><strong>Grand Total: ${this.escapeHtml(String(quotation.grandTotal))}</strong></p>
  </div>`}
  <div style="margin-top: 20px;">
    <p><strong>Notes:</strong> ${this.escapeHtml(quotation.notes ?? '-')}</p>
    ${
      applicableTerms.source !== 'EXPLICIT_NONE'
        ? `<p data-terms-source="${this.escapeHtml(applicableTerms.source)}"><strong>Applicable Payment &amp; Agreement Terms:</strong> ${this.escapeHtml(applicableTerms.content)}</p>`
        : `<p data-terms-source="EXPLICIT_NONE"><strong>Payment Schedule Status:</strong> Pending resolution and confirmation prior to agreement issuance.</p>`
    }
  </div>
</body>
</html>`;

    return { html };
  }

  async getAgreementHtml(id: string) {
    const retrieved = await retrieveProtectedAdminAgreementHtml(
      this.prisma,
      id,
      async (capturedDraft) => {
        this.assertDocumentCompatible(capturedDraft.quotation);
        if (capturedDraft.quotation.status !== QuotationStatus.FINALIZED) {
          throw new BadRequestException(
            'Agreement can be generated only for finalized quotations',
          );
        }

        const company = this.normalizeCompanySetting(
          capturedDraft.companySettingValue,
        );
        resolveApplicableAgreementTerms(capturedDraft.quotation, company, {
          failClosedOnMissing: true,
          quotationTotal: capturedDraft.quotation.grandTotal,
        });
        if (
          capturedDraft.quotation.presentationSchemaVersion === 1 &&
          this.isStructuredPresentationEnabled()
        ) {
          const draftPresentation =
            this.buildDraftStructuredAgreementPresentation(
              capturedDraft.quotation,
              company,
            );
          return renderStructuredAgreementHtml(draftPresentation, {
            sampleNotice: 'DRAFT PREVIEW — NOT YET ISSUED',
          });
        }
        return this.renderAgreementHtml(capturedDraft.quotation, company);
      },
    );
    return { html: retrieved.html };
  }

  renderAgreementHtml(quotation: Awaited<ReturnType<QuotationsService['findOne']>>, company: Awaited<ReturnType<QuotationsService['getCompanyBranding']>>) {
    const structured = quotation.items.some(item => item.pricingKind);
    const presentation = presentQuotation(quotation);
    const companyName = company.name;
    const companyWebsite = company.website;
    const companyContact = company.contact;
    const companyAddress = company.address;
    const companyEmail = company.email;
    const companyLogoName = company.logoName;
    const companyLogoUrl = this.resolveCompanyAssetUrl(
      String(company.logoUrl ?? ''),
      String(company.website ?? ''),
    );
    const companyFaviconUrl = this.resolveCompanyAssetUrl(
      String(company.faviconUrl ?? ''),
      String(company.website ?? ''),
    );

    const categoryMap = new Map<
      string,
      Array<{
        name: string;
        quantity: string;
        unit: string;
        unitPrice: string;
        amount: string;
      }>
    >();

    const pricingGroupNames = new Map(quotation.items.filter((line) => line.pricingKind === 'GROUP').map((line) => [line.pricingGroupId, line.name]));
    for (const line of quotation.items) {
      const categoryName = line.pricingGroupId ? pricingGroupNames.get(line.pricingGroupId) ?? 'Dish group' : line.item?.category?.name ?? (line.pricingKind === 'SERVICE' ? 'Services' : 'Individual items');
      if (!categoryMap.has(categoryName)) {
        categoryMap.set(categoryName, []);
      }
      categoryMap.get(categoryName)?.push({
        name: line.name,
        quantity: line.pricingKind === 'GROUP_DISH' ? 'Included' : line.groupPricingMode === 'FIXED' ? 'Fixed' : Number(line.quantity).toFixed(2),
        unit: line.pricingKind === 'GROUP_DISH' || line.groupPricingMode === 'FIXED' ? '-' : line.unit ?? '-',
        unitPrice: line.pricingKind === 'GROUP_DISH' || line.groupPricingMode === 'FIXED' ? '-' : Number(line.unitPrice).toFixed(2),
        amount: line.pricingKind === 'GROUP_DISH' ? '-' : Number(line.amount).toFixed(2),
      });
    }

    const categorySections = structured ? renderCommercialSectionsHtml(presentation) : Array.from(categoryMap.entries())
      .map(([category, items]) => {
        const rows = items
          .map(
            (item) => `
          <tr>
            <td>${this.escapeHtml(item.name)}</td>
            <td>${this.escapeHtml(item.quantity)}</td>
            <td>${this.escapeHtml(item.unit)}</td>
            <td style="text-align:right;">₹${this.escapeHtml(item.unitPrice)}</td>
            <td style="text-align:right;">₹${this.escapeHtml(item.amount)}</td>
          </tr>`,
          )
          .join('');

        return `
        <div class="section-block">
          <h4>${this.escapeHtml(category)}</h4>
          <table>
            <thead>
              <tr>
                <th style="width:40%;">Item</th>
                <th style="width:12%;">Qty</th>
                <th style="width:12%;">Unit</th>
                <th style="width:18%; text-align:right;">Rate (₹)</th>
                <th style="width:18%; text-align:right;">Amount (₹)</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
      })
      .join('');

    const subtotal = Number(quotation.subTotal);
    const guestCount = Number(quotation.guestCount || 0);
    const ratePerPlate = guestCount > 0 ? subtotal / guestCount : 0;
    const resolvedApplicableTerms = resolveApplicableAgreementTerms(
      quotation,
      company,
      { failClosedOnMissing: false },
    );

    const notesHtml = this.escapeHtml(quotation.notes ?? '-').replace(/\n/g, '<br/>');
    const rawGeneralTerms =
      resolvedApplicableTerms.source === 'EXPLICIT_NONE' &&
      typeof quotation.terms === 'string' &&
      quotation.terms.trim().length > 0
        ? quotation.terms
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => `<li>${this.escapeHtml(line)}</li>`)
            .join('')
        : '';
    const applicableTermsHtml =
      resolvedApplicableTerms.source !== 'EXPLICIT_NONE' &&
      resolvedApplicableTerms.content.trim().length > 0
        ? resolvedApplicableTerms.content
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => `<li>${this.escapeHtml(line)}</li>`)
            .join('')
        : rawGeneralTerms
          ? `<li class="muted">No payment schedule specified.</li>${rawGeneralTerms}`
          : '<li class="muted">No specific payment or agreement terms attached.</li>';

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline';" />
  <title>Service Agreement — ${this.escapeHtml(quotation.quotationNumber)}</title>
  ${companyFaviconUrl ? `<link rel="icon" href="${this.escapeHtml(companyFaviconUrl)}" />` : ''}
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
    @page { size: A4; margin: 14mm 16mm; }

    :root {
      --navy:       #0F1B3C;
      --navy-2:     #1A2D5A;
      --navy-light: #E8EDF6;
      --gold:       #B8860B;
      --gold-light: #D4AF37;
      --gold-pale:  #FDF6DC;
      --gold-mid:   #F5E6A3;
      --ink:        #1E293B;
      --muted:      #64748B;
      --line:       #E2E8F0;
      --bg:         #F8FAFC;
      --white:      #FFFFFF;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body {
      font-family: 'Inter', 'Segoe UI', Arial, sans-serif;
      font-size: 12.5px;
      line-height: 1.55;
      color: var(--ink);
      background: var(--white);
    }
    .doc { max-width: 210mm; margin: 0 auto; padding: 0; }

    /* ── Header ── */
    .header {
      background: linear-gradient(135deg, var(--navy) 0%, var(--navy-2) 100%);
      border-radius: 14px;
      overflow: hidden;
      margin-bottom: 20px;
    }
    .header-body {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 20px;
      padding: 20px 22px 16px;
    }
    .brand-row { display: flex; align-items: center; gap: 14px; }
    .logo-wrap {
      width: 56px; height: 56px;
      border-radius: 12px;
      background: rgba(255,255,255,0.12);
      border: 1.5px solid rgba(255,255,255,0.2);
      display: flex; align-items: center; justify-content: center;
      overflow: hidden; flex-shrink: 0;
      font-size: 10px; font-weight: 800;
      color: #fff; text-transform: uppercase;
      letter-spacing: 1px;
    }
    .logo-wrap img { width: 100%; height: 100%; object-fit: contain; }
    .brand-info h1 {
      font-size: 19px; font-weight: 800;
      color: #fff; letter-spacing: -0.3px;
      margin-bottom: 4px;
    }
    .brand-info p {
      font-size: 11px;
      color: rgba(255,255,255,0.65);
      margin: 1.5px 0;
      line-height: 1.4;
    }
    .brand-info p strong { color: rgba(255,255,255,0.85); font-weight: 500; }
    .header-ref {
      text-align: right;
      flex-shrink: 0;
    }
    .header-ref .ref-label {
      font-size: 10px; font-weight: 600;
      text-transform: uppercase; letter-spacing: 1.5px;
      color: rgba(255,255,255,0.45);
    }
    .header-ref .ref-number {
      font-size: 16px; font-weight: 800;
      color: var(--gold-light);
      margin-top: 2px; letter-spacing: 0.5px;
    }
    .header-ref .ref-date {
      font-size: 11px;
      color: rgba(255,255,255,0.5);
      margin-top: 10px;
    }
    .header-footer {
      background: rgba(255,255,255,0.07);
      border-top: 1px solid rgba(255,255,255,0.1);
      padding: 10px 22px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .header-footer .doc-title {
      font-size: 13px; font-weight: 700;
      color: var(--gold-light);
      text-transform: uppercase;
      letter-spacing: 1px;
    }
    .header-footer .status-pill {
      font-size: 10px; font-weight: 700;
      background: rgba(212,175,55,0.2);
      border: 1px solid rgba(212,175,55,0.4);
      color: var(--gold-light);
      padding: 3px 10px;
      border-radius: 20px;
      text-transform: uppercase;
      letter-spacing: 0.8px;
    }

    /* ── Section heading ── */
    .section { margin-bottom: 18px; }
    .section-title {
      display: flex; align-items: center; gap: 8px;
      font-size: 11px; font-weight: 700;
      text-transform: uppercase; letter-spacing: 1.5px;
      color: var(--navy);
      margin-bottom: 10px;
      padding-bottom: 7px;
      border-bottom: 2px solid var(--gold-mid);
    }
    .section-title::before {
      content: '';
      display: inline-block;
      width: 4px; height: 14px;
      background: var(--gold);
      border-radius: 2px;
      flex-shrink: 0;
    }

    /* ── Intro ── */
    .intro-box {
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 12px 14px;
      font-size: 12.5px;
      color: var(--muted);
      line-height: 1.65;
    }

    /* ── Meta cards ── */
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 18px; }
    .card {
      border: 1px solid var(--line);
      border-radius: 12px;
      overflow: hidden;
    }
    .card-header {
      background: var(--navy);
      color: #fff;
      padding: 8px 14px;
      font-size: 10.5px; font-weight: 700;
      text-transform: uppercase; letter-spacing: 1.2px;
      display: flex; align-items: center; gap: 6px;
    }
    .card-header::before {
      content: '';
      width: 3px; height: 12px;
      background: var(--gold-light);
      border-radius: 2px;
    }
    .card-body { padding: 10px 14px; }
    .info-row {
      display: grid;
      grid-template-columns: 110px 1fr;
      gap: 4px 10px;
      padding: 5px 0;
      border-bottom: 1px solid var(--line);
      align-items: baseline;
    }
    .info-row:last-child { border-bottom: none; }
    .info-label { font-size: 11px; color: var(--muted); font-weight: 500; }
    .info-value { font-size: 12.5px; font-weight: 600; color: var(--ink); }

    /* ── Tables ── */
    .section-block { margin-bottom: 14px; }
    .section-block h4 {
      font-size: 12px; font-weight: 700;
      color: var(--navy);
      margin-bottom: 6px;
      padding: 5px 10px;
      background: var(--navy-light);
      border-radius: 6px;
      border-left: 3px solid var(--navy);
    }
    table { width: 100%; border-collapse: collapse; border-radius: 10px; overflow: hidden; }
    thead tr th {
      background: var(--navy);
      color: #fff;
      font-size: 11px; font-weight: 700;
      text-transform: uppercase; letter-spacing: 0.8px;
      padding: 9px 10px;
      text-align: left;
      border: none;
    }
    tbody tr { border-bottom: 1px solid var(--line); }
    tbody tr:last-child { border-bottom: none; }
    tbody tr:nth-child(even) { background: #FAFBFC; }
    td { padding: 8px 10px; font-size: 12px; color: var(--ink); border: none; vertical-align: top; }
    td:last-child { font-weight: 600; }

    /* ── Pricing table ── */
    .pricing-table { border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
    .pricing-table tbody tr td { font-size: 12.5px; }
    .pricing-table tbody tr td:last-child { text-align: right; font-weight: 600; }
    .pricing-table .row-total td { background: var(--gold-pale); color: var(--gold); border-top: 1px solid var(--gold-mid); }
    .pricing-table .row-grand td {
      background: var(--navy); color: #fff;
      font-size: 13.5px; font-weight: 800;
    }
    .pricing-table .row-grand td:last-child { color: var(--gold-light); font-size: 14px; }
    .pricing-table .row-balance td { background: var(--bg); color: var(--muted); }

    /* ── Lists ── */
    ul.terms-list { padding-left: 0; list-style: none; }
    ul.terms-list li {
      position: relative;
      padding: 6px 10px 6px 22px;
      font-size: 12px; color: var(--ink);
      border-bottom: 1px solid var(--line);
    }
    ul.terms-list li:last-child { border-bottom: none; }
    ul.terms-list li::before {
      content: '✓';
      position: absolute; left: 6px;
      color: var(--gold); font-weight: 700; font-size: 11px;
    }
    .terms-box { border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }

    /* ── Notes ── */
    .notes-box {
      background: var(--bg); border: 1px solid var(--line);
      border-radius: 10px; padding: 12px 14px;
      font-size: 12.5px; color: var(--muted); line-height: 1.65;
    }

    /* ── Declaration ── */
    .declaration {
      background: var(--gold-pale);
      border: 1.5px solid var(--gold-mid);
      border-radius: 12px;
      padding: 14px 18px;
      font-size: 12.5px;
      color: var(--navy);
      line-height: 1.65;
      font-weight: 500;
      text-align: center;
    }

    /* ── Signatures ── */
    .signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin-top: 4px;
    }
    .sig-block {
      border: 1px solid var(--line);
      border-radius: 12px;
      overflow: hidden;
    }
    .sig-header {
      background: var(--navy);
      color: #fff;
      padding: 8px 14px;
      font-size: 10.5px; font-weight: 700;
      text-transform: uppercase; letter-spacing: 1px;
    }
    .sig-body { padding: 14px; }
    .sig-line {
      border-top: 1.5px solid var(--navy);
      margin-top: 50px;
      padding-top: 6px;
      font-size: 11px; font-weight: 600;
      color: var(--ink);
    }
    .sig-name { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .seal-area {
      margin-top: 10px;
      border: 1px dashed var(--line);
      border-radius: 8px;
      height: 54px;
      display: flex; align-items: center; justify-content: center;
      font-size: 11px; color: var(--muted);
      letter-spacing: 0.5px;
    }
    .sig-date {
      margin-top: 10px;
      font-size: 11.5px; color: var(--muted);
    }

    /* ── Footer ── */
    .doc-footer {
      margin-top: 22px;
      padding-top: 12px;
      border-top: 1px solid var(--line);
      display: flex; justify-content: space-between; align-items: center;
      font-size: 10.5px; color: var(--muted);
    }
    .doc-footer strong { color: var(--navy); }

    .muted { color: var(--muted); }
    @media print { .doc { max-width: 100%; } body { background: #fff; } }
  </style>
</head>
<body>
  <div class="doc">

    <!-- ── Header ── -->
    <div class="header">
      <div class="header-body">
        <div class="brand-row">
          <div class="logo-wrap">${
            companyLogoUrl
              ? `<img src="${this.escapeHtml(companyLogoUrl)}" alt="${this.escapeHtml(companyLogoName || companyName)}" />`
              : this.escapeHtml(companyLogoName?.slice(0, 2).toUpperCase() || 'TE')
          }</div>
          <div class="brand-info">
            <h1>${this.escapeHtml(companyName)}</h1>
            <p><strong>Address:</strong> ${this.escapeHtml(companyAddress)}</p>
            <p><strong>Phone:</strong> ${this.escapeHtml(companyContact)}</p>
            <p><strong>Email:</strong> ${this.escapeHtml(companyEmail)}</p>
            ${companyWebsite ? `<p><strong>Web:</strong> ${this.escapeHtml(companyWebsite)}</p>` : ''}
          </div>
        </div>
        <div class="header-ref">
          <div class="ref-label">Agreement No.</div>
          <div class="ref-number">${this.escapeHtml(quotation.quotationNumber)}</div>
          <div class="ref-date">Date: ${this.escapeHtml(quotation.eventDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }))}</div>
        </div>
      </div>
      <div class="header-footer">
        <span class="doc-title">Catering Service Agreement</span>
        <span class="status-pill">Official Document</span>
      </div>
    </div>

    <!-- ── Introduction ── -->
    <div class="section">
      <div class="section-title">Agreement Introduction</div>
      <div class="intro-box">
        This Catering Service Agreement is entered into between <strong>${this.escapeHtml(companyName)}</strong> and the Client mentioned below for the purpose of providing catering and event-related food services for the specified event. Both parties agree to abide by the terms and conditions outlined in this document.
      </div>
    </div>

    <!-- ── Client & Event Details ── -->
    <div class="meta">
      <div class="card">
        <div class="card-header">Client Details</div>
        <div class="card-body">
          <div class="info-row">
            <span class="info-label">Client Name</span>
            <span class="info-value">${this.escapeHtml(quotation.customerName)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Address</span>
            <span class="info-value">${this.escapeHtml(quotation.customerAddress ?? '—')}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Phone</span>
            <span class="info-value">${this.escapeHtml(quotation.customerPhone)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Email</span>
            <span class="info-value muted">—</span>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-header">Event Details</div>
        <div class="card-body">
          <div class="info-row">
            <span class="info-label">Event Type</span>
            <span class="info-value">${this.escapeHtml(quotation.eventType)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Venue</span>
            <span class="info-value">${this.escapeHtml(quotation.venue)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Event Date</span>
            <span class="info-value">${this.escapeHtml(quotation.eventDate.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }))}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Guest Count</span>
            <span class="info-value">${this.escapeHtml(String(quotation.guestCount))} guests</span>
          </div>
        </div>
      </div>
    </div>

    <!-- ── Menu Details ── -->
    <div class="section">
      <div class="section-title">Menu Details</div>
      ${categorySections || '<div class="notes-box muted">No menu items recorded.</div>'}
    </div>

    <!-- ── Pricing Summary ── -->
    <div class="section">
      <div class="section-title">Pricing Summary</div>
      ${structured ? `${renderCommercialTotalsHtml(presentation)}` : ''}
      ${structured ? '' : `
      <table class="pricing-table">
        <thead>
          <tr>
            <th>Description</th>
            <th style="text-align:right;">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>
          ${structured ? '' : `<tr><td>Rate Per Plate</td><td style="text-align:right;">₹${ratePerPlate.toFixed(2)}</td></tr>`}
          <tr><td>Guest Count</td><td style="text-align:right;">${this.escapeHtml(String(quotation.guestCount))}</td></tr>
          <tr><td>Subtotal</td><td style="text-align:right;">₹${Number(quotation.subTotal).toFixed(2)}</td></tr>
          <tr><td>Addons / Additional Charges</td><td style="text-align:right;">+ ₹${Number(quotation.extraChargesAmount).toFixed(2)}</td></tr>
          <tr><td>Discount</td><td style="text-align:right;">− ₹${Number(quotation.discountAmount).toFixed(2)}</td></tr>
          <tr class="row-total"><td>Taxable Amount</td><td style="text-align:right;">₹${this.escapeHtml(String(presentation.taxable))}</td></tr>
          <tr><td>GST (${Number(quotation.gstPercent).toFixed(2)}%)</td><td style="text-align:right;">₹${Number(quotation.gstAmount).toFixed(2)}</td></tr>
          <tr class="row-grand"><td>Grand Total</td><td style="text-align:right;">₹${Number(quotation.grandTotal).toFixed(2)}</td></tr>
        </tbody>
      </table>
      `}
    </div>

    <!-- ── Applicable Terms & Conditions ── -->
    <div class="section">
      <div class="section-title">Applicable Payment &amp; Agreement Terms</div>
      <div class="terms-box" data-terms-source="${this.escapeHtml(resolvedApplicableTerms.source)}">
        <ul class="terms-list">
          ${applicableTermsHtml}
        </ul>
      </div>
    </div>

    <!-- ── Notes ── -->
    ${quotation.notes ? `
    <div class="section">
      <div class="section-title">Notes</div>
      <div class="notes-box">${notesHtml}</div>
    </div>` : ''}

    <!-- ── Declaration ── -->
    <div class="section">
      <div class="declaration">
        Both parties confirm that they have read, understood, and agreed to all the terms and conditions mentioned in this agreement.
        This document constitutes the final and binding Service Agreement between <strong>${this.escapeHtml(companyName)}</strong> and <strong>${this.escapeHtml(quotation.customerName)}</strong>.
      </div>
    </div>

    <!-- ── Signatures ── -->
    <div class="section">
      <div class="section-title">Signatures</div>
      <div class="signatures">
        <div class="sig-block">
          <div class="sig-header">Authorized Signatory</div>
          <div class="sig-body">
            <div class="sig-line">Signature</div>
            <div class="sig-name">${this.escapeHtml(companyName)}</div>
            <div class="seal-area">Official Seal</div>
          </div>
        </div>
        <div class="sig-block">
          <div class="sig-header">Client Acknowledgement</div>
          <div class="sig-body">
            <div class="sig-line">Signature</div>
            <div class="sig-name">${this.escapeHtml(quotation.customerName)}</div>
            <div class="sig-date">Date: ____________________</div>
          </div>
        </div>
      </div>
    </div>

    <!-- ── Footer ── -->
    <div class="doc-footer">
      <span>Generated by <strong>${this.escapeHtml(companyName)}</strong></span>
      <span>Agreement No: <strong>${this.escapeHtml(quotation.quotationNumber)}</strong></span>
      <span>Confidential Document</span>
    </div>

  </div>
</body>
</html>`;

    return { html };
  }

  async initiateAgreement(
    id: string,
    customPdfBase64?: string,
    _customPdfFilename?: string,
  ) {
    validateCustomAgreementPdfRejected(customPdfBase64);

    const captured = await captureAuthoritativeInitiationState({
      prisma: this.prisma as any,
      quotationId: id,
      assertDocumentCompatible: (q) => this.assertDocumentCompatible(q),
      normalizeCompanySetting: (raw) => this.normalizeCompanySetting(raw),
    });

    const isStructuredV2 =
      captured.token.presentationSchemaVersion === 1 &&
      this.isStructuredPresentationEnabled();

    resolveApplicableAgreementTerms(
      captured.detachedQuotation,
      captured.company,
      { failClosedOnMissing: true, quotationTotal: captured.detachedQuotation.grandTotal },
    );
    const v2EnvelopeCache = new Map<string, AgreementSnapshotEnvelopeV2>();
    const getOrBuildV2Envelope = (
      detachedQuotation: any,
      company: any,
      agreementId: string,
      issuedAt: Date | string,
    ) => {
      let envelope = v2EnvelopeCache.get(agreementId);
      if (!envelope) {
        envelope = this.buildStructuredAgreementEnvelope(
          detachedQuotation,
          company,
          agreementId,
          issuedAt,
        );
        v2EnvelopeCache.set(agreementId, envelope);
      }
      return envelope;
    };

    const candidate = await prepareAndVerifyCandidateAgreement({
      captured,
      renderHtml: (detachedQuotation, company, context) => {
        if (isStructuredV2 && context) {
          const envelope = getOrBuildV2Envelope(
            detachedQuotation,
            company,
            context.agreementId,
            context.issuedAt,
          );
          const verified = verifyAgreementSnapshotV2(envelope, context);
          const agreementPresentation = projectAgreementPresentation(verified);
          return renderStructuredAgreementHtml(agreementPresentation).html;
        }
        return this.renderAgreementHtml(detachedQuotation, company).html;
      },
      renderPdf: (detachedQuotation, company, context) => {
        if (isStructuredV2 && context) {
          const envelope = getOrBuildV2Envelope(
            detachedQuotation,
            company,
            context.agreementId,
            context.issuedAt,
          );
          const verified = verifyAgreementSnapshotV2(envelope, context);
          const agreementPresentation = projectAgreementPresentation(verified);
          return renderStructuredAgreementPdf(agreementPresentation);
        }
        return this.pdfService.generateAgreementPdf(detachedQuotation, company);
      },
      buildSnapshot: (detachedQuotation, company, agreementId, issuedAt) => {
        if (isStructuredV2) {
          return getOrBuildV2Envelope(
            detachedQuotation,
            company,
            agreementId,
            issuedAt,
          );
        }
        return makeAgreementSnapshot(
          detachedQuotation,
          company,
          agreementId,
          issuedAt,
        );
      },
    });

    const persisted = await persistProtectedInitiation({
      prisma: this.prisma as any,
      candidate,
      assertDocumentCompatible: (q) => this.assertDocumentCompatible(q),
    });

    // E43-FIND-07: Isolate each post-commit notification channel independently so synchronous or async
    // notification failures never prevent other channels or report committed issuance as failed.
    if (captured.token.status !== QuotationStatus.FINALIZED) {
      try {
        void Promise.resolve(
          this.workflowGateway.emitQuotationStatusUpdated({
            quotationId: persisted.id,
            quotationNumber: persisted.quotationNumber,
            customerPhone: persisted.customerPhone,
            status: persisted.status,
          }),
        ).catch((err: unknown) => {
          this.logger.error(
            `Post-commit quotation status gateway error for ${persisted.quotationNumber}: ${sanitizeNotificationError(err)}`,
          );
        });
      } catch (err) {
        this.logger.error(
          `Post-commit quotation status gateway error for ${persisted.quotationNumber}: ${sanitizeNotificationError(err)}`,
        );
      }
    }

    try {
      void Promise.resolve(
        this.workflowGateway.emitAgreementInitiated({
          quotationId: persisted.id,
          quotationNumber: persisted.quotationNumber,
          customerPhone: persisted.customerPhone,
        }),
      ).catch((err: unknown) => {
        this.logger.error(
          `Post-commit agreement initiated gateway error for ${persisted.quotationNumber}: ${sanitizeNotificationError(err)}`,
        );
      });
    } catch (err) {
      this.logger.error(
        `Post-commit agreement initiated gateway error for ${persisted.quotationNumber}: ${sanitizeNotificationError(err)}`,
      );
    }

    try {
      void Promise.resolve(
        this.notifyCustomerByEmail(
          persisted.id,
          'AGREEMENT_INITIATED',
          undefined,
          undefined,
          persisted.agreementId,
        ),
      ).catch((err: unknown) => {
        this.logger.error(
          `Post-commit notification dispatch error for quotation ${persisted.quotationNumber}: ${sanitizeNotificationError(err)}`,
        );
      });
    } catch (err) {
      this.logger.error(
        `Post-commit notification dispatch error for quotation ${persisted.quotationNumber}: ${sanitizeNotificationError(err)}`,
      );
    }

    return {
      message: 'Agreement initiated successfully',
      quotationId: persisted.id,
      quotationNumber: persisted.quotationNumber,
      agreementStatus: persisted.agreementStatus,
      agreementId: persisted.agreementId,
    };
  }

  async requestCustomerOtp(phone: string, requestedChannel: string = '11') {
    const normalizedPhone = this.normalizePhone(phone);
    if (!/^\d{10}$/.test(normalizedPhone)) {
      throw new BadRequestException('Valid phone number is required');
    }

    await this.ensureNoAdminCustomerCredentialConflict(normalizedPhone);
    const existingCustomer = await this.isKnownPortalCustomer(normalizedPhone);

    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const channel = requestedChannel === '12' || requestedChannel === 'WHATSAPP' ? '12' : '11';

    // Dispatch OTP via MSG91 Widget Platform
    const msg91Result = await this.msg91.sendWidgetOtp(normalizedPhone, channel);

    let codeHash: string;
    let fallbackDevCode: string | undefined;
    const strictDeployment = isStrictDeploymentMode(process.env);
    const maskedPhone = maskPhoneForLog(normalizedPhone);

    if (msg91Result.success && msg91Result.reqId) {
      codeHash = `msg91:${msg91Result.reqId}`;
      this.logger.log(`MSG91 OTP requested for ${maskedPhone} via channel ${channel}, reqId=${msg91Result.reqId}`);
    } else {
      if (strictDeployment) {
        this.logger.error(
          `MSG91 OTP dispatch failed in strict deployment mode for ${maskedPhone}: gateway unavailable`,
        );
        throw new BadGatewayException(
          'Failed to dispatch OTP from SMS/WhatsApp gateway. Please try WhatsApp or retry shortly.',
        );
      }
      const code = String(Math.floor(1000 + Math.random() * 9000));
      fallbackDevCode = code;
      codeHash = await this.hashOtp(code);
      this.logger.warn(`MSG91 offline/dev fallback. Local OTP issued for ${maskedPhone}.`);
    }

    await this.prisma.customerPortalOtp.create({
      data: {
        phone: normalizedPhone,
        codeHash,
        expiresAt,
      },
    });

    return {
      message: channel === '12' ? 'OTP sent via WhatsApp' : 'OTP sent via SMS',
      channel,
      existingCustomer,
      ...(fallbackDevCode && !strictDeployment ? { otp: fallbackDevCode } : {}),
    };
  }

  async resendCustomerOtp(phone: string, requestedChannel?: string) {
    const normalizedPhone = this.normalizePhone(phone);
    const channel = requestedChannel === '12' || requestedChannel === 'WHATSAPP' ? '12' : '11';
    const latestOtp = await this.prisma.customerPortalOtp.findFirst({
      where: {
        phone: normalizedPhone,
        verifiedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (latestOtp && latestOtp.codeHash.startsWith('msg91:')) {
      const reqId = latestOtp.codeHash.replace('msg91:', '');
      const retryRes = await this.msg91.retryWidgetOtp(reqId, channel);
      if (retryRes.success) {
        return {
          message: channel === '12' ? 'OTP resent via WhatsApp' : 'OTP resent via SMS',
          channel,
        };
      }
    }

    return this.requestCustomerOtp(phone, channel);
  }

  async verifyCustomerOtp(
    phone: string,
    otp: string,
    name?: string,
    email?: string,
    msg91Token?: string,
  ) {
    const normalizedPhone = this.normalizePhone(phone);
    if (!/^\d{10}$/.test(normalizedPhone)) {
      throw new BadRequestException('Valid phone number is required');
    }

    await this.ensureNoAdminCustomerCredentialConflict(normalizedPhone, email);
    const existingCustomer = await this.isKnownPortalCustomer(normalizedPhone);

    if (!existingCustomer && !name?.trim()) {
      throw new BadRequestException('Name is required for new customer');
    }

    let isVerified = false;
    if (msg91Token) {
      const msg91Valid = await this.msg91.verifyWidgetAccessToken(msg91Token);
      if (msg91Valid) {
        isVerified = true;
      }
    }

    if (!isVerified) {
      const latestOtp = await this.prisma.customerPortalOtp.findFirst({
        where: {
          phone: normalizedPhone,
          verifiedAt: null,
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!latestOtp || latestOtp.expiresAt <= new Date()) {
        throw new UnauthorizedException('OTP expired or invalid');
      }

      if (latestOtp.codeHash.startsWith('msg91:')) {
        const reqId = latestOtp.codeHash.replace('msg91:', '');
        const msg91Matched = await this.msg91.verifyWidgetOtp(reqId, otp);
        if (!msg91Matched) {
          await this.prisma.customerPortalOtp.update({
            where: { id: latestOtp.id },
            data: { attempts: { increment: 1 } },
          });
          throw new UnauthorizedException('Invalid OTP');
        }
      } else {
        if (isStrictDeploymentMode(process.env)) {
          throw new UnauthorizedException('OTP expired or invalid');
        }
        const matched = await this.compareOtp(otp, latestOtp.codeHash);
        if (!matched) {
          await this.prisma.customerPortalOtp.update({
            where: { id: latestOtp.id },
            data: { attempts: { increment: 1 } },
          });
          throw new UnauthorizedException('OTP expired or invalid');
        }
      }

      await this.prisma.customerPortalOtp.update({
        where: { id: latestOtp.id },
        data: { verifiedAt: new Date() },
      });
    } else {
      await this.prisma.customerPortalOtp.updateMany({
        where: {
          phone: normalizedPhone,
          verifiedAt: null,
        },
        data: { verifiedAt: new Date() },
      });
    }

    const secret =
      this.configService.get<string>('CUSTOMER_PORTAL_JWT_SECRET') ??
      this.configService.getOrThrow<string>('JWT_ACCESS_SECRET');
    const expiresIn =
      this.configService.get<string>('CUSTOMER_PORTAL_JWT_EXPIRES') ?? '7d';

    const accessToken = await this.jwtService.signAsync(
      {
        phone: normalizedPhone,
        type: 'customer_portal',
      },
      {
        secret,
        expiresIn: expiresIn as any,
      },
    );

    const pendingOtpRequests = await this.prisma.quotation.findMany({
      where: {
        customerPhone: normalizedPhone,
        source: 'CUSTOMER_PORTAL',
        agreementStatus: { not: AgreementStatus.ACCEPTED },
        acceptedAgreementId: null,
        isDeleted: false,
        requestStatus: { in: ['NEW', 'CONTACTED'] as any },
      },
      select: {
        id: true,
        quotationNumber: true,
        customerPhone: true,
      },
    });

    const resolvedCustomerEmail = email?.trim().toLowerCase() || null;
    if (resolvedCustomerEmail) {
      await this.prisma.quotation.updateMany({
        where: {
          customerPhone: normalizedPhone,
          customerEmail: null,
          agreementStatus: { not: AgreementStatus.ACCEPTED },
          acceptedAgreementId: null,
          isDeleted: false,
        },
        data: {
          customerEmail: resolvedCustomerEmail,
        },
      });
    }

    if (pendingOtpRequests.length > 0) {
      await this.prisma.quotation.updateMany({
        where: {
          id: { in: pendingOtpRequests.map((item) => item.id) },
          agreementStatus: { not: AgreementStatus.ACCEPTED },
          acceptedAgreementId: null,
        },
        data: {
          requestStatus: 'OTP_VERIFIED',
          requestStatusUpdatedAt: new Date(),
          ...(resolvedCustomerEmail ? { customerEmail: resolvedCustomerEmail } : {}),
        },
      });
      for (const request of pendingOtpRequests) {
        this.workflowGateway.emitRequestStatusUpdated({
          quotationId: request.id,
          quotationNumber: request.quotationNumber,
          customerPhone: request.customerPhone,
          requestStatus: 'OTP_VERIFIED',
        });
      }
    }

    this.workflowGateway.emitCustomerOtpVerified({
      customerPhone: normalizedPhone,
      existingCustomer,
    });

    const resolvedCustomerName =
      name?.trim() || (await this.findMostRecentCustomerName(normalizedPhone)) || null;

    return {
      accessToken,
      phone: normalizedPhone,
      existingCustomer,
      customerName: resolvedCustomerName,
      customerEmail: email?.trim() || null,
    };
  }

  async getPublicWebsiteContent() {
    const [gallery, reviews, companySetting] = await this.prisma.$transaction([
      this.prisma.media.findMany({
        where: { isWebsiteGallery: true },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          title: true,
          description: true,
          type: true,
          url: true,
          thumbnailUrl: true,
          isFeatured: true,
          createdAt: true,
        },
      }),
      this.prisma.websiteReview.findMany({
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          clientName: true,
          title: true,
          testimonial: true,
          rating: true,
          mediaUrl: true,
          mediaType: true,
          isFeatured: true,
        },
      }),
      this.prisma.setting.findUnique({
        where: { key: 'company' },
        select: { value: true },
      }),
    ]);

    const company = this.normalizeCompanySetting(
      (companySetting?.value as Record<string, unknown> | null) ?? null,
    );
    return {
      company: {
        app: company.app,
        name: company.name,
        legalName: company.legalName,
        logoName: company.logoName,
        logoUrl: company.logoUrl,
        faviconUrl: company.faviconUrl,
        tagline: company.tagline,
        website: company.website,
        contact: company.contact,
        altContact: company.altContact,
        email: company.email,
        gstNumber: company.gstNumber,
        address: company.address,
      },
      gallery,
      reviews,
    };
  }

  async getMyPortalQuotations(phone: string) {
    const normalizedPhone = this.normalizePhone(phone);
    return this.prisma.quotation.findMany({
      where: {
        OR: this.buildPortalPhoneWhere(normalizedPhone),
        source: 'CUSTOMER_PORTAL',
        isDeleted: false,
      },
      include: {
        sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        items: {
          orderBy: { sortOrder: 'asc' },
          include: {
            item: {
              include: {
                category: true,
              },
            },
          },
        },
        referenceImages: {
          where: { isCustomerVisible: true },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          include: { asset: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getMyPortalQuotationById(phone: string, id: string) {
    const normalizedPhone = this.normalizePhone(phone);
    const quotation = await this.prisma.quotation.findFirst({
      where: {
        id,
        OR: this.buildPortalPhoneWhere(normalizedPhone),
        source: 'CUSTOMER_PORTAL',
        isDeleted: false,
      },
      include: {
        sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        items: {
          orderBy: { sortOrder: 'asc' },
          include: {
            item: {
              include: {
                category: true,
              },
            },
          },
        },
        referenceImages: {
          where: { isCustomerVisible: true },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          include: { asset: true },
        },
      },
    });

    if (!quotation) {
      throw new NotFoundException('Quotation not found');
    }

    return quotation;
  }

  async updateMyPortalQuotation(phone: string, id: string, dto: CreateQuotationDto) {
    const quotation = await this.getMyPortalQuotationById(phone, id);
    if (hasAcceptedAgreementMarkers(quotation) || quotation.agreementStatus === AgreementStatus.INITIATED) {
      throw new ConflictException({
        statusCode: 409,
        code: 'ACCEPTED_AGREEMENT_PROTECTED',
        message: 'This quotation cannot be modified once an agreement is active or accepted.',
      });
    }
    const requestStatus = (quotation.requestStatus ?? 'NEW').toUpperCase();
    if (!['NEW', 'OTP_VERIFIED'].includes(requestStatus)) {
      throw new BadRequestException(
        'This quotation can no longer be edited as it is already under review',
      );
    }
    const updated = await this.update(id, dto, quotation.updatedAt);
    this.workflowGateway.emitRequestUpdated({
      quotationId: updated.id,
      quotationNumber: updated.quotationNumber,
      customerPhone: updated.customerPhone,
      requestStatus: updated.requestStatus,
    });
    return updated;
  }

  async respondMyPortalQuotation(
    phone: string,
    id: string,
    action: 'ACCEPT' | 'DECLINE' | 'INTERESTED',
    reason?: string,
    reviewVersion?: number,
  ) {
    const quotation = await this.getMyPortalQuotationById(phone, id);
    this.assertDocumentCompatible(quotation);
    if (hasAcceptedAgreementMarkers(quotation) || quotation.agreementStatus === AgreementStatus.INITIATED) {
      throw new ConflictException({
        statusCode: 409,
        code: 'ACCEPTED_AGREEMENT_PROTECTED',
        message: 'This quotation cannot be modified once an agreement is active or accepted.',
      });
    }
    if (!Number.isInteger(reviewVersion) || reviewVersion !== quotation.reviewVersion) throw new ConflictException({ code: 'STALE_QUOTATION', message: 'This quotation has been updated. Please review the latest details before responding.' });
    if ((quotation.requestStatus ?? 'NEW') !== CustomerRequestStatus.QUOTED) {
      throw new BadRequestException(
        'Customer response is allowed only after admin marks it as quoted',
      );
    }

    const trimmedReason = reason?.trim() || '';
    if (action === 'DECLINE' && !trimmedReason) {
      throw new BadRequestException('Reason is mandatory when declining');
    }

    const nextStatus =
      action === 'ACCEPT'
        ? CustomerRequestStatus.CONVERTED
        : action === 'DECLINE'
          ? CustomerRequestStatus.CLOSED_REJECTED
          : CustomerRequestStatus.CONTACTED;

    const nextNotes = this.buildCustomerResponseNotes(
      quotation.notes ?? '',
      action,
      trimmedReason,
    );

    const updated = await this.prisma.quotation.update({
      where: {
        id: quotation.id,
        updatedAt: quotation.updatedAt,
        reviewVersion,
        requestStatus: CustomerRequestStatus.QUOTED,
        agreementStatus: { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] },
        isDeleted: false,
        AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
      },
      data: {
        requestStatus: nextStatus,
        requestStatusUpdatedAt: new Date(),
        notes: nextNotes,
      },
      select: {
        id: true,
        quotationNumber: true,
        customerPhone: true,
        requestStatus: true,
      },
    }).catch((error: unknown) => this.rethrowWriteConflict(error));

    this.workflowGateway.emitRequestStatusUpdated({
      quotationId: updated.id,
      quotationNumber: updated.quotationNumber,
      customerPhone: updated.customerPhone,
      requestStatus: updated.requestStatus ?? nextStatus,
    });

    if (action === 'INTERESTED') {
      this.workflowGateway.emitCustomerInterested({
        quotationId: updated.id,
        quotationNumber: updated.quotationNumber,
        customerPhone: updated.customerPhone,
        reason: trimmedReason || undefined,
      });
    }

    return {
      message:
        action === 'ACCEPT'
          ? 'Quote accepted successfully'
          : action === 'DECLINE'
            ? 'Quote declined'
            : 'Marked as interested. Admin will contact you shortly',
      requestStatus: updated.requestStatus,
      adminContact:
        action === 'INTERESTED'
          ? await this.getAdminContactSummary()
          : undefined,
    };
  }

  async getMyPortalAgreementHtml(phone: string, id: string) {
    const normalizedPhone = this.normalizePhone(phone);
    if (!/^\d{10}$/.test(normalizedPhone)) {
      throw new NotFoundException('Quotation not found');
    }
    const retrieved = await retrieveProtectedPortalAgreementHtml(
      this.prisma,
      this.buildPortalPhoneWhere(normalizedPhone),
      id,
    );
    return {
      html: retrieved.html,
      agreementId: retrieved.agreementId,
      commercialVersion: retrieved.commercialVersion,
      presentation: retrieved.presentation,
    };
  }

  async getMyPortalQuotationHtml(phone: string, id: string) {
    const quotation = await this.getMyPortalQuotationById(phone, id);
    this.assertDocumentCompatible(quotation);
    return this.renderPrintableHtml(quotation as Awaited<ReturnType<QuotationsService['findOne']>>, await this.getCompanyBranding());
  }

  async acceptMyPortalAgreement(
    phone: string,
    id: string,
    agreementId: string,
    commercialVersion: number,
  ) {
    const persisted = await persistProtectedAcceptance({
      prisma: this.prisma as any,
      input: {
        quotationId: id,
        customerPhone: phone,
        agreementId,
        commercialVersion,
      },
      assertDocumentCompatible: (q) => this.assertDocumentCompatible(q),
    });

    try {
      void Promise.resolve(
        this.workflowGateway.emitAgreementFeedback({
          quotationId: persisted.id,
          quotationNumber: persisted.quotationNumber,
          customerPhone: persisted.customerPhone,
          status: 'ACCEPTED',
        }),
      ).catch((err: unknown) => {
        this.logger?.error?.(
          `Post-commit agreement acceptance gateway notification failed for quotation=${persisted.id} revision=${persisted.acceptedAgreementId ?? persisted.activeAgreementId} error=${
            err instanceof Error ? err.name : 'UnknownError'
          }`,
        );
      });
    } catch (err) {
      this.logger?.error?.(
        `Post-commit agreement acceptance gateway notification failed for quotation=${persisted.id} revision=${persisted.acceptedAgreementId ?? persisted.activeAgreementId} error=${
          err instanceof Error ? err.name : 'UnknownError'
        }`,
      );
    }

    try {
      void Promise.resolve(
        this.notifyCustomerByEmail(
          persisted.id,
          'AGREEMENT_ACCEPTED',
          undefined,
          undefined,
          persisted.acceptedAgreementId ?? persisted.activeAgreementId,
        ),
      ).catch((err: unknown) => {
        this.logger?.error?.(
          `Post-commit agreement acceptance email notification failed for quotation=${persisted.id} revision=${persisted.acceptedAgreementId ?? persisted.activeAgreementId} error=${
            err instanceof Error ? err.name : 'UnknownError'
          }`,
        );
      });
    } catch (err) {
      this.logger?.error?.(
        `Post-commit agreement acceptance email notification failed for quotation=${persisted.id} revision=${persisted.acceptedAgreementId ?? persisted.activeAgreementId} error=${
          err instanceof Error ? err.name : 'UnknownError'
        }`,
      );
    }

    return {
      message: 'Agreement accepted successfully',
      agreementStatus: persisted.agreementStatus,
      acceptedAgreementId: persisted.acceptedAgreementId,
      acceptedCommercialVersion: persisted.acceptedCommercialVersion,
      acceptedDocumentSha256: persisted.acceptedDocumentSha256,
    };
  }

  async rejectMyPortalAgreement(
    phone: string,
    id: string,
    reason: string,
    agreementId: string,
    commercialVersion: number,
  ) {
    const persisted = await persistProtectedRejection({
      prisma: this.prisma as any,
      input: {
        quotationId: id,
        customerPhone: phone,
        agreementId,
        commercialVersion,
        reason,
      },
      assertDocumentCompatible: (q) => this.assertDocumentCompatible(q),
    });

    try {
      void Promise.resolve(
        this.workflowGateway.emitAgreementFeedback({
          quotationId: persisted.id,
          quotationNumber: persisted.quotationNumber,
          customerPhone: persisted.customerPhone,
          status: 'REJECTED',
          reason: persisted.agreementRejectReason ?? undefined,
        }),
      ).catch((err: unknown) => {
        this.logger?.error?.(
          `Post-commit agreement rejection gateway notification failed for quotation=${persisted.id} revision=${persisted.activeAgreementId} error=${
            err instanceof Error ? err.name : 'UnknownError'
          }`,
        );
      });
    } catch (err) {
      this.logger?.error?.(
        `Post-commit agreement rejection gateway notification failed for quotation=${persisted.id} revision=${persisted.activeAgreementId} error=${
          err instanceof Error ? err.name : 'UnknownError'
        }`,
      );
    }

    return {
      message: 'Agreement sent back for correction',
      agreementStatus: persisted.agreementStatus,
      activeAgreementId: persisted.activeAgreementId,
      commercialVersion: persisted.commercialVersion,
    };
  }

  async remove(id: string) {
    const deleted = await persistProtectedQuotationDeletion({
      prisma: this.prisma as any,
      quotationId: id,
    });

    try {
      this.workflowGateway.emitRequestUpdated({
        quotationId: deleted.id,
        quotationNumber: deleted.quotationNumber,
        customerPhone: deleted.customerPhone,
        requestStatus: 'DELETED',
      });
    } catch (err) {
      this.logger?.error?.(
        `Post-commit quotation delete gateway notification failed for quotation=${deleted.id} error=${
          err instanceof Error ? err.name : 'UnknownError'
        }`,
      );
    }

    return { message: 'Quotation deleted' };
  }

  private isStructuredPresentationEnabled(): boolean {
    return process.env.QUOTATION_PRESENTATION_FOUNDATION === 'true';
  }

  private assertDocumentCompatible(quotation: { presentationSchemaVersion?: number | null; items?: Array<{ pricingKind?: string | null; pricingGroupId?: string | null; groupPricingMode?: string | null }> }) {
    if (quotation.presentationSchemaVersion != null) {
      if (
        quotation.presentationSchemaVersion !== 1 ||
        !this.isStructuredPresentationEnabled()
      ) {
        throw new BadRequestException('Structured quotation presentation is not yet supported by customer documents or acceptance');
      }
    }
    const items = quotation.items ?? [];
    const groups = items.filter(item => item.pricingKind === 'GROUP');
    const ids = groups.map(group => group.pricingGroupId);
    if (ids.some(id => !id) || new Set(ids).size !== ids.length || groups.some(group => group.groupPricingMode && !['FIXED', 'PER_PERSON'].includes(group.groupPricingMode)) || items.some(item => item.pricingKind === 'GROUP_DISH' && (!item.pricingGroupId || !ids.includes(item.pricingGroupId)))) {
      throw new BadRequestException('Quotation contains ambiguous group rows that require review before issuing documents');
    }
  }

  private rethrowWriteConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      throw new ConflictException({ code: 'STALE_REVIEW', message: 'Quotation or agreement changed; reload and review before trying again.' });
    }
    throw error;
  }

  private async normalizeItems(
    items: QuotationLineDto[],
    menuId?: string,
    allowedExistingItemIds?: ReadonlySet<string>,
  ) {
    const resolvedItems = [...items];
    if (menuId) {
      const menu = await this.prisma.menu.findUnique({
        where: { id: menuId },
        include: { menuItems: { include: { item: true }, orderBy: { sortOrder: 'asc' } } },
      });
      if (!menu) throw new BadRequestException('Invalid menu selected');
      const existingItemIds = new Set(resolvedItems.map((item) => item.itemId).filter(Boolean));
      const typed = items.some((item) => Boolean(item.pricingKind));
      for (const menuItem of menu.menuItems) {
        if (!existingItemIds.has(menuItem.itemId)) {
          resolvedItems.push({
            itemId: menuItem.itemId, name: menuItem.item.name, quantity: 1,
            unit: menuItem.item.unit ?? undefined, unitPrice: 0,
            pricingKind: typed ? 'ITEM' : undefined,
          });
        }
      }
    }
    const newlyLinkedItemIds = Array.from(
      new Set(
        resolvedItems
          .map((item) => item.itemId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
          .filter((id) => !allowedExistingItemIds || !allowedExistingItemIds.has(id)),
      ),
    );
    if (newlyLinkedItemIds.length > 0 && typeof this.prisma?.item?.findMany === 'function') {
      const activeItems = await this.prisma.item.findMany({
        where: { id: { in: newlyLinkedItemIds }, isActive: true },
        select: { id: true },
      });
      if (activeItems.length !== newlyLinkedItemIds.length) {
        throw new BadRequestException(
          'Inactive or retired catalog items cannot be selected on a quotation or request.',
        );
      }
    }
    return priceQuotationLines(resolvedItems);
  }

  private calculateTotals(
    items: Array<{ amount: Prisma.Decimal }>,
    dto: { discountAmount?: number; extraChargesAmount?: number; gstPercent?: number },
  ) {
    const fallback = Number(process.env.GST_PERCENT_DEFAULT ?? 5);
    return calculateQuotationTotals(items, {
      ...dto,
      gstPercent: dto.gstPercent ?? (Number.isFinite(fallback) ? fallback : 5),
    });
  }

  private mapPublicRequestStatusToDb(status: string): CustomerRequestStatus {
    const normalized = status.trim().toUpperCase();
    const map: Record<string, CustomerRequestStatus> = {
      REQUESTED: CustomerRequestStatus.NEW,
      UNDER_REVIEW: CustomerRequestStatus.CONTACTED,
      REVIEWING: CustomerRequestStatus.CONTACTED,
      QUOTED: CustomerRequestStatus.QUOTED,
      ACCEPTED: CustomerRequestStatus.CONVERTED,
      DECLINED: CustomerRequestStatus.CLOSED_REJECTED,
      CONTACTED: CustomerRequestStatus.CONTACTED,
      FINALIZED: CustomerRequestStatus.CONVERTED,
      REJECTED: CustomerRequestStatus.CLOSED_REJECTED,
      NEW: CustomerRequestStatus.NEW,
      OTP_VERIFIED: CustomerRequestStatus.OTP_VERIFIED,
      CONVERTED: CustomerRequestStatus.CONVERTED,
      CLOSED_REJECTED: CustomerRequestStatus.CLOSED_REJECTED,
    };

    const resolved = map[normalized];
    if (!resolved) {
      throw new BadRequestException(`Invalid request status: ${status}`);
    }
    return resolved;
  }

  private buildCustomerResponseNotes(
    existingNotes: string,
    action: 'ACCEPT' | 'DECLINE' | 'INTERESTED',
    reason?: string,
  ) {
    const lines = existingNotes
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => line && !line.includes(this.customerInterestedTag));

    if (action === 'INTERESTED') {
      lines.push(
        `${this.customerInterestedTag} ${new Date().toISOString()}${reason ? ` - ${reason}` : ''}`,
      );
      return lines.join('\n');
    }

    if (reason) {
      lines.push(
        `[CUSTOMER_${action}] ${new Date().toISOString()} - ${reason}`,
      );
    }
    return lines.join('\n');
  }

  private async getAdminContactSummary() {
    const companySetting = await this.prisma.setting.findUnique({
      where: { key: 'company' },
      select: { value: true },
    });
    const company = (companySetting?.value as Record<string, unknown> | null) ?? {};

    const firstAdmin = await this.prisma.user.findFirst({
      where: {
        role: Role.ADMIN,
        isActive: true,
      },
      select: {
        name: true,
        phone: true,
        email: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    return {
      name: String(company.name ?? firstAdmin?.name ?? 'Admin Team'),
      phone: String(company.contact ?? firstAdmin?.phone ?? ''),
      email: String(company.email ?? firstAdmin?.email ?? ''),
    };
  }

  private async getCompanyBranding() {
    const companySetting = await this.prisma.setting.findUnique({
      where: { key: 'company' },
      select: { value: true },
    });
    return this.normalizeCompanySetting(
      (companySetting?.value as Record<string, unknown> | null) ?? null,
    );
  }

  private normalizeCompanySetting(raw: Record<string, unknown> | null) {
    const app = this.resolveCompanyAppUrl(
      String(raw?.app ?? 'https://thankamevents.in/admin'),
    );
    const name = String(raw?.name ?? 'Thankam Events');
    const legalName = String(raw?.legalName ?? name);
    const logoName = String(raw?.logoName ?? 'Logo');
    const website = String(raw?.website ?? 'https://thankamevents.in');
    const contact = String(raw?.contact ?? '+91');
    const altContact = String(raw?.altContact ?? '');
    const email = String(raw?.email ?? 'info@thankamevents.in');
    const address = String(raw?.address ?? 'Kerala, India');
    const gstNumber = String(raw?.gstNumber ?? '');
    const tagline = String(raw?.tagline ?? 'Celebrations Crafted');
    const defaultTerms =
      typeof raw?.defaultTerms === 'string' ? raw.defaultTerms.trim() : '';
    const logoUrl = this.resolveCompanyAssetUrl(String(raw?.logoUrl ?? ''), website);
    const faviconUrl = this.resolveCompanyAssetUrl(
      String(raw?.faviconUrl ?? ''),
      website,
    );
    return {
      app,
      name,
      legalName,
      logoName,
      logoUrl,
      faviconUrl,
      tagline,
      website,
      contact,
      altContact,
      email,
      gstNumber,
      address,
      defaultTerms,
    };
  }

  private sanitizeSafeUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (!trimmed || /[\s<>"'`\\]/.test(trimmed)) return '';
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:'
        ? parsed.toString()
        : '';
    } catch {
      return '';
    }
  }

  private resolveCompanyAssetUrl(url: string, website: string) {
    const trimmed = url.trim();
    if (!trimmed || /[\s<>"'`\\]/.test(trimmed)) return '';

    const localAppAssetMatch =
      /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(\/(?:uploads|assets)\/[^?#\s]+(?:[?#][^#\s]*)?)$/i.exec(
        trimmed,
      );
    const normalizedPath = localAppAssetMatch
      ? localAppAssetMatch[1]
      : trimmed.startsWith('/') && !trimmed.startsWith('//')
        ? trimmed
        : null;

    if (normalizedPath) {
      const candidateBase =
        process.env.PUBLIC_ASSET_ORIGIN ??
        process.env.APP_URL ??
        website ??
        '';
      try {
        const baseUrl = new URL(candidateBase.trim());
        const baseIsValid =
          (baseUrl.protocol === 'https:' || baseUrl.protocol === 'http:') &&
          (!isStrictDeploymentMode(process.env) || !isLocalOrPrivateHost(baseUrl.hostname));
        if (baseIsValid) {
          return this.sanitizeSafeUrl(`${baseUrl.origin}${normalizedPath}`);
        }
      } catch {
        // Fall through to safe application-relative path when origin is unset or local-only
      }
      if (isStrictDeploymentMode(process.env)) {
        return normalizedPath;
      }
      return localAppAssetMatch ? this.sanitizeSafeUrl(trimmed) : normalizedPath;
    }

    if (/^https?:\/\//i.test(trimmed)) {
      if (isStrictDeploymentMode(process.env)) {
        try {
          if (isLocalOrPrivateHost(new URL(trimmed).hostname)) return '';
        } catch {
          return '';
        }
      }
      return this.sanitizeSafeUrl(trimmed);
    }
    return '';
  }

  private resolveCompanyAppUrl(url: string) {
    const trimmed = url.trim();
    if (!trimmed || trimmed === 'https://app.thankamevents.in') {
      return 'https://thankamevents.in/admin';
    }
    return this.sanitizeSafeUrl(trimmed) || 'https://thankamevents.in/admin';
  }

  private toDocumentBranding(
    company: Partial<ReturnType<QuotationsService['normalizeCompanySetting']>>,
  ): DocumentBranding {
    return {
      name: cleanOptionalText(company.name) ?? 'Thankam Events',
      legalName:
        cleanOptionalText(company.legalName) ??
        cleanOptionalText(company.name) ??
        'Thankam Events',
      tagline: cleanOptionalText(company.tagline),
      website: cleanOptionalText(company.website),
      contact: cleanOptionalText(company.contact),
      altContact: cleanOptionalText(company.altContact),
      email: cleanOptionalText(company.email),
      address: cleanOptionalText(company.address),
      gstNumber: cleanOptionalText(company.gstNumber),
      logoDataUri: prepareLocalLogoDataUri(),
    };
  }

  private buildStructuredAgreementEnvelope(
    quotation: any,
    company: Partial<ReturnType<QuotationsService['normalizeCompanySetting']>>,
    agreementId: string,
    issuedAt: Date | string,
  ): AgreementSnapshotEnvelopeV2 {
    const presentation = projectCustomerQuotation(quotation);
    const applicableTerms = resolveApplicableAgreementTerms(quotation, company, {
      failClosedOnMissing: true,
    });
    return createAgreementSnapshotV2({
      identity: {
        agreementId,
        quotationId: String(quotation.id),
        quotationReference: String(quotation.quotationNumber),
        commercialVersion: Number(quotation.commercialVersion ?? 1),
        issuedAt,
      },
      presentation,
      branding: this.toDocumentBranding(company),
      applicableTerms,
    });
  }

  private buildDraftStructuredAgreementPresentation(
    quotation: any,
    company: Partial<ReturnType<QuotationsService['normalizeCompanySetting']>>,
  ): AgreementPresentationV1 {
    const presentation = projectCustomerQuotation(quotation);
    const applicableTerms = resolveApplicableAgreementTerms(quotation, company, {
      failClosedOnMissing: true,
    });
    const issuedAt =
      quotation.updatedAt ?? quotation.createdAt ?? new Date();
    const docBranding = this.toDocumentBranding(company);
    return {
      schemaVersion: 1,
      documentType: 'AGREEMENT',
      identity: {
        agreementId: 'DRAFT-PREVIEW',
        quotationId: String(quotation.id),
        quotationReference: String(quotation.quotationNumber),
        commercialVersion: Number(quotation.commercialVersion ?? 1),
        issuedAt:
          issuedAt instanceof Date
            ? issuedAt.toISOString()
            : new Date(issuedAt).toISOString(),
      },
      presentation,
      branding: {
        name: docBranding.name,
        legalName: docBranding.legalName,
        tagline: docBranding.tagline ?? null,
        website: docBranding.website ?? null,
        contact: docBranding.contact ?? null,
        altContact: docBranding.altContact ?? null,
        email: docBranding.email ?? null,
        address: docBranding.address ?? null,
        gstNumber: docBranding.gstNumber ?? null,
        logoDataUri: docBranding.logoDataUri ?? null,
      },
      applicableTerms,
    };
  }

  private async renderQuotationPdfBuffer(
    quotation: any,
    company: ReturnType<QuotationsService['normalizeCompanySetting']>,
  ): Promise<Buffer> {
    if (
      quotation.presentationSchemaVersion === 1 &&
      this.isStructuredPresentationEnabled()
    ) {
      this.assertDocumentCompatible(quotation);
      const projection = projectCustomerQuotation(quotation);
      const applicableTerms = this.resolveQuotationApplicableTerms(quotation, company);
      return renderStructuredQuotationPdf(
        projection,
        this.toDocumentBranding(company),
        { applicableTerms },
      );
    }
    return this.pdfService.generateQuotationPdf(quotation, company);
  }

  private async generateQuotationNumber() {
    const year = new Date().getFullYear();
    const prefix = `Q-${year}-`;
    const quotations = await this.prisma.quotation.findMany({
      where: { quotationNumber: { startsWith: prefix } },
      select: { quotationNumber: true },
    });
    const highest = quotations.reduce((max, { quotationNumber }) => {
      const suffix = quotationNumber.slice(prefix.length);
      return /^\d+$/.test(suffix) ? Math.max(max, Number(suffix)) : max;
    }, 0);
    return `${prefix}${String(highest + 1).padStart(4, '0')}`;
  }

  private toDecimal(value: number): Prisma.Decimal {
    return new Prisma.Decimal(Number(value.toFixed(2)));
  }

  private normalizePhone(phone: string) {
    const digits = phone.replace(/\D/g, '');
    return digits.length > 10 ? digits.slice(-10) : digits;
  }

  private async isKnownPortalCustomer(phone: string) {
    const existing = await this.prisma.quotation.count({
      where: {
        OR: this.buildPortalPhoneWhere(phone),
        isDeleted: false,
      },
    });
    return existing > 0;
  }

  private buildPortalPhoneWhere(phone: string): Prisma.QuotationWhereInput[] {
    return [{ customerPhone: phone }, { customerPhone: { endsWith: phone } }];
  }

  private async findMostRecentCustomerName(phone: string) {
    const row = await this.prisma.quotation.findFirst({
      where: {
        OR: this.buildPortalPhoneWhere(phone),
        isDeleted: false,
      },
      orderBy: { createdAt: 'desc' },
      select: { customerName: true },
    });
    return row?.customerName?.trim() || '';
  }

  private async ensureNoAdminCustomerCredentialConflict(
    phone: string,
    email?: string,
  ) {
    const phoneConflict = await this.prisma.user.findFirst({
      where: {
        phone: {
          not: null,
          endsWith: phone,
        },
      },
      select: { id: true, name: true, role: true },
    });
    if (phoneConflict) {
      throw new BadRequestException(
        'This phone number is registered as an official Admin/Staff account. Please log in via the Admin Portal or use a customer mobile number.',
      );
    }

    const trimmedEmail = email?.trim();
    if (!trimmedEmail) return;

    const emailConflict = await this.prisma.user.findFirst({
      where: {
        email: {
          equals: trimmedEmail,
          mode: 'insensitive',
        },
      },
      select: { id: true },
    });
    if (emailConflict) {
      throw new BadRequestException(
        'This email address is registered as an official Admin/Staff account. Please use a customer email address.',
      );
    }
  }

  private async hashOtp(otp: string) {
    const bcrypt = await import('bcrypt');
    return bcrypt.hash(otp, 10);
  }

  private async compareOtp(rawOtp: string, hash: string) {
    const bcrypt = await import('bcrypt');
    return bcrypt.compare(rawOtp, hash);
  }

  private escapeHtml(value: string) {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private getTemplateStyleCss(style: string) {
    const map: Record<string, string> = {
      MODERN_MINIMAL: `.MODERN_MINIMAL h2 { font-weight: 700; color: #0f172a; }`,
      PREMIUM_GOLD: `.PREMIUM_GOLD h2 { color: #8a6c2f; } .PREMIUM_GOLD th { background: #f3e8c8; }`,
      TRADITIONAL_KERALA: `.TRADITIONAL_KERALA h2 { color: #7c2d12; } .TRADITIONAL_KERALA th { background: #fde68a; }`,
      ELEGANT_CORPORATE: `.ELEGANT_CORPORATE h2 { color: #1d4ed8; } .ELEGANT_CORPORATE th { background: #dbeafe; }`,
      CLEAN_SIMPLE: `.CLEAN_SIMPLE h2 { color: #334155; }`,
    };

    return map[style] ?? map.CLEAN_SIMPLE;
  }

  // ─── PDF Stream Exporters ───────────────────────────────────────────────────

  async generatePdfStream(id: string, type: 'QUOTATION' | 'AGREEMENT') {
    if (type === 'AGREEMENT') {
      const retrieved = await retrieveProtectedAdminAgreementPdf(
        this.prisma,
        id,
        async (capturedDraft) => {
          this.assertDocumentCompatible(capturedDraft.quotation);
          const company = this.normalizeCompanySetting(
            capturedDraft.companySettingValue,
          );
          resolveApplicableAgreementTerms(capturedDraft.quotation, company, {
            failClosedOnMissing: true,
            quotationTotal: capturedDraft.quotation.grandTotal,
          });
          if (
            capturedDraft.quotation.presentationSchemaVersion === 1 &&
            this.isStructuredPresentationEnabled()
          ) {
            const draftPresentation =
              this.buildDraftStructuredAgreementPresentation(
                capturedDraft.quotation,
                company,
              );
            const buffer = await renderStructuredAgreementPdf(draftPresentation, {
              sampleNotice: 'DRAFT PREVIEW — NOT YET ISSUED',
            });
            return {
              buffer,
              filename: `Agreement-${capturedDraft.quotation.quotationNumber}.pdf`,
            };
          }
          const buffer = await this.pdfService.generateAgreementPdf(
            capturedDraft.quotation,
            company,
          );
          return { buffer, filename: `Agreement-${capturedDraft.quotation.quotationNumber}.pdf` };
        },
      );
      return { buffer: retrieved.buffer, filename: retrieved.filename };
    }
    const quotation = await this.findOne(id);
    this.assertDocumentCompatible(quotation);
    const company = await this.getCompanyBranding();
    const buffer = await this.renderQuotationPdfBuffer(quotation, company);
    return { buffer, filename: `Quotation-${quotation.quotationNumber}.pdf` };
  }

  async generatePortalPdfStream(phone: string, id: string, type: 'QUOTATION' | 'AGREEMENT') {
    if (type === 'AGREEMENT') {
      const normalizedPhone = this.normalizePhone(phone);
      if (!/^\d{10}$/.test(normalizedPhone)) {
        throw new NotFoundException('Quotation not found');
      }
      const retrieved = await retrieveProtectedPortalAgreementPdf(
        this.prisma,
        this.buildPortalPhoneWhere(normalizedPhone),
        id,
      );
      return { buffer: retrieved.buffer, filename: retrieved.filename };
    }
    const quotation = await this.getMyPortalQuotationById(phone, id);
    this.assertDocumentCompatible(quotation);
    const company = await this.getCompanyBranding();
    const buffer = await this.renderQuotationPdfBuffer(quotation, company);
    return { buffer, filename: `Quotation-${quotation.quotationNumber}.pdf` };
  }

  // ─── Customer Email Notifications ───────────────────────────────────────────

  private extractCustomerEmail(
    notes?: string | null,
    address?: string | null,
    directEmail?: string | null,
  ): string | null {
    if (directEmail && directEmail.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(directEmail.trim())) {
      return directEmail.trim().toLowerCase();
    }
    const text = `${notes || ''} ${address || ''}`;
    const tagMatch = text.match(/\[(?:Email|Customer Email|Mail):\s*([^\]\s]+)\]/i);
    if (tagMatch && tagMatch[1] && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(tagMatch[1].trim())) {
      return tagMatch[1].trim().toLowerCase();
    }

    const emailRegex = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/;
    const rawMatch = text.match(emailRegex);
    return rawMatch ? rawMatch[1].trim().toLowerCase() : null;
  }

  private async findMostRecentCustomerEmail(phone: string): Promise<string | null> {
    const prior = await this.prisma.quotation.findFirst({
      where: {
        customerPhone: phone,
        customerEmail: { not: null },
        isDeleted: false,
      },
      orderBy: { createdAt: 'desc' },
      select: { customerEmail: true },
    });
    return prior?.customerEmail ?? null;
  }

  async notifyCustomerByEmail(
    quotationId: string,
    eventType: 'QUOTATION_UPDATED' | 'AGREEMENT_INITIATED' | 'AGREEMENT_ACCEPTED' | 'QUOTATION_CREATED',
    providedPdfBuffer?: Buffer,
    providedPdfFilename?: string,
    intendedAgreementId?: string,
    overrideDestinationEmail?: string,
    rethrowProtectedErrors = false,
  ) {
    try {
      const isAgreementEmail =
        eventType === 'AGREEMENT_INITIATED' || eventType === 'AGREEMENT_ACCEPTED';
      const quotation = isAgreementEmail
        ? await this.prisma.quotation.findFirst({
            where: { id: quotationId, isDeleted: false },
            include: {
              sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
              items: { orderBy: { sortOrder: 'asc' } },
              menu: true,
            },
          })
        : await this.prisma.quotation.findUnique({
            where: { id: quotationId },
            include: {
              sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
              items: { orderBy: { sortOrder: 'asc' } },
              menu: true,
            },
          });
      if (!quotation) {
        return isAgreementEmail ? { success: false, error: 'Quotation not found' } : undefined;
      }
      if (!isAgreementEmail) {
        this.assertDocumentCompatible(quotation);
      }

      let customerEmail = overrideDestinationEmail?.trim().toLowerCase() || null;
      if (!customerEmail) {
        customerEmail = this.extractCustomerEmail(
          quotation.notes,
          quotation.customerAddress,
          quotation.customerEmail,
        );
      }

      // If still missing, check prior quotes with this customer's phone number
      if (!customerEmail && quotation.customerPhone) {
        customerEmail = await this.findMostRecentCustomerEmail(quotation.customerPhone);
      }

      if (!customerEmail) {
        this.logger.log(`No email found for quotation ${quotation.quotationNumber}, skipping email notification.`);
        return { success: false, error: 'No customer email specified for this quotation' };
      }

      const company = await this.getCompanyBranding();
      const customerName = quotation.customerName || 'Valued Customer';
      const eventDateStr = quotation.eventDate
        ? new Date(quotation.eventDate).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })
        : 'To Be Confirmed';

      const grandTotalStr = new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0,
      }).format(Number(quotation.grandTotal || 0));

      let subject = `Quotation #${quotation.quotationNumber} — Thankam Events`;
      let title = 'Quotation Update';
      let message = 'Your catering proposal has been updated. Please find the attached official PDF for details.';
      let portalUrl = 'https://thankamevents.in/customer/track';
      let buttonText = 'Review Proposal Online';
      let pdfBuffer: Buffer = providedPdfBuffer || Buffer.alloc(0);
      let pdfFilename = providedPdfFilename || `Quotation-${quotation.quotationNumber}.pdf`;

      if (eventType === 'QUOTATION_CREATED') {
        subject = `Inquiry Received #${quotation.quotationNumber} — Thankam Events`;
        title = 'Quotation Request Received';
        message =
          'Thank you for choosing Thankam Events! We have received your catering proposal request. Our event managers are reviewing your menu requirements and preparing your itemized catering quote.';
        portalUrl = 'https://thankamevents.in/customer/track';
        buttonText = 'Track Your Inquiry Online';
        if (!providedPdfBuffer || providedPdfBuffer.length === 0) {
          pdfBuffer = await this.renderQuotationPdfBuffer(quotation, company);
          pdfFilename = `Inquiry-${quotation.quotationNumber}.pdf`;
        }
      } else if (eventType === 'AGREEMENT_INITIATED') {
        subject = `Catering Service Agreement #${quotation.quotationNumber} — Action Required`;
        title = 'Catering Service Agreement Ready';
        message =
          'Thank you for choosing Thankam Events! Your catering service agreement is now ready for your digital review and formal acceptance.';
        portalUrl = 'https://thankamevents.in/customer/agreement';
        buttonText = 'Review & Accept Agreement';
        const verifiedEmailPdf = await retrieveProtectedAgreementEmailPdf(
          this.prisma,
          quotation.id,
          intendedAgreementId,
        );
        pdfBuffer = verifiedEmailPdf.buffer;
        pdfFilename = verifiedEmailPdf.filename;
      } else if (eventType === 'AGREEMENT_ACCEPTED') {
        subject = `Confirmed: Catering Agreement Locked #${quotation.quotationNumber} — Thankam Events`;
        title = 'Booking Confirmed & Agreement Locked';
        message =
          'We have received your acceptance of the catering agreement. Your event booking is officially locked in our catering calendar.';
        portalUrl = 'https://thankamevents.in/customer/agreement';
        buttonText = 'View Locked Agreement';
        const verifiedEmailPdf = await retrieveProtectedAgreementEmailPdf(
          this.prisma,
          quotation.id,
          intendedAgreementId,
        );
        pdfBuffer = verifiedEmailPdf.buffer;
        pdfFilename = `Signed-${verifiedEmailPdf.filename}`;
      } else {
        subject = `Catering Proposal Ready #${quotation.quotationNumber} — Thankam Events`;
        title = 'Your Catering Proposal is Ready';
        message =
          'Our event managers have prepared your detailed catering quotation. Please find the attached official proposal PDF and review the pricing breakdown online.';
        portalUrl = 'https://thankamevents.in/customer/track';
        buttonText = 'Review Proposal Online';
        if (!providedPdfBuffer || providedPdfBuffer.length === 0) {
          pdfBuffer = await this.renderQuotationPdfBuffer(quotation, company);
          pdfFilename = `Quotation-${quotation.quotationNumber}.pdf`;
        }
      }

      const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Thankam Events</title>
</head>
<body style="margin: 0; padding: 24px 12px; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #f1f5f9;">
    <tr>
      <td align="center">
        <!-- Master Card Container -->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.08);">
          
          <!-- Brand Gold Bar -->
          <tr>
            <td style="background: linear-gradient(90deg, #F3CA52, #E0A926, #B8860B); height: 6px; font-size: 0; line-height: 0;">&nbsp;</td>
          </tr>

          <!-- Header Section with Official Logo -->
          <tr>
            <td align="center" style="background-color: #0A1128; padding: 36px 24px 30px; text-align: center;">
              <!-- Logo Container -->
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto 16px;">
                <tr>
                  <td align="center" style="background-color: #ffffff; padding: 6px; border-radius: 18px; border: 2px solid #F3CA52; box-shadow: 0 4px 14px rgba(0,0,0,0.3);">
                    <img src="https://thankamevents.in/assets/img/Thankam_Logo.png" alt="Thankam Events Logo" width="76" height="76" style="display: block; border-radius: 12px; object-fit: contain;" />
                  </td>
                </tr>
              </table>
              <h1 style="margin: 0; color: #ffffff; font-size: 24px; font-weight: 800; letter-spacing: 1.5px; text-transform: uppercase;">THANKAM EVENTS</h1>
              <p style="margin: 6px 0 0; color: #F3CA52; font-size: 11px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase;">PREMIER WEDDING, RECEPTION &amp; EVENT CATERING</p>
              <p style="margin: 4px 0 0; color: #94A3B8; font-size: 11px;">Central Kitchen, Kollam • Serving All 14 Districts of Kerala</p>
            </td>
          </tr>

          <!-- Main Body Content -->
          <tr>
            <td style="padding: 32px 28px 20px;">
              <!-- Status Pill Badge -->
              <div style="display: inline-block; background-color: #FEF3C7; border: 1px solid #FDE68A; color: #92400E; padding: 6px 14px; border-radius: 9999px; font-size: 11px; font-weight: 800; letter-spacing: 0.5px; text-transform: uppercase; margin-bottom: 20px;">
                ✦ ${this.escapeHtml(title)}
              </div>

              <div style="font-size: 16px; font-weight: 700; color: #0F172A; margin-bottom: 10px;">
                Dear ${this.escapeHtml(customerName)},
              </div>

              <div style="font-size: 14px; line-height: 1.65; color: #475569; margin-bottom: 26px;">
                ${this.escapeHtml(message)}
              </div>

              <!-- Event Details Card -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 14px; overflow: hidden; margin-bottom: 28px;">
                <tr>
                  <td style="padding: 16px 20px; background-color: #F1F5F9; border-bottom: 1px solid #E2E8F0;">
                    <span style="font-size: 11px; font-weight: 800; color: #475569; text-transform: uppercase; letter-spacing: 1px;">Event &amp; Booking Specifications</span>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 16px 20px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="padding: 7px 0; font-size: 13px; color: #64748B; font-weight: 500;">Reference Number:</td>
                        <td align="right" style="padding: 7px 0; font-size: 13px; color: #0F172A; font-weight: 700; font-family: monospace;">${this.escapeHtml(quotation.quotationNumber)}</td>
                      </tr>
                      <tr>
                        <td style="padding: 7px 0; font-size: 13px; color: #64748B; font-weight: 500; border-top: 1px dashed #E2E8F0;">Event Date:</td>
                        <td align="right" style="padding: 7px 0; font-size: 13px; color: #0F172A; font-weight: 700; border-top: 1px dashed #E2E8F0;">${this.escapeHtml(eventDateStr)}</td>
                      </tr>
                      <tr>
                        <td style="padding: 7px 0; font-size: 13px; color: #64748B; font-weight: 500; border-top: 1px dashed #E2E8F0;">Occasion / Venue:</td>
                        <td align="right" style="padding: 7px 0; font-size: 13px; color: #0F172A; font-weight: 700; border-top: 1px dashed #E2E8F0;">${this.escapeHtml(quotation.eventType || 'Catering')} • ${this.escapeHtml(quotation.venue || 'Kerala')}</td>
                      </tr>
                      <tr>
                        <td style="padding: 7px 0; font-size: 13px; color: #64748B; font-weight: 500; border-top: 1px dashed #E2E8F0;">Expected Guests:</td>
                        <td align="right" style="padding: 7px 0; font-size: 13px; color: #0F172A; font-weight: 700; border-top: 1px dashed #E2E8F0;">${this.escapeHtml(String(quotation.guestCount))} Guests</td>
                      </tr>
                      <tr>
                        <td style="padding: 9px 0 3px; font-size: 14px; color: #0F172A; font-weight: 800; border-top: 2px solid #E2E8F0;">Total Commercial Estimate:</td>
                        <td align="right" style="padding: 9px 0 3px; font-size: 17px; color: #D97706; font-weight: 900; font-family: monospace; border-top: 2px solid #E2E8F0;">${this.escapeHtml(grandTotalStr)}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- Interactive Portal Button -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 28px 0 24px;">
                <tr>
                  <td align="center">
                    <a href="${portalUrl}" target="_blank" style="display: inline-block; background: linear-gradient(135deg, #F59E0B, #EA580C); color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 800; padding: 15px 36px; border-radius: 12px; letter-spacing: 0.5px; box-shadow: 0 4px 14px rgba(234, 88, 12, 0.35);">
                      ${this.escapeHtml(buttonText)} &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <!-- Attached PDF Notice Callout -->
              <div style="background-color: #F8FAFC; border: 1px dashed #CBD5E1; border-radius: 12px; padding: 14px 18px; text-align: center; margin-top: 20px;">
                <p style="margin: 0; font-size: 12.5px; color: #64748B; line-height: 1.5;">
                  📎 <strong>Attached Official Document:</strong> <span style="font-family: monospace; font-weight: 700; color: #0F172A;">${this.escapeHtml(pdfFilename)}</span> has been attached to this email for your offline accounting and print records.
                </p>
              </div>

            </td>
          </tr>

          <!-- Footer Information -->
          <tr>
            <td style="background-color: #0F172A; padding: 24px 28px; text-align: center; border-top: 1px solid #1E293B;">
              <p style="margin: 0 0 8px; color: #F3CA52; font-size: 12px; font-weight: 700; letter-spacing: 0.5px;">THANKAM EVENTS • KOLLAM CENTRAL KITCHEN</p>
              <p style="margin: 0 0 12px; color: #94A3B8; font-size: 11px; line-height: 1.6;">
                Pure Cow Ghee • Fresh Banana Leaf Feasts • Live Counters • Authentic Travancore Dishes<br>
                Helpline: +91 97456 84766 &bull; <a href="https://thankamevents.in" target="_blank" style="color: #F3CA52; text-decoration: none;">thankamevents.in</a>
              </p>
              <p style="margin: 0; color: #64748B; font-size: 10px;">
                This is an official automated notification issued by Thankam Events Management.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
      `;

      const sendResult = await this.emailService.send({
        toEmail: customerEmail,
        toName: customerName,
        subject,
        htmlContent,
        variables: {
          customer_name: customerName,
          title,
          TITLE: title,
          subject,
          Subject: subject,
          message,
          quote_no: quotation.quotationNumber,
          event_date: eventDateStr,
          venue: `${quotation.eventType || 'Catering'} • ${quotation.venue || 'Kerala'}`,
          guest_count: `${quotation.guestCount} Guests`,
          total_amount: grandTotalStr,
          portal_url: portalUrl,
          button_text: buttonText,
          pdf_filename: pdfFilename,
        },
        attachments: [
          {
            filename: pdfFilename,
            content: pdfBuffer,
            contentType: 'application/pdf',
          },
        ],
      });

      if (!sendResult.success) {
        this.logger?.error?.(
          `[Email Dispatch Failed] quotation=${quotation.id} method=${sendResult.method}`,
        );
      } else {
        this.logger?.log?.(
          `[Email Dispatch Success] quotation=${quotation.id} method=${sendResult.method}`,
        );
      }
      return sendResult;
    } catch (err) {
      if (rethrowProtectedErrors && (err instanceof ConflictException || err instanceof BadRequestException || err instanceof NotFoundException)) {
        throw err;
      }
      this.logger?.error?.(
        `Email notification dispatch error for quotation=${quotationId} error=${
          err instanceof Error ? err.name : 'UnknownError'
        }`,
      );
      return {
        success: false,
        method: 'ERROR',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async manuallySendQuotationEmail(
    id: string,
    overrideEmail?: string,
    customPdfBase64?: string,
    customPdfFilename?: string,
  ) {
    const quotation = await this.findOne(id);

    let validatedAlternateEmail: string | undefined;
    if (overrideEmail !== undefined) {
      const cleaned = typeof overrideEmail === 'string' ? overrideEmail.trim().toLowerCase() : '';
      if (cleaned.length > 0) {
        if (
          /[\r\n]/.test(cleaned) ||
          !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(cleaned)
        ) {
          throw new BadRequestException('Valid email address is required');
        }
        validatedAlternateEmail = cleaned;
      }
    }

    const isAcceptedOrIssuedAgreement =
      hasAcceptedAgreementMarkers(quotation) ||
      quotation.agreementStatus === AgreementStatus.ACCEPTED ||
      quotation.agreementStatus === AgreementStatus.INITIATED ||
      quotation.activeAgreementId != null;

    if (isAcceptedOrIssuedAgreement) {
      if (customPdfBase64 && customPdfBase64.trim()) {
        throw new BadRequestException(
          'Client-generated PDFs cannot be submitted for issued or accepted agreements',
        );
      }
      const targetAgreementId =
        quotation.acceptedAgreementId ?? quotation.activeAgreementId ?? undefined;
      const agreementEventType =
        hasAcceptedAgreementMarkers(quotation) ||
        quotation.agreementStatus === AgreementStatus.ACCEPTED
          ? 'AGREEMENT_ACCEPTED'
          : 'AGREEMENT_INITIATED';

      return this.notifyCustomerByEmail(
        quotation.id,
        agreementEventType,
        undefined,
        undefined,
        targetAgreementId,
        validatedAlternateEmail,
        true,
      );
    }

    this.assertDocumentCompatible(quotation);

    if (validatedAlternateEmail) {
      await this.prisma.quotation.update({
        where: {
          id: quotation.id,
          updatedAt: quotation.updatedAt,
          agreementStatus: { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] },
          activeAgreementId: null,
          isDeleted: false,
          AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
        },
        data: { customerEmail: validatedAlternateEmail },
      }).catch((error: unknown) => this.rethrowWriteConflict(error));
    }

    const customPdfBuffer =
      customPdfBase64 && customPdfBase64.trim()
        ? Buffer.from(customPdfBase64.trim(), 'base64')
        : undefined;

    return this.notifyCustomerByEmail(
      quotation.id,
      'QUOTATION_UPDATED',
      customPdfBuffer,
      customPdfFilename,
      undefined,
      validatedAlternateEmail,
      true,
    );
  }

  // ─── Payment Policy Authoritative Evaluation ────────────────────────────────

  async evaluateQuotationPaymentPolicy(input: { terms?: string | null; paymentPolicyMode?: string | null; quotationTotal?: number | string | null }) {
    const company = await this.getCompanyBranding();
    const quoteEval = evaluatePaymentTerms(input.terms ?? null, { quotationTotal: input.quotationTotal });
    const companyEval = evaluatePaymentTerms(company.defaultTerms ?? null, { quotationTotal: input.quotationTotal });
    try {
      const resolved = resolveApplicableAgreementTerms(
        { terms: input.terms ?? null, paymentPolicyMode: input.paymentPolicyMode ?? null, grandTotal: input.quotationTotal ?? null },
        company,
        { failClosedOnMissing: true, quotationTotal: input.quotationTotal },
      );
      return {
        valid: true,
        source: resolved.source,
        applicableContent: resolved.content,
        quotationTermsEvaluation: quoteEval,
        companyDefaultEvaluation: companyEval,
        blockingReason: null,
      };
    } catch (err: any) {
      return {
        valid: false,
        source: 'EXPLICIT_NONE' as const,
        applicableContent: '',
        quotationTermsEvaluation: quoteEval,
        companyDefaultEvaluation: companyEval,
        blockingReason: err?.message ?? 'Missing or incomplete applicable payment terms.',
      };
    }
  }

  // ─── Quotation Reference Images ─────────────────────────────────────────────

  async uploadQuotationReferenceImages(
    quotationId: string,
    adminUserId: string,
    args: {
      targetType: ReferenceTargetType;
      targetId: string;
      caption?: string | null;
      isCustomerVisible?: boolean;
      files: Express.Multer.File[];
    },
  ) {
    if (!Array.isArray(args.files) || args.files.length === 0) {
      throw new BadRequestException('At least one image file is required');
    }
    const items = args.files.map((file) => ({
      validated: sanitizeAndValidateReferenceImage(file.buffer, file.mimetype, file.originalname),
      caption: args.caption ?? null,
      isCustomerVisible: args.isCustomerVisible === true,
    }));
    return attachValidatedImagesToQuotation(this.prisma, {
      quotationId,
      adminUserId,
      targetType: args.targetType,
      targetId: args.targetId,
      items,
    });
  }

  attachQuotationReferenceFromMedia(
    quotationId: string,
    adminUserId: string,
    body: { mediaId: string; targetType: ReferenceTargetType; targetId: string; caption?: string | null; isCustomerVisible?: boolean },
  ) {
    return attachExistingMediaToQuotation(this.prisma, {
      quotationId,
      adminUserId,
      mediaId: body.mediaId,
      targetType: body.targetType,
      targetId: body.targetId,
      caption: body.caption,
      isCustomerVisible: body.isCustomerVisible,
    });
  }

  attachQuotationReferenceFromEventService(
    quotationId: string,
    body: { eventServiceId: string; targetType: ReferenceTargetType; targetId: string; caption?: string | null; isCustomerVisible?: boolean },
  ) {
    return attachEventServiceImageToQuotation(this.prisma, {
      quotationId,
      eventServiceId: body.eventServiceId,
      targetType: body.targetType,
      targetId: body.targetId,
      caption: body.caption,
      isCustomerVisible: body.isCustomerVisible,
    });
  }

  updateReferenceImage(
    quotationId: string,
    imageId: string,
    dto: { caption?: string | null; isCustomerVisible?: boolean; sortOrder?: number },
  ) {
    return updateQuotationReferenceImage(this.prisma, quotationId, imageId, dto);
  }

  reorderReferenceImages(
    quotationId: string,
    dto: { targetType: ReferenceTargetType; targetId: string; orderedImageIds: string[] },
  ) {
    return reorderQuotationReferenceImages(this.prisma, quotationId, dto);
  }

  replaceReferenceImage(
    quotationId: string,
    adminUserId: string,
    imageId: string,
    file: Express.Multer.File,
    options?: { caption?: string | null; isCustomerVisible?: boolean },
  ) {
    if (!file) throw new BadRequestException('Replacement image file is required');
    const validated = sanitizeAndValidateReferenceImage(file.buffer, file.mimetype, file.originalname);
    return replaceQuotationReferenceImage(this.prisma, quotationId, adminUserId, imageId, validated, options);
  }

  deleteReferenceImage(quotationId: string, imageId: string) {
    return removeQuotationReferenceImage(this.prisma, quotationId, imageId);
  }

  getAdminReferenceImageContent(quotationId: string, imageId: string) {
    return readQuotationReferenceImageContent(this.prisma, {
      quotationId,
      imageId,
      requireCustomerVisible: false,
    });
  }

  async getPortalReferenceImageContent(phone: string, quotationId: string, imageId: string) {
    if (process.env.QUOTATION_PRESENTATION_FOUNDATION !== 'true') {
      throw new NotFoundException('Reference image not found');
    }
    const normalizedPhone = this.normalizePhone(phone);
    const owned = await this.prisma.quotation.findFirst({
      where: {
        id: quotationId,
        OR: this.buildPortalPhoneWhere(normalizedPhone),
        source: 'CUSTOMER_PORTAL',
        isDeleted: false,
      },
      select: { id: true },
    });
    if (!owned) {
      throw new NotFoundException('Reference image not found');
    }
    return readQuotationReferenceImageContent(this.prisma, {
      quotationId,
      imageId,
      requireCustomerVisible: true,
    });
  }

  // ─── Reusable Event Quotation Templates ─────────────────────────────────────

  listEventTemplates(query: { search?: string; includeArchived?: boolean }) {
    return listEventQuotationTemplates(this.prisma, query);
  }

  getEventTemplate(templateId: string) {
    return getEventQuotationTemplateById(this.prisma, templateId);
  }

  createEventTemplate(input: EventTemplateWriteInput, adminUserId: string) {
    return createEventQuotationTemplate(this.prisma, input, adminUserId);
  }

  saveQuotationAsTemplate(
    quotationId: string,
    args: { name: string; description?: string | null; includeInternalImages?: boolean },
    adminUserId: string,
  ) {
    return saveQuotationAsEventTemplate(this.prisma, quotationId, args, adminUserId);
  }

  updateEventTemplate(
    templateId: string,
    input: Partial<EventTemplateWriteInput> & { isArchived?: boolean },
  ) {
    return updateEventQuotationTemplate(this.prisma, templateId, input);
  }

  duplicateEventTemplate(templateId: string, adminUserId: string, name?: string) {
    return duplicateEventQuotationTemplate(this.prisma, templateId, adminUserId, name);
  }

  deleteEventTemplate(templateId: string) {
    return deleteOrArchiveEventTemplate(this.prisma, templateId);
  }

  applyEventTemplate(templateId: string, input: ApplyEventTemplateInput, adminUserId: string) {
    return applyEventQuotationTemplate(
      this.prisma,
      templateId,
      input,
      adminUserId,
      () => this.generateQuotationNumber(),
    );
  }

  uploadEventTemplateImage(
    templateId: string,
    adminUserId: string,
    args: {
      targetType: ReferenceTargetType;
      targetId: string;
      file: Express.Multer.File;
      caption?: string | null;
      isCustomerVisible?: boolean;
    },
  ) {
    if (!args.file) throw new BadRequestException('Template image file is required');
    const validated = sanitizeAndValidateReferenceImage(
      args.file.buffer,
      args.file.mimetype,
      args.file.originalname,
    );
    return attachUploadedImageToTemplate(this.prisma, templateId, adminUserId, {
      targetType: args.targetType,
      targetId: args.targetId,
      validated,
      caption: args.caption,
      isCustomerVisible: args.isCustomerVisible,
    });
  }

  removeEventTemplateImage(templateId: string, imageId: string) {
    return removeTemplateReferenceImage(this.prisma, templateId, imageId);
  }

  getEventTemplateImageContent(templateId: string, imageId: string) {
    return readTemplateReferenceImageContent(this.prisma, templateId, imageId);
  }
}
