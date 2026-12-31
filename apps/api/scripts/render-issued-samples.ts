import 'reflect-metadata';
import { config } from 'dotenv';
import { PrismaClient, Role } from '@prisma/client';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { QuotationsService } from '../src/modules/quotations/quotations.service';
import { QuotationPdfService } from '../src/modules/quotations/quotation-pdf.service';
import { combinedQuotationFixture, sampleCompany } from '../src/modules/quotations/quotation-renderer.fixture';

config({ path: '.env', quiet: true });
const rollback = new Error('rollback fictional samples');
async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  if (url.hostname !== 'localhost' || url.pathname !== '/thankam_events') throw new Error('Expected local development database');
  const output = path.resolve(process.argv[2]);
  const db = new PrismaClient();
  let documents: Record<string, Buffer | string> = {};
  try {
    try { await db.$transaction(async tx => {
      const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
      const service: any = Object.create(QuotationsService.prototype);
      service.prisma = new Proxy(tx as any, { get(target, key) { return key === '$transaction' ? async (fn: any) => fn(tx) : target[key]; } }); service.pdfService = new QuotationPdfService(); service.getCompanyBranding = async () => sampleCompany;
      service.notifyCustomerByEmail = async () => undefined; service.workflowGateway = new Proxy({}, { get: () => () => undefined });
      service.generateQuotationNumber = async () => `SAMPLE-${Date.now()}`;
      const fixture = combinedQuotationFixture();
      const dto = { ...fixture, eventDate: fixture.eventDate.toISOString(), items: fixture.items.map(({ name, pricingKind, pricingGroupId, groupPricingMode, quantity, unit, unitPrice }: any) => ({ name, pricingKind, pricingGroupId, groupPricingMode, quantity, unit, unitPrice })) };
      const created = await service.create(dto, admin.id);
      await tx.quotation.update({ where: { id: created.id }, data: { source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' } });
      const quoteHtml = await service.getPrintableHtml(created.id);
      const quotePdf = await service.generatePdfStream(created.id, 'QUOTATION');
      const issued = await service.initiateAgreement(created.id);
      const revision = await tx.agreementRevision.findUniqueOrThrow({ where: { id: issued.agreementId } });
      const retrieved = await service.generatePortalPdfStream(fixture.customerPhone, created.id, 'AGREEMENT');
      if (createHash('sha256').update(retrieved.buffer).digest('hex') !== revision.pdfSha256) throw new Error('Issued PDF checksum mismatch');
      const large = combinedQuotationFixture();
      large.items = [large.items[1], ...Array.from({ length: 100 }, (_, n) => ({ name: `Fictional menu dish ${String(n).padStart(3, '0')}`, pricingKind: 'GROUP_DISH', pricingGroupId: 'sadya', quantity: 0, unitPrice: 0, amount: 0, sortOrder: n + 2 }))];
      documents = { 'combined-quotation.html': quoteHtml.html, 'combined-quotation.pdf': quotePdf.buffer, 'issued-agreement.html': revision.html, 'issued-agreement.pdf': retrieved.buffer, 'large-menu-quotation.pdf': await service.pdfService.generateQuotationPdf(large, sampleCompany), 'large-menu-agreement.pdf': await service.pdfService.generateAgreementPdf(large, sampleCompany) };
      throw rollback;
    }, { timeout: 30000 }); } catch (error) { if (error !== rollback) throw error; }
    fs.mkdirSync(output, { recursive: true });
    for (const [name, content] of Object.entries(documents)) { const target = path.join(output, name); fs.writeFileSync(target, content); console.log(target); }
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
