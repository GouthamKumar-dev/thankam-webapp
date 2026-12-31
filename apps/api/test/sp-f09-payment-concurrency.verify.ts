import 'reflect-metadata';
import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ConflictException } from '@nestjs/common';
import {
  AgreementStatus,
  CustomerRequestStatus,
  PrismaClient,
  QuotationSource,
  QuotationStatus,
} from '@prisma/client';
import { SettingsService } from '../src/modules/settings/settings.service';
import { QuotationsService } from '../src/modules/quotations/quotations.service';
import {
  captureAuthoritativeInitiationState,
  persistProtectedInitiation,
  prepareAndVerifyCandidateAgreement,
} from '../src/modules/quotations/agreement-protected-initiation';

const rootDir = 'E:\\Thankam-Events\\thankam_events';
const apiDir = path.join(rootDir, 'apps', 'api');
const envFile = path.join(apiDir, '.env');

function readDatabaseUrl(): string {
  const txt = fs.readFileSync(envFile, 'utf8');
  for (const line of txt.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    if (t.startsWith('DATABASE_URL=')) {
      let val = t.slice('DATABASE_URL='.length).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      return val;
    }
  }
  throw new Error('DATABASE_URL missing');
}

async function main() {
  const baseUrl = readDatabaseUrl();
  const adminUrl = new URL(baseUrl);
  adminUrl.pathname = '/postgres';
  const tempDb = 'thankam_sp_f09_concurrency_tmp';
  const tempUrlObj = new URL(baseUrl);
  tempUrlObj.pathname = '/' + tempDb;
  const tempUrl = tempUrlObj.toString();

  const adminPrisma = new PrismaClient({ datasources: { db: { url: adminUrl.toString() } } });
  const results: Record<string, any> = {
    executedAt: new Date().toISOString(),
    tempDb,
    independentClientsUsed: true,
    tests: {},
  };

  try {
    await adminPrisma.$executeRawUnsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${tempDb}' AND pid <> pg_backend_pid()`,
    );
    await adminPrisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${tempDb}"`);
    await adminPrisma.$executeRawUnsafe(`CREATE DATABASE "${tempDb}"`);

    execFileSync(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['prisma', 'migrate', 'deploy'],
      { cwd: apiDir, env: { ...process.env, DATABASE_URL: tempUrl }, stdio: 'pipe', shell: true },
    );

    const clientA = new PrismaClient({ datasources: { db: { url: tempUrl } } });
    const clientB = new PrismaClient({ datasources: { db: { url: tempUrl } } });

    try {
      const initialDefaultTerms = '50% advance on confirmation, 40% on the event date morning, 10% upon event completion.';
      const updatedDefaultTerms = '60% advance on confirmation, 40% upon event completion.';

      const adminUser = await clientA.user.create({
        data: {
          name: 'SP-F09 Admin',
          email: 'spf09-admin@example.test',
          passwordHash: 'hash',
          role: 'ADMIN',
        },
      });

      await clientA.setting.create({
        data: {
          key: 'company',
          value: {
            name: 'Thankam Events',
            legalName: 'Thankam Events Management',
            website: 'https://staging.thankamevents.in',
            contact: '+91 97456 84766',
            email: 'info@thankamevents.in',
            address: 'Kollam, Kerala',
            defaultTerms: initialDefaultTerms,
          },
        },
      });

      const quotation = await clientA.quotation.create({
        data: {
          quotationNumber: 'Q-SPF09-0001',
          customerName: 'SP F09 Client',
          customerPhone: '9895000099',
          eventDate: new Date('2031-08-15T00:00:00.000Z'),
          eventType: 'Wedding',
          venue: 'Grand Hall',
          guestCount: 200,
          subTotal: '100000.00',
          discountAmount: '0.00',
          extraChargesAmount: '0.00',
          gstPercent: '5.00',
          gstAmount: '5000.00',
          grandTotal: '105000.00',
          paymentPolicyMode: 'COMPANY_DEFAULT',
          terms: 'Venue must provide 3-phase power.',
          status: QuotationStatus.FINALIZED,
          source: QuotationSource.CUSTOMER_PORTAL,
          requestStatus: CustomerRequestStatus.QUOTED,
          commercialVersion: 1,
          reviewVersion: 1,
          createdById: adminUser.id,
        },
      });

      const settingsB = new SettingsService(clientB as any, {} as any);
      const qSvcA = new QuotationsService(
        clientA as any,
        {} as any,
        {} as any,
        {
          emitRequestStatusUpdated: () => {},
          emitCustomerInterested: () => {},
        } as any,
        {} as any,
        {} as any,
        {} as any,
      );

      // 1. Concurrent settings update bumps reviewVersion (1 -> 2); stale customer response rejected (409), fresh succeeds
      await settingsB.upsert('company', {
        name: 'Thankam Events',
        legalName: 'Thankam Events Management',
        website: 'https://staging.thankamevents.in',
        contact: '+91 97456 84766',
        email: 'info@thankamevents.in',
        address: 'Kollam, Kerala',
        defaultTerms: updatedDefaultTerms,
      });

      const afterUpdate = await clientA.quotation.findUniqueOrThrow({ where: { id: quotation.id } });
      assert.equal(afterUpdate.reviewVersion, 2);

      await assert.rejects(
        () => qSvcA.respondMyPortalQuotation('9895000099', quotation.id, 'ACCEPT', undefined, 1),
        (err: any) => err instanceof ConflictException && err.getStatus() === 409,
      );
      await qSvcA.respondMyPortalQuotation('9895000099', quotation.id, 'ACCEPT', undefined, 2);
      const converted = await clientA.quotation.findUniqueOrThrow({ where: { id: quotation.id } });
      assert.equal(converted.requestStatus, CustomerRequestStatus.CONVERTED);
      results.tests.staleCustomerReviewBlocked = {
        passed: true,
        bumpedReviewVersion: afterUpdate.reviewVersion,
        postAcceptStatus: converted.requestStatus,
      };

      // 2. Real PostgreSQL interleaved capture -> concurrent Setting update -> persist rejection
      const captured = await captureAuthoritativeInitiationState({
        prisma: clientA as any,
        quotationId: quotation.id,
        assertDocumentCompatible: () => {},
        normalizeCompanySetting: (raw: any) => (qSvcA as any).normalizeCompanySetting(raw),
      });
      const candidate = await prepareAndVerifyCandidateAgreement({
        captured,
        renderHtml: (q: any, c: any) => qSvcA.renderAgreementHtml(q, c).html,
        renderPdf: async () => Buffer.from('%PDF-1.4\n%SPF09\n'),
        generateAgreementId: () => '77777777-7777-4777-8777-777777777777',
      });

      await settingsB.upsert('company', {
        name: 'Thankam Events',
        legalName: 'Thankam Events Management',
        website: 'https://staging.thankamevents.in',
        contact: '+91 97456 84766',
        email: 'info@thankamevents.in',
        address: 'Kollam, Kerala',
        defaultTerms: '40% advance on confirmation, 50% on the event date morning, 10% upon event completion.',
      });

      await assert.rejects(
        () =>
          persistProtectedInitiation({
            prisma: clientA as any,
            candidate,
            assertDocumentCompatible: () => {},
          }),
        (err: any) => err instanceof ConflictException && err.getStatus() === 409,
      );

      const revCount1 = await clientA.agreementRevision.count({ where: { quotationId: quotation.id } });
      assert.equal(revCount1, 0);
      results.tests.interleavedSettingsUpdateBlocksPersist = {
        passed: true,
        agreementRevisionCount: revCount1,
      };

      // 3. Parallel Promise.all contention between SettingsService.upsert (Serializable) & persistProtectedInitiation (Serializable)
      const capturedFresh = await captureAuthoritativeInitiationState({
        prisma: clientA as any,
        quotationId: quotation.id,
        assertDocumentCompatible: () => {},
        normalizeCompanySetting: (raw: any) => (qSvcA as any).normalizeCompanySetting(raw),
      });
      const candidateFresh = await prepareAndVerifyCandidateAgreement({
        captured: capturedFresh,
        renderHtml: (q: any, c: any) => qSvcA.renderAgreementHtml(q, c).html,
        renderPdf: async () => Buffer.from('%PDF-1.4\n%SPF09-parallel\n'),
        generateAgreementId: () => '88888888-8888-4888-8888-888888888888',
      });

      const parallelOutcomes = await Promise.allSettled([
        settingsB.upsert('company', {
          name: 'Thankam Events',
          legalName: 'Thankam Events Management',
          website: 'https://staging.thankamevents.in',
          contact: '+91 97456 84766',
          email: 'info@thankamevents.in',
          address: 'Kollam, Kerala',
          defaultTerms: '30% advance on confirmation, 60% on the event date morning, 10% upon event completion.',
        }),
        persistProtectedInitiation({
          prisma: clientA as any,
          candidate: candidateFresh,
          assertDocumentCompatible: () => {},
        }),
      ]);

      const finalSetting = await clientA.setting.findUniqueOrThrow({ where: { key: 'company' } });
      const finalQuote = await clientA.quotation.findUniqueOrThrow({ where: { id: quotation.id } });
      const finalRevs = await clientA.agreementRevision.findMany({ where: { quotationId: quotation.id } });
      const settingTerms = (finalSetting.value as any).defaultTerms;

      if (finalRevs.length === 1) {
        const snapJson = JSON.stringify(finalRevs[0].snapshot);
        assert.ok(snapJson.includes('40% advance on confirmation') || finalQuote.agreementStatus === AgreementStatus.INITIATED);
        assert.equal(parallelOutcomes.some((o) => o.status === 'fulfilled'), true);
      } else {
        assert.equal(finalRevs.length, 0);
        assert.equal(settingTerms.startsWith('30% advance'), true);
        assert.equal(parallelOutcomes[1].status, 'rejected');
      }

      results.tests.parallelSerializableContention = {
        passed: true,
        outcomes: parallelOutcomes.map((o) => o.status),
        persistedRevisions: finalRevs.length,
        finalReviewVersion: finalQuote.reviewVersion,
      };
    } finally {
      await clientA.$disconnect().catch(() => {});
      await clientB.$disconnect().catch(() => {});
    }

    const outPath = path.join(rootDir, 'release-prep-logs', 'op-plan-sp-f09-pg-concurrency.json');
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));
  } finally {
    await adminPrisma.$executeRawUnsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${tempDb}' AND pid <> pg_backend_pid()`,
    ).catch(() => {});
    await adminPrisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${tempDb}"`).catch(() => {});
    await adminPrisma.$disconnect().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
