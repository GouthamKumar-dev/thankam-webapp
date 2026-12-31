import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import {
  AgreementStatus,
  CustomerRequestStatus,
  Prisma,
  QuotationSource,
} from '@prisma/client';
import {
  AgreementInfrastructureErrorException,
  rethrowControlledInfrastructureError,
} from './agreement-revision-retrieval';
import type { DocumentCompatibilityValidator } from './agreement-protected-initiation';

export interface AcceptedProtectionDbClient {
  quotation: {
    findFirst: (args: any) => Promise<any>;
    update: (args: any) => Promise<any>;
  };
  $queryRaw?: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  $transaction?: <T>(
    fn: (tx: any) => Promise<T>,
    options?: {
      isolationLevel?: Prisma.TransactionIsolationLevel;
      maxWait?: number;
      timeout?: number;
    },
  ) => Promise<T>;
}

export const ACCEPTED_EVIDENCE_NULL_AND_PREDICATES = [
  { acceptedAgreementId: null },
  { acceptedCommercialVersion: null },
  { acceptedByPhone: null },
  { acceptedDocumentSha256: null },
  { agreementAcceptedAt: null },
] as const;

export function hasAcceptedAgreementMarkers(row: {
  agreementStatus?: AgreementStatus | string | null;
  acceptedAgreementId?: string | null;
  acceptedCommercialVersion?: number | null;
  acceptedByPhone?: string | null;
  acceptedDocumentSha256?: string | null;
  agreementAcceptedAt?: Date | string | null;
} | null | undefined): boolean {
  if (!row) return false;
  return (
    row.agreementStatus === AgreementStatus.ACCEPTED ||
    row.acceptedAgreementId != null ||
    row.acceptedCommercialVersion != null ||
    row.acceptedByPhone != null ||
    row.acceptedDocumentSha256 != null ||
    row.agreementAcceptedAt != null
  );
}

const PROTECTION_QUOTATION_SELECT = {
  id: true,
  quotationNumber: true,
  customerPhone: true,
  source: true,
  status: true,
  requestStatus: true,
  commercialVersion: true,
  reviewVersion: true,
  agreementStatus: true,
  activeAgreementId: true,
  acceptedAgreementId: true,
  acceptedCommercialVersion: true,
  acceptedByPhone: true,
  acceptedDocumentSha256: true,
  agreementAcceptedAt: true,
  presentationSchemaVersion: true,
  updatedAt: true,
  isDeleted: true,
  items: {
    select: {
      pricingKind: true,
      pricingGroupId: true,
      groupPricingMode: true,
    },
  },
} as const;

function mapProtectedWriteError(
  err: unknown,
  acceptedConflictMessage: string,
): never {
  if (err instanceof HttpException) {
    throw err;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    const rawPgCode = String((err.meta as any)?.code ?? '');
    if (
      err.code === 'P2025' ||
      err.code === 'P2034' ||
      (err.code === 'P2010' && rawPgCode === '40001')
    ) {
      throw new ConflictException({
        statusCode: 409,
        code: 'ACCEPTED_AGREEMENT_PROTECTED',
        message: acceptedConflictMessage,
      });
    }
  }
  if (err instanceof Error && /could not serialize access/i.test(err.message)) {
    throw new ConflictException({
      statusCode: 409,
      code: 'ACCEPTED_AGREEMENT_PROTECTED',
      message: acceptedConflictMessage,
    });
  }
  return rethrowControlledInfrastructureError(err);
}

/**
 * Soft-deletes a non-accepted quotation inside a Serializable transaction with
 * row-level `FOR UPDATE` locking and atomic non-accepted WHERE predicates.
 * Blocks any quotation that is ACCEPTED or carries accepted evidence with HTTP 409.
 */
export async function persistProtectedQuotationDeletion(args: {
  prisma: AcceptedProtectionDbClient;
  quotationId: string;
}): Promise<{
  id: string;
  quotationNumber: string;
  customerPhone: string;
}> {
  const { prisma, quotationId } = args;
  if (!quotationId || typeof quotationId !== 'string' || !quotationId.trim()) {
    throw new NotFoundException('Quotation not found');
  }
  if (!prisma || typeof prisma.$transaction !== 'function') {
    throw new AgreementInfrastructureErrorException();
  }

  try {
    return await prisma.$transaction(
      async (tx) => {
        if (typeof tx.$queryRaw !== 'function') {
          throw new AgreementInfrastructureErrorException();
        }
        await tx.$queryRaw`SELECT "id" FROM "Quotation" WHERE "id" = ${quotationId} AND "isDeleted" = false FOR UPDATE`;

        const existing = await tx.quotation.findFirst({
          where: { id: quotationId, isDeleted: false },
          select: PROTECTION_QUOTATION_SELECT,
        });
        if (!existing || existing.isDeleted === true) {
          throw new NotFoundException('Quotation not found');
        }

        if (hasAcceptedAgreementMarkers(existing)) {
          throw new ConflictException({
            statusCode: 409,
            code: 'ACCEPTED_AGREEMENT_PROTECTED',
            message: 'Accepted agreements cannot be deleted.',
          });
        }

        const updated = await tx.quotation.update({
          where: {
            id: existing.id,
            updatedAt: existing.updatedAt,
            commercialVersion: existing.commercialVersion,
            reviewVersion: existing.reviewVersion,
            requestStatus: existing.requestStatus ?? null,
            activeAgreementId: existing.activeAgreementId ?? null,
            agreementStatus: { not: AgreementStatus.ACCEPTED },
            isDeleted: false,
            AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
          },
          data: {
            isDeleted: true,
          },
          select: {
            id: true,
            quotationNumber: true,
            customerPhone: true,
          },
        });

        return updated;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 10000,
      },
    );
  } catch (err) {
    return mapProtectedWriteError(
      err,
      'This quotation cannot be deleted because its agreement state changed or was accepted.',
    );
  }
}

/**
 * Updates `requestStatus` on a non-accepted CUSTOMER_PORTAL quotation inside a
 * Serializable transaction with `FOR UPDATE` locking and atomic non-accepted
 * WHERE predicates, blocking ordinary request-status/review-version changes on
 * accepted quotations with HTTP 409.
 */
export async function persistProtectedRequestStatusUpdate(args: {
  prisma: AcceptedProtectionDbClient;
  quotationId: string;
  mappedRequestStatus: CustomerRequestStatus;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<any> {
  const { prisma, quotationId, mappedRequestStatus, assertDocumentCompatible } = args;
  if (!quotationId || typeof quotationId !== 'string' || !quotationId.trim()) {
    throw new NotFoundException('Quotation not found');
  }
  if (!prisma || typeof prisma.$transaction !== 'function') {
    throw new AgreementInfrastructureErrorException();
  }

  try {
    return await prisma.$transaction(
      async (tx) => {
        if (typeof tx.$queryRaw !== 'function') {
          throw new AgreementInfrastructureErrorException();
        }
        await tx.$queryRaw`SELECT "id" FROM "Quotation" WHERE "id" = ${quotationId} AND "isDeleted" = false FOR UPDATE`;

        const existing = await tx.quotation.findFirst({
          where: { id: quotationId, isDeleted: false },
          select: PROTECTION_QUOTATION_SELECT,
        });
        if (!existing || existing.isDeleted === true) {
          throw new NotFoundException('Quotation not found');
        }

        if (existing.source !== QuotationSource.CUSTOMER_PORTAL) {
          throw new BadRequestException(
            'Only customer portal requests can be updated in request queue',
          );
        }

        if (hasAcceptedAgreementMarkers(existing)) {
          throw new ConflictException({
            statusCode: 409,
            code: 'ACCEPTED_AGREEMENT_PROTECTED',
            message: 'Request status cannot be changed after an agreement is accepted.',
          });
        }

        if (mappedRequestStatus === CustomerRequestStatus.QUOTED) {
          assertDocumentCompatible(existing);
        }

        const updated = await tx.quotation.update({
          where: {
            id: existing.id,
            updatedAt: existing.updatedAt,
            source: QuotationSource.CUSTOMER_PORTAL,
            commercialVersion: existing.commercialVersion,
            reviewVersion: existing.reviewVersion,
            requestStatus: existing.requestStatus ?? null,
            activeAgreementId: existing.activeAgreementId ?? null,
            agreementStatus: { not: AgreementStatus.ACCEPTED },
            isDeleted: false,
            AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
          },
          data: {
            requestStatus: mappedRequestStatus,
            reviewVersion:
              mappedRequestStatus !== existing.requestStatus
                ? { increment: 1 }
                : undefined,
            requestStatusUpdatedAt: new Date(),
          },
        });

        return updated;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 10000,
      },
    );
  } catch (err) {
    return mapProtectedWriteError(
      err,
      'Customer request status cannot be changed because the quotation or agreement was concurrently accepted or modified.',
    );
  }
}
