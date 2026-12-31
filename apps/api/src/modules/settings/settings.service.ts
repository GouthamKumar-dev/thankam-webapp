import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isLocalOrPrivateHost, isStrictDeploymentMode } from '../../common/utils/cors-config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EmailNotificationService } from '../notifications/email.service';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailNotificationService,
  ) {}

  private assertDeploymentSafeCompanySetting(value: Record<string, unknown>) {
    if (!isStrictDeploymentMode(process.env)) return;
    for (const field of ['logoUrl', 'faviconUrl', 'app', 'website'] as const) {
      const raw = value[field];
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('/')) continue;
      try {
        const parsed = new URL(trimmed);
        if (isLocalOrPrivateHost(parsed.hostname)) {
          throw new BadRequestException(
            `Company setting "${field}" cannot point to localhost or private IP "${trimmed}" in staging/production.`,
          );
        }
      } catch (err) {
        if (err instanceof BadRequestException) throw err;
        throw new BadRequestException(`Company setting "${field}" must be an application-relative path or valid HTTPS URL.`);
      }
    }
  }

  findAll() {
    return this.prisma.setting.findMany({ orderBy: { key: 'asc' } });
  }

  async findOne(key: string) {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    if (!row) {
      throw new NotFoundException('Setting not found');
    }

    return row;
  }

  async upsert(key: string, value: Record<string, unknown>) {
    if (key === 'company') {
      this.assertDeploymentSafeCompanySetting(value);
      const canBumpReviewVersions =
        typeof (this.prisma as any)?.setting?.findUnique === 'function' &&
        typeof (this.prisma as any)?.quotation?.updateMany === 'function' &&
        typeof (this.prisma as any)?.$transaction === 'function';
      if (canBumpReviewVersions) {
        const jsonValue = value as Prisma.InputJsonValue;
        return this.prisma.$transaction(
          async (tx) => {
            const settingReader =
              typeof (tx as any)?.setting?.findUnique === 'function'
                ? (tx as any).setting
                : this.prisma.setting;
            const previous = await settingReader.findUnique({ where: { key: 'company' } });
            const prevDefault =
              previous?.value && typeof previous.value === 'object' && typeof (previous.value as any).defaultTerms === 'string'
                ? (previous.value as any).defaultTerms.trim()
                : '';
            const nextDefault =
              typeof value.defaultTerms === 'string' ? value.defaultTerms.trim() : '';

            const saved = await tx.setting.upsert({
              where: { key },
              update: { value: jsonValue },
              create: { key, value: jsonValue },
            });

            if (prevDefault !== nextDefault) {
              await tx.quotation.updateMany({
                where: {
                  isDeleted: false,
                  acceptedAgreementId: null,
                  agreementStatus: { notIn: ['INITIATED', 'ACCEPTED'] },
                  OR: [
                    { paymentPolicyMode: 'COMPANY_DEFAULT' },
                    { paymentPolicyMode: null },
                  ],
                },
                data: { reviewVersion: { increment: 1 } },
              });
            }
            return saved;
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            maxWait: 5000,
            timeout: 10000,
          },
        );
      }
    }
    const jsonValue = value as Prisma.InputJsonValue;
    return this.prisma.setting.upsert({
      where: { key },
      update: { value: jsonValue },
      create: { key, value: jsonValue },
    });
  }

  async create(key: string, value: Record<string, unknown>) {
    try {
      return await this.prisma.setting.create({ data: { key, value: value as Prisma.InputJsonValue } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A configuration with this key already exists');
      }
      throw error;
    }
  }

  async testEmail(targetEmail: string) {
    if (!targetEmail || !targetEmail.includes('@')) {
      throw new BadRequestException('A valid email address is required for testing');
    }

    const testTime = new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'full',
      timeStyle: 'medium',
    });

    return this.emailService.send({
      toEmail: targetEmail.trim(),
      toName: 'Thankam Events Admin',
      subject: '✅ Thankam Events Email Test — Delivery Confirmed',
      htmlContent: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 580px; margin: 0 auto; padding: 28px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px;">
          <h2 style="color: #0F172A; margin: 0 0 10px;">Email System Verified</h2>
          <p style="color: #475569; font-size: 14px; line-height: 1.6;">
            This test email confirms that transactional notifications from Thankam Events Management are functioning and reaching inboxes properly.
          </p>
          <div style="background: #F8FAFC; border: 1px dashed #CBD5E1; border-radius: 10px; padding: 14px 18px; margin: 20px 0;">
            <p style="margin: 0; font-size: 13px; color: #334155;"><strong>Dispatched At:</strong> ${testTime}</p>
            <p style="margin: 4px 0 0; font-size: 13px; color: #334155;"><strong>Destination:</strong> ${targetEmail.trim()}</p>
          </div>
          <p style="color: #94A3B8; font-size: 11px; margin: 0;">Thankam Events Management • Kollam, Kerala</p>
        </div>
      `,
    });
  }
}
