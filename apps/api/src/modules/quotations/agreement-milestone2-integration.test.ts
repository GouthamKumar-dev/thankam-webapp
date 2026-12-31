import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { BadRequestException, ConflictException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AgreementStatus, PrismaClient, QuotationStatus, Role } from '@prisma/client';
import { config } from 'dotenv';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { QuotationsController } from './quotations.controller';
import { QuotationsPublicController } from './quotations-public.controller';
import { QuotationsService } from './quotations.service';
import { QuotationPdfService } from './quotation-pdf.service';
import { calculateHtmlSha256, calculatePdfSha256 } from './agreement-snapshot-integrity';
import { hasApplicablePaymentTerms, resolveApplicableAgreementTerms, verifyAgreementSnapshotV2 } from './agreement-snapshot-v2';
import { extractPdfStructuredSafe } from './agreement-pdf-image-and-parser';
import { projectCustomerQuotation } from './quotation-customer-presentation';
import { formatInrString } from './quotation-document-tokens';
import { combinedQuotationFixture } from './quotation-renderer.fixture';

config({ path: '.env', quiet: true });

const ROLLBACK = new Error('intentional milestone2 rollback');

function assertLocalDevDb() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'Localhost DB required');
  assert.equal(url.pathname, '/thankam_events');
}

function asTxProxy<T extends object>(tx: T): any {
  return new Proxy(tx, {
    get(target, key) {
      if (key === '$transaction') {
        return async (fn: any) => fn(tx);
      }
      return (target as any)[key];
    },
  });
}

function makeWiredService(txOrDb: any, emailCapture: any[] = []): QuotationsService {
  const svc: any = Object.create(QuotationsService.prototype);
  svc.prisma = txOrDb;
  svc.pdfService = new QuotationPdfService();
  svc.workflowGateway = new Proxy({}, { get: () => () => undefined });
  svc.logger = { log: () => undefined, warn: () => undefined, error: () => undefined };
  svc.emailService = {
    send: async (payload: any) => {
      emailCapture.push(payload);
      return { success: true, method: 'M2_TEST_CAPTURE' };
    },
  };
  let seq = 0;
  svc.generateQuotationNumber = async () => `M2-${Date.now()}-${seq++}`;
  return svc as QuotationsService;
}

function pdfRunsText(pdf: Buffer): string {
  const parsed = extractPdfStructuredSafe(pdf);
  assert.equal(parsed.readable, true);
  assert.equal(parsed.securityClean, true);
  return parsed.runs.map((r) => r.text).join('\n');
}

function inflateLegacyPdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  let result = '';
  for (const match of raw.matchAll(/stream\r?\n/g)) {
    const start = match.index! + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) continue;
    let bytes = pdf.subarray(start, end);
    while (bytes.length && (bytes[bytes.length - 1] === 10 || bytes[bytes.length - 1] === 13)) bytes = bytes.subarray(0, -1);
    try {
      const content = inflateSync(bytes).toString('latin1');
      for (const textArray of content.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
        for (const hex of textArray[1].matchAll(/<([0-9a-fA-F]+)>/g)) result += Buffer.from(hex[1], 'hex').toString('latin1');
        result += '\n';
      }
      for (const paren of content.matchAll(/\(([^)]*)\)\s*Tj/g)) {
        result += paren[1] + '\n';
      }
    } catch {}
  }
  return result;
}

function withStructuredGate<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const prior = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  if (value === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
  else process.env.QUOTATION_PRESENTATION_FOUNDATION = value;
  return fn().finally(() => {
    if (prior === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
    else process.env.QUOTATION_PRESENTATION_FOUNDATION = prior;
  });
}

test('Milestone 2 Workflow A & C: structured quotation creation, item move, private note isolation, V2 agreement, acceptance, and alternate email', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const emails: any[] = [];
  const privateMarker = 'M2_PRIVATE_KITCHEN_COST_DO_NOT_LEAK_4921';
  const customerPhone = '9895001122';

  try {
    await withStructuredGate('true', async () => {
      await assert.rejects(
        db.$transaction(async (tx) => {
          const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
          const svc = makeWiredService(asTxProxy(tx), emails);
          const publicCtrl = new QuotationsPublicController(svc, {} as any);
          const adminCtrl = new QuotationsController(svc);

          // 1. Create structured complete-event quotation with root & child headings, repeated dish across sections, specs, and private note
          const created = await svc.create(
            {
              presentationSchemaVersion: 1,
              customerName: 'Fictional M2 Event Client',
              customerPhone,
              customerEmail: 'm2-client@example.invalid',
              eventDate: '2030-05-15',
              eventType: 'Complete Wedding Reception',
              venue: 'Kollam Convention Hall',
              guestCount: 250,
              gstPercent: 5,
              discountAmount: 2500,
              extraChargesAmount: 5000,
              notes: 'Pure cow ghee for all sweets and payasam.',
              terms: '30% advance on signing, 50% 7 days prior, 20% post event.',
              presentationSections: [
                { clientId: 'sec-cat', parentId: null, title: 'Catering Experience', description: 'Live & traditional banana leaf dining', sortOrder: 0 },
                { clientId: 'sec-sadya', parentId: 'sec-cat', title: 'Traditional Sadya', description: null, sortOrder: 0 },
                { clientId: 'sec-eve', parentId: 'sec-cat', title: 'Evening Reception Counters', description: null, sortOrder: 1 },
                { clientId: 'sec-prod', parentId: null, title: 'Stage, Lighting & Infrastructure', description: null, sortOrder: 1 },
              ],
              items: [
                {
                  clientId: 'pkg-sadya',
                  name: 'Royal Sadya Package',
                  pricingKind: 'GROUP',
                  pricingGroupId: 'grp-sadya',
                  groupPricingMode: 'PER_PERSON',
                  quantity: 250,
                  unit: 'person',
                  unitPrice: 500,
                  sectionId: 'sec-sadya',
                  presentationSortOrder: 0,
                  serviceDetails: {
                    schemaVersion: 1,
                    description: 'Authentic 24-course Travancore Sadya on fresh plantain leaves.',
                    specifications: [{ label: 'Service Style', value: 'Seated Leaf Service' }],
                    components: [{ name: 'Serving Captains', description: 'Uniformed team', quantity: '12', unit: 'staff', notes: 'Arrive 2h prior' }],
                    inclusions: ['Banana Leaves', 'Drinking Water'],
                    exclusions: ['Liquor Service'],
                    customerNotes: 'Confirm leaf count 24 hours before.',
                  },
                  privateOperationalNotes: privateMarker,
                },
                { clientId: 'dish-rice', name: 'Matta Rice', pricingKind: 'GROUP_DISH', pricingGroupId: 'grp-sadya', quantity: 0, unitPrice: 0, sectionId: 'sec-sadya', presentationSortOrder: 1 },
                { clientId: 'dish-water-1', name: 'Spiced Jeera Water', pricingKind: 'GROUP_DISH', pricingGroupId: 'grp-sadya', quantity: 0, unitPrice: 0, sectionId: 'sec-sadya', presentationSortOrder: 2 },
                { clientId: 'pkg-eve', name: 'Live Appam & Stew Counter', pricingKind: 'GROUP', pricingGroupId: 'grp-eve', groupPricingMode: 'FIXED', quantity: 1, unit: 'group', unitPrice: 25000, sectionId: 'sec-eve', presentationSortOrder: 0 },
                { clientId: 'dish-appam', name: 'Vellayappam', pricingKind: 'GROUP_DISH', pricingGroupId: 'grp-eve', quantity: 0, unitPrice: 0, sectionId: 'sec-eve', presentationSortOrder: 1 },
                { clientId: 'dish-water-2', name: 'Spiced Jeera Water', pricingKind: 'GROUP_DISH', pricingGroupId: 'grp-eve', quantity: 0, unitPrice: 0, sectionId: 'sec-eve', presentationSortOrder: 2 },
                {
                  clientId: 'svc-stage',
                  name: 'Custom Floral Stage Backdrop',
                  pricingKind: 'SERVICE',
                  quantity: 1,
                  unit: 'setup',
                  unitPrice: 80000,
                  sectionId: 'sec-prod',
                  presentationSortOrder: 0,
                  serviceDetails: {
                    schemaVersion: 1,
                    description: 'Fresh orchid & jasmine 32ft reception stage.',
                    specifications: [{ label: 'Dimensions', value: '32ft x 14ft' }],
                    components: [{ name: 'Structural Truss', description: null, quantity: '1', unit: 'set', notes: null }],
                    inclusions: ['Setup & Teardown'],
                    exclusions: ['Venue Ceiling Rigging'],
                    customerNotes: null,
                  },
                  privateOperationalNotes: `${privateMarker}_STAGE`,
                },
              ],
            } as any,
            admin.id,
          );

          // Subtotal = 125000 + 25000 + 80000 = 230000; -2500 +5000 = 232500 taxable; 5% GST = 11625; Grand Total = 244125
          assert.equal(created.grandTotal.toString(), '244125');
          assert.equal(created.presentationSchemaVersion, 1);

          // Mark as CUSTOMER_PORTAL so portal routes exercise full flow
          await tx.quotation.update({ where: { id: created.id }, data: { source: 'CUSTOMER_PORTAL', requestStatus: 'QUOTED' } });

          // Admin controller sees private note; STAFF does not; Customer portal does not
          const adminDetail = await adminCtrl.findOne(created.id, { sub: admin.id, role: Role.ADMIN } as any);
          const staffDetail = await adminCtrl.findOne(created.id, { sub: 'staff-1', role: Role.STAFF } as any);
          assert.equal(JSON.stringify(adminDetail).includes(privateMarker), true);
          assert.equal(JSON.stringify(staffDetail).includes(privateMarker), false);

          const portalList = await publicCtrl.myQuotations(customerPhone);
          assert.ok(portalList.some((row: any) => row.id === created.id));
          const portalDetail = await publicCtrl.myQuotationById(customerPhone, created.id);
          assert.equal(JSON.stringify(portalDetail).includes(privateMarker), false);
          assert.ok((portalDetail as any).structuredPresentation);

          // 2. Move dish between sections without changing price
          const reloadedForMove: any = await svc.findOne(created.id);
          const secProdId = reloadedForMove.sections.find((s: any) => s.title === 'Stage, Lighting & Infrastructure')!.id;
          const dishRice = reloadedForMove.items.find((i: any) => i.name === 'Matta Rice')!;
          const moved = await svc.update(
            created.id,
            {
              presentationSchemaVersion: 1,
              items: [{ id: dishRice.id, name: dishRice.name, quantity: 0, unitPrice: 0, sectionId: secProdId, presentationSortOrder: 5 }],
            } as any,
            reloadedForMove.updatedAt,
          );
          assert.equal(moved.grandTotal.toString(), '244125');
          assert.equal(moved.items.find((i: any) => i.id === dishRice.id)!.sectionId, secProdId);

          // 3. Structured Quotation HTML & PDF (Admin & Portal)
          const qHtmlAdmin = (await svc.getPrintableHtml(created.id)).html;
          const qHtmlPortal = (await svc.getMyPortalQuotationHtml(customerPhone, created.id)).html;
          assert.equal(qHtmlAdmin.includes('Royal Sadya Package'), true);
          assert.equal(qHtmlAdmin.includes('2,44,125.00'), true);
          assert.equal(qHtmlAdmin.includes('32ft x 14ft'), true);
          assert.equal(qHtmlAdmin.includes(privateMarker), false);
          assert.equal(qHtmlPortal.includes(privateMarker), false);

          const qPdfAdmin = (await svc.generatePdfStream(created.id, 'QUOTATION')).buffer;
          const qPdfPortal = (await svc.generatePortalPdfStream(customerPhone, created.id, 'QUOTATION')).buffer;
          assert.equal(qPdfAdmin.subarray(0, 5).toString('latin1'), '%PDF-');
          assert.equal(qPdfPortal.subarray(0, 5).toString('latin1'), '%PDF-');
          const qPdfText = pdfRunsText(qPdfAdmin);
          assert.equal(qPdfText.includes('2,44,125.00'), true);
          assert.equal(qPdfText.includes('Royal Sadya Package'), true);
          assert.equal(qPdfText.includes(privateMarker), false);

          // 4. Customer response on stale reviewVersion -> 409; valid reviewVersion -> CONVERTED
          const latestPortal = await svc.getMyPortalQuotationById(customerPhone, created.id);
          await assert.rejects(
            svc.respondMyPortalQuotation(customerPhone, created.id, 'ACCEPT', undefined, latestPortal.reviewVersion - 1),
            (e: any) => e instanceof ConflictException || e?.status === 409,
          );
          await svc.respondMyPortalQuotation(customerPhone, created.id, 'ACCEPT', 'Approved structure', latestPortal.reviewVersion);

          // 5. Finalize & Genuine Draft Agreement Preview
          await svc.setStatus(created.id, QuotationStatus.FINALIZED);
          const draftAgrHtml = (await svc.getAgreementHtml(created.id)).html;
          assert.equal(draftAgrHtml.includes('DRAFT PREVIEW — NOT YET ISSUED'), true);
          assert.equal(draftAgrHtml.includes('30% advance on signing, 50% 7 days prior, 20% post event.'), true);
          assert.equal(draftAgrHtml.includes('50% ADVANCE (CONFIRMATION)'), false);
          assert.equal(draftAgrHtml.includes('Advance Paid'), false);
          assert.equal(draftAgrHtml.includes(privateMarker), false);

          // 6. Structured V2 Agreement Initiation
          const issued = await svc.initiateAgreement(created.id);
          assert.equal(issued.agreementStatus, AgreementStatus.INITIATED);
          const rev = await tx.agreementRevision.findUniqueOrThrow({ where: { id: issued.agreementId } });
          assert.equal((rev.snapshot as any).schemaVersion, 2);
          const verifiedSnap = verifyAgreementSnapshotV2(rev.snapshot, {
            agreementId: rev.id,
            quotationId: created.id,
            commercialVersion: moved.commercialVersion,
            issuedAt: rev.issuedAt,
          });
          assert.equal(verifiedSnap.contextVerified, true);
          assert.equal(calculateHtmlSha256(rev.html), rev.htmlSha256);
          assert.equal(calculatePdfSha256(Buffer.from(rev.pdf)), rev.pdfSha256);
          assert.equal(rev.html.includes(privateMarker), false);
          assert.equal(rev.html.includes('30% advance on signing, 50% 7 days prior, 20% post event.'), true);
          const revPdfParsed = extractPdfStructuredSafe(Buffer.from(rev.pdf));
          assert.equal(revPdfParsed.readable, true);
          assert.ok(revPdfParsed.imageXObjectIds.length >= 1, 'Structured V2 agreement PDF must embed verified logo');
          assert.equal(pdfRunsText(Buffer.from(rev.pdf)).includes('2,44,125.00'), true);
          assert.equal(pdfRunsText(Buffer.from(rev.pdf)).includes(privateMarker), false);

          // 7. Customer opens and accepts Agreement + Accepted-state protections
          const portalAgrHtml = await svc.getMyPortalAgreementHtml(customerPhone, created.id);
          assert.equal(portalAgrHtml.html, rev.html);
          assert.equal(portalAgrHtml.agreementId, rev.id);
          assert.equal((portalAgrHtml.presentation as any).projectionSchemaVersion, 1);

          // Stale agreementId fails 409
          await assert.rejects(
            svc.acceptMyPortalAgreement(customerPhone, created.id, randomUUID(), rev.commercialVersion),
            (e: any) => e instanceof ConflictException || e?.status === 409,
          );

          const accepted = await svc.acceptMyPortalAgreement(customerPhone, created.id, rev.id, rev.commercialVersion);
          assert.equal(accepted.agreementStatus, AgreementStatus.ACCEPTED);
          assert.equal(accepted.acceptedAgreementId, rev.id);

          // Editing, Draft transition, Delete, Re-initiate blocked after acceptance
          await assert.rejects(svc.update(created.id, { venue: 'Tampered Venue' } as any));
          await assert.rejects(svc.setStatus(created.id, QuotationStatus.DRAFT));
          await assert.rejects(svc.remove(created.id));
          await assert.rejects(svc.initiateAgreement(created.id));

          // Workflow C: Alternate email dispatches exact verified PDF without mutating accepted record or accepting customPdfBase64
          await assert.rejects(svc.manuallySendQuotationEmail(created.id, 'bad-email-no-at'), BadRequestException);
          await assert.rejects(svc.manuallySendQuotationEmail(created.id, 'alt@example.invalid', 'JVBERi0='), BadRequestException);
          emails.length = 0;
          const emailRes: any = await svc.manuallySendQuotationEmail(created.id, 'accounts-alt@example.invalid');
          assert.equal(emailRes.success, true);
          assert.equal(emails.length, 1);
          assert.equal(emails[0].toEmail, 'accounts-alt@example.invalid');
          assert.equal(calculatePdfSha256(emails[0].attachments[0].content), rev.pdfSha256);

          const qAfterAlt = await tx.quotation.findUniqueOrThrow({ where: { id: created.id } });
          assert.equal(qAfterAlt.acceptedAgreementId, rev.id);
          assert.equal(qAfterAlt.acceptedByPhone, customerPhone);
          assert.equal(qAfterAlt.customerEmail, 'm2-client@example.invalid');

          // Subsequent company setting mutation never alters stored agreement HTML or PDF
          await tx.setting.update({
            where: { key: 'company' },
            data: { value: { name: 'Mutated Name Later', website: 'https://mutated.example.invalid' } },
          });
          const portalAgrAfter = await svc.getMyPortalAgreementHtml(customerPhone, created.id);
          assert.equal(portalAgrAfter.html, rev.html);
          const portalPdfAfter = await svc.generatePortalPdfStream(customerPhone, created.id, 'AGREEMENT');
          assert.equal(calculatePdfSha256(portalPdfAfter.buffer), rev.pdfSha256);

          throw ROLLBACK;
        }, { timeout: 60000 }),
        (err) => err === ROLLBACK,
      );
    });
  } finally {
    await db.$disconnect();
  }
});

test('Milestone 2 Workflow B & D: V2 rejection -> revision -> reissuance, feature-gate blocking, historical coexistence, and empty-terms fail-closed', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const phone = '9895003344';

  try {
    await withStructuredGate('true', async () => {
      await assert.rejects(
        db.$transaction(async (tx) => {
          const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
          const svc = makeWiredService(asTxProxy(tx));

          // Workflow B: Create -> Issue Rev 1 -> Reject -> Back to Draft -> Price increase (v2) -> Re-finalize -> Issue Rev 2 -> Stale Rev 1 rejected -> Accept Rev 2
          const qB = await svc.create(
            {
              presentationSchemaVersion: 1,
              customerName: 'Fictional M2 Workflow B',
              customerPhone: phone,
              eventDate: '2030-06-20',
              eventType: 'Engagement',
              venue: 'Backwater Resort',
              guestCount: 100,
              gstPercent: 5,
              discountAmount: 0,
              extraChargesAmount: 0,
              terms: 'Terms v1: 50% booking advance, balance due on event morning.',
              presentationSections: [{ clientId: 's1', parentId: null, title: 'Menu', sortOrder: 0 }],
              items: [
                { clientId: 'i1', name: 'Feast Package', pricingKind: 'GROUP', pricingGroupId: 'g1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 400, sectionId: 's1', presentationSortOrder: 0 },
                { clientId: 'd1', name: 'Biriyani', pricingKind: 'GROUP_DISH', pricingGroupId: 'g1', quantity: 0, unitPrice: 0, sectionId: 's1', presentationSortOrder: 1 },
              ],
            } as any,
            admin.id,
          );
          await tx.quotation.update({ where: { id: qB.id }, data: { source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED', status: QuotationStatus.FINALIZED } });

          const rev1Res = await svc.initiateAgreement(qB.id);
          const rev1Id = rev1Res.agreementId;
          const rejRes = await svc.rejectMyPortalAgreement(phone, qB.id, 'Please update guest count to 150', rev1Id, 1);
          assert.equal(rejRes.agreementStatus, AgreementStatus.REJECTED);

          // Return to draft, revise rate/guests/terms -> commercialVersion = 2
          await svc.setStatus(qB.id, QuotationStatus.DRAFT);
          const beforeEdit: any = await svc.findOne(qB.id);
          const pkgLine = beforeEdit.items.find((i: any) => i.pricingKind === 'GROUP')!;
          await svc.update(
            qB.id,
            {
              presentationSchemaVersion: 1,
              guestCount: 150,
              terms: 'Terms v2: Confirmed for 150 guests.',
              items: [{ id: pkgLine.id, name: 'Feast Package', quantity: 150, unitPrice: 400 }],
            } as any,
            beforeEdit.updatedAt,
          );
          await svc.setStatus(qB.id, QuotationStatus.FINALIZED);

          const rev2Res = await svc.initiateAgreement(qB.id);
          const rev2Id = rev2Res.agreementId;
          assert.notEqual(rev2Id, rev1Id);

          const revs = await tx.agreementRevision.findMany({ where: { quotationId: qB.id }, orderBy: { issuedAt: 'asc' } });
          assert.equal(revs.length, 2);
          assert.equal(revs[0].id, rev1Id);
          assert.equal(revs[1].id, rev2Id);
          assert.equal(revs[1].commercialVersion, 2);
          assert.equal(revs[1].html.includes('Terms v2: Confirmed for 150 guests.'), true);

          // Stale acceptance targeting Rev 1 or v1 fails 409; Rev 2 + v2 succeeds
          await assert.rejects(svc.acceptMyPortalAgreement(phone, qB.id, rev1Id, 1), (e: any) => e instanceof ConflictException || e?.status === 409);
          await assert.rejects(svc.acceptMyPortalAgreement(phone, qB.id, rev2Id, 1), (e: any) => e instanceof ConflictException || e?.status === 409);
          const acc2 = await svc.acceptMyPortalAgreement(phone, qB.id, rev2Id, 2);
          assert.equal(acc2.acceptedAgreementId, rev2Id);

          // Section 6A Fail-Closed test: quotation without terms AND company without defaultTerms cannot initiate agreement
          await tx.setting.update({ where: { key: 'company' }, data: { value: { name: 'Thankam Events', website: 'https://thankamevents.in' } } });
          const qNoTerms = await svc.create(
            {
              presentationSchemaVersion: 1,
              customerName: 'No Terms Client',
              customerPhone: '9895009999',
              eventDate: '2030-07-01',
              eventType: 'Test',
              venue: 'Venue',
              guestCount: 50,
              gstPercent: 5,
              presentationSections: [{ clientId: 's', parentId: null, title: 'Scope', sortOrder: 0 }],
              items: [{ clientId: 'i', name: 'Service', pricingKind: 'SERVICE', quantity: 1, unit: 'set', unitPrice: 1000, sectionId: 's', presentationSortOrder: 0 }],
            } as any,
            admin.id,
          );
          await svc.setStatus(qNoTerms.id, QuotationStatus.FINALIZED);
          await assert.rejects(svc.initiateAgreement(qNoTerms.id), BadRequestException);
          assert.equal(await tx.agreementRevision.count({ where: { quotationId: qNoTerms.id } }), 0);

          // Workflow D: Toggle gate OFF -> new structured doc/initiation blocked, BUT already-issued V2 agreement remains verbatim retrievable!
          await withStructuredGate(undefined, async () => {
            await assert.rejects(svc.getPrintableHtml(qNoTerms.id), BadRequestException);
            await assert.rejects(svc.generatePdfStream(qNoTerms.id, 'QUOTATION'), BadRequestException);
            const preservedV2 = await svc.getMyPortalAgreementHtml(phone, qB.id);
            assert.equal(preservedV2.agreementId, rev2Id);
            assert.equal(preservedV2.html, revs[1].html);
          });

          throw ROLLBACK;
        }, { timeout: 60000 }),
        (err) => err === ROLLBACK,
      );
    });
  } finally {
    await db.$disconnect();
  }
});

test('Milestone 2 Commercial Regression Suite: all 5 approved totals (58,275; 56,175; 2,44,125; 61,000; 4,31,550) & long multipage PDF', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  try {
    await withStructuredGate('true', async () => {
      await assert.rejects(
        db.$transaction(async (tx) => {
          const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
          const svc = makeWiredService(asTxProxy(tx));

          // Helper to persist structured quote and render HTML + PDF checking exact formatted total
          const verifyFixture = async (
            label: string,
            dto: any,
            expectedFormattedTotal: string,
            expectMultipage = false,
          ) => {
            const q = await svc.create(dto, admin.id);
            const actualInr = formatInrString(q.grandTotal.toString(), '');
            assert.equal(actualInr, expectedFormattedTotal, `${label} grandTotal mismatch`);
            const { html } = await svc.getPrintableHtml(q.id);
            assert.ok(html.includes(expectedFormattedTotal), `${label} missing in structured HTML`);
            const { buffer } = await svc.generatePdfStream(q.id, 'QUOTATION');
            assert.equal(buffer.subarray(0, 5).toString('latin1'), '%PDF-');
            const parsed = extractPdfStructuredSafe(buffer);
            assert.equal(parsed.readable, true);
            if (expectMultipage) {
              assert.ok(parsed.physicalPageCount > 1, `${label} expected multi-page PDF, got ${parsed.physicalPageCount}`);
            }
            const txt = parsed.runs.map((r) => r.text).join('\n');
            assert.ok(txt.includes(expectedFormattedTotal), `${label} missing in structured PDF`);
          };

          // 1. 58,275.00 (Combined Catering)
          const fA = combinedQuotationFixture();
          await verifyFixture(
            'Fixture A',
            {
              presentationSchemaVersion: 1,
              customerName: 'Fix A', customerPhone: '9895100001', eventDate: '2030-01-01', eventType: 'Wedding', venue: 'Hall', guestCount: 100,
              discountAmount: 1000, extraChargesAmount: 500, gstPercent: 5,
              presentationSections: [{ clientId: 's', parentId: null, title: 'Catering', sortOrder: 0 }],
              items: fA.items.map((it: any, idx: number) => ({
                clientId: `fa-${idx}`, name: it.name, pricingKind: it.pricingKind, pricingGroupId: it.pricingGroupId,
                groupPricingMode: it.groupPricingMode, quantity: it.quantity, unit: it.unit, unitPrice: it.unitPrice,
                sectionId: 's', presentationSortOrder: idx,
              })),
            },
            '58,275.00',
          );

          // 2. 56,175.00 (Structured Quotation: 30000 + 2000 + 20000 + 1500 = 53500; +5% = 56175)
          await verifyFixture(
            'Fixture B',
            {
              presentationSchemaVersion: 1,
              customerName: 'Fix B', customerPhone: '9895100002', eventDate: '2030-01-02', eventType: 'Reception', venue: 'Hall', guestCount: 100,
              discountAmount: 0, extraChargesAmount: 0, gstPercent: 5,
              presentationSections: [{ clientId: 's', parentId: null, title: 'Catering & Services', sortOrder: 0 }],
              items: [
                { clientId: 'b1', name: 'Sadya Package', pricingKind: 'GROUP', pricingGroupId: 'bg1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 300, sectionId: 's', presentationSortOrder: 0 },
                { clientId: 'b2', name: 'Rice', pricingKind: 'GROUP_DISH', pricingGroupId: 'bg1', quantity: 0, unitPrice: 0, sectionId: 's', presentationSortOrder: 1 },
                { clientId: 'b3', name: 'Welcome Drink', pricingKind: 'ITEM', quantity: 100, unit: 'glass', unitPrice: 20, sectionId: 's', presentationSortOrder: 2 },
                { clientId: 'b4', name: 'Stage Setup', pricingKind: 'SERVICE', quantity: 1, unit: 'setup', unitPrice: 20000, sectionId: 's', presentationSortOrder: 3 },
                { clientId: 'b5', name: 'Service Crew', pricingKind: 'SERVICE', quantity: 3, unit: 'staff', unitPrice: 500, sectionId: 's', presentationSortOrder: 4 },
              ],
            },
            '56,175.00',
          );

          // 3. 2,44,125.00 (Complete Event Management)
          await verifyFixture(
            'Fixture C',
            {
              presentationSchemaVersion: 1,
              customerName: 'Fix C', customerPhone: '9895100003', eventDate: '2030-01-03', eventType: 'Wedding', venue: 'Resort', guestCount: 250,
              discountAmount: 2500, extraChargesAmount: 5000, gstPercent: 5,
              presentationSections: [{ clientId: 's', parentId: null, title: 'Full Event', sortOrder: 0 }],
              items: [
                { clientId: 'c1', name: 'Grand Sadya', pricingKind: 'GROUP', pricingGroupId: 'cg1', groupPricingMode: 'PER_PERSON', quantity: 250, unit: 'person', unitPrice: 500, sectionId: 's', presentationSortOrder: 0 },
                { clientId: 'c2', name: 'Avial', pricingKind: 'GROUP_DISH', pricingGroupId: 'cg1', quantity: 0, unitPrice: 0, sectionId: 's', presentationSortOrder: 1 },
                { clientId: 'c3', name: 'Live Counter', pricingKind: 'GROUP', pricingGroupId: 'cg2', groupPricingMode: 'FIXED', quantity: 1, unit: 'group', unitPrice: 25000, sectionId: 's', presentationSortOrder: 2 },
                { clientId: 'c4', name: 'Appam', pricingKind: 'GROUP_DISH', pricingGroupId: 'cg2', quantity: 0, unitPrice: 0, sectionId: 's', presentationSortOrder: 3 },
                { clientId: 'c5', name: 'Decor & Lighting', pricingKind: 'SERVICE', quantity: 1, unit: 'setup', unitPrice: 80000, sectionId: 's', presentationSortOrder: 4 },
              ],
            },
            '2,44,125.00',
          );

          // 4. 61,000.00 (Fixed + Per-Person + Service: 35000 + 20000 + 6000 = 61000, 0% GST)
          await verifyFixture(
            'Fixture D',
            {
              presentationSchemaVersion: 1,
              customerName: 'Fix D', customerPhone: '9895100004', eventDate: '2030-01-04', eventType: 'Betrothal', venue: 'Convention', guestCount: 100,
              discountAmount: 0, extraChargesAmount: 0, gstPercent: 0,
              presentationSections: [{ clientId: 's', parentId: null, title: 'Packages', sortOrder: 0 }],
              items: [
                { clientId: 'd1', name: 'Lunch Package', pricingKind: 'GROUP', pricingGroupId: 'dg1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 350, sectionId: 's', presentationSortOrder: 0 },
                { clientId: 'd2', name: 'Payasam', pricingKind: 'GROUP_DISH', pricingGroupId: 'dg1', quantity: 0, unitPrice: 0, sectionId: 's', presentationSortOrder: 1 },
                { clientId: 'd3', name: 'Fixed Hi-Tea', pricingKind: 'GROUP', pricingGroupId: 'dg2', groupPricingMode: 'FIXED', quantity: 1, unit: 'group', unitPrice: 20000, sectionId: 's', presentationSortOrder: 2 },
                { clientId: 'd4', name: 'Tea', pricingKind: 'GROUP_DISH', pricingGroupId: 'dg2', quantity: 0, unitPrice: 0, sectionId: 's', presentationSortOrder: 3 },
                { clientId: 'd5', name: 'Sound System', pricingKind: 'SERVICE', quantity: 1, unit: 'setup', unitPrice: 6000, sectionId: 's', presentationSortOrder: 4 },
              ],
            },
            '61,000.00',
          );

          // 5. 4,31,550.00 (Premium Wedding Long Menu Multipage PDF: 411000 subtotal + 5% GST = 431550)
          const longDishes = Array.from({ length: 48 }, (_, i) => ({
            clientId: `pw-d-${i}`,
            name: `Signature Kerala Wedding Course Dish ${String(i + 1).padStart(2, '0')}`,
            pricingKind: 'GROUP_DISH',
            pricingGroupId: 'pw-g1',
            quantity: 0,
            unitPrice: 0,
            sectionId: 'pw-s1',
            presentationSortOrder: i + 1,
          }));
          await verifyFixture(
            'Premium Wedding Multipage',
            {
              presentationSchemaVersion: 1,
              customerName: 'Premium Wedding Client', customerPhone: '9895100005', eventDate: '2030-02-14', eventType: 'Destination Wedding', venue: 'Kumarakom Resort', guestCount: 500,
              discountAmount: 0, extraChargesAmount: 0, gstPercent: 5,
              presentationSections: [
                { clientId: 'pw-s1', parentId: null, title: 'Grand Wedding Banquet (48 Courses)', sortOrder: 0 },
                { clientId: 'pw-s2', parentId: null, title: 'Event Production & Infrastructure', sortOrder: 1 },
              ],
              items: [
                {
                  clientId: 'pw-g1',
                  name: 'Platinum Wedding Banquet',
                  pricingKind: 'GROUP',
                  pricingGroupId: 'pw-g1',
                  groupPricingMode: 'PER_PERSON',
                  quantity: 500,
                  unit: 'person',
                  unitPrice: 600,
                  sectionId: 'pw-s1',
                  presentationSortOrder: 0,
                  serviceDetails: {
                    schemaVersion: 1,
                    description: 'Complete destination banquet service across two seating waves.',
                    specifications: [
                      { label: 'Service Style', value: 'Traditional Plantain Leaf & Silverware Counters' },
                      { label: 'Service Window', value: '11:30 AM – 3:30 PM' },
                    ],
                    components: [{ name: 'Banquet Captains', description: 'Senior supervisors', quantity: '8', unit: 'staff', notes: 'Uniformed' }],
                    inclusions: ['Welcome Garland', 'Copper Urns'],
                    exclusions: ['Bar License'],
                    customerNotes: 'Confirm VIP table seating count.',
                  },
                },
                ...longDishes,
                { clientId: 'pw-svc', name: 'Royal Mandapam & Truss Lighting', pricingKind: 'SERVICE', quantity: 1, unit: 'setup', unitPrice: 111000, sectionId: 'pw-s2', presentationSortOrder: 0 },
              ],
            },
            '4,31,550.00',
            true,
          );

          throw ROLLBACK;
        }, { timeout: 60000 }),
        (err) => err === ROLLBACK,
      );
    });
  } finally {
    await db.$disconnect();
  }
});

test('Milestone 2 Targeted 4A: Approved Payment Policy across Legacy V1 and Structured V2, Override, General Conditions, Fail-Closed, and Immutability', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const defaultTerms = '50% advance on confirmation, 40% on event date morning, 10% upon event completion.';

  // Pure unit checks for hasApplicablePaymentTerms & resolveApplicableAgreementTerms
  assert.equal(hasApplicablePaymentTerms(defaultTerms), true);
  assert.equal(hasApplicablePaymentTerms('30% advance on signing, balance due 3 days prior.'), true);
  assert.equal(hasApplicablePaymentTerms('Venue water, power, and setup access must be provided by client.'), false);
  assert.equal(hasApplicablePaymentTerms('Advance notice of 7 days required for venue inspection.'), false);

  const generalOnlyRes = resolveApplicableAgreementTerms(
    { terms: 'Venue power must be uninterrupted. Final guest count 48h prior.' },
    { defaultTerms },
  );
  assert.equal(generalOnlyRes.source, 'EXPLICIT_APPROVED_TERMS');
  assert.ok(generalOnlyRes.content.includes(defaultTerms));
  assert.ok(generalOnlyRes.content.includes('Venue power must be uninterrupted.'));
  assert.throws(
    () => resolveApplicableAgreementTerms(
      { terms: 'Venue power must be uninterrupted. Final guest count 48h prior.' },
      { defaultTerms: '' },
      { failClosedOnMissing: true },
    ),
    BadRequestException,
  );

  try {
    await withStructuredGate('true', async () => {
      await assert.rejects(
        db.$transaction(async (tx) => {
          const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
          const svc = makeWiredService(asTxProxy(tx));
          const phone = '9895221100';

          // Ensure company default is configured 50/40/10
          await tx.setting.upsert({
            where: { key: 'company' },
            update: { value: { name: 'Thankam Events', website: 'https://thankamevents.in', defaultTerms } },
            create: { key: 'company', value: { name: 'Thankam Events', website: 'https://thankamevents.in', defaultTerms } },
          });

          // 1. Default 50/40/10 applied on BOTH Legacy V1 and Structured V2 when quotation.terms is empty
          const v1Default = await svc.create({
            customerName: 'Legacy Default Client', customerPhone: phone, eventDate: '2030-08-01', eventType: 'Wedding', venue: 'Hall', guestCount: 100, gstPercent: 5,
            terms: '', items: [{ name: 'Sadya', pricingKind: 'ITEM', quantity: 100, unit: 'plate', unitPrice: 300 }],
          } as any, admin.id);
          await tx.quotation.update({ where: { id: v1Default.id }, data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' } });
          const v1Issued = await svc.initiateAgreement(v1Default.id);
          const v1Rev = await tx.agreementRevision.findUniqueOrThrow({ where: { id: v1Issued.agreementId } });
          assert.ok(v1Rev.html.includes(defaultTerms), 'Legacy V1 HTML must include company 50/40/10 default');
          assert.ok(inflateLegacyPdfText(Buffer.from(v1Rev.pdf)).includes('50% advance on confirmation'), 'Legacy V1 PDF must include 50/40/10 default');

          // 2. General contractual terms only (no payment obligations) -> structured V2 preserves general terms AND applies 50/40/10 default
          const v2General = await svc.create({
            presentationSchemaVersion: 1,
            customerName: 'General Conditions Client', customerPhone: phone, eventDate: '2030-08-02', eventType: 'Wedding', venue: 'Resort', guestCount: 150, gstPercent: 5,
            terms: 'Client must provide generator earthing and banquet hall access 4 hours early.',
            presentationSections: [{ clientId: 's', parentId: null, title: 'Catering', sortOrder: 0 }],
            items: [{ clientId: 'i', name: 'Live Appam', pricingKind: 'SERVICE', quantity: 1, unit: 'setup', unitPrice: 12000, sectionId: 's', presentationSortOrder: 0 }],
          } as any, admin.id);
          await tx.quotation.update({ where: { id: v2General.id }, data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' } });
          const v2GenIssued = await svc.initiateAgreement(v2General.id);
          const v2GenRev = await tx.agreementRevision.findUniqueOrThrow({ where: { id: v2GenIssued.agreementId } });
          assert.equal((v2GenRev.snapshot as any).payload.applicableTerms.source, 'EXPLICIT_APPROVED_TERMS');
          assert.ok(v2GenRev.html.includes(defaultTerms));
          assert.ok(v2GenRev.html.includes('Client must provide generator earthing'));
          assert.ok(pdfRunsText(Buffer.from(v2GenRev.pdf)).includes(defaultTerms));
          assert.ok(pdfRunsText(Buffer.from(v2GenRev.pdf)).includes('Client must provide generator earthing'));

          // 3. Explicit quotation-specific payment terms override default without injecting 50/40/10
          const overrideTerms = '40% advance at signing, 60% settlement 48 hours prior to event.';
          const v2Override = await svc.create({
            presentationSchemaVersion: 1,
            customerName: 'Override Terms Client', customerPhone: phone, eventDate: '2030-08-03', eventType: 'Corporate', venue: 'Auditorium', guestCount: 200, gstPercent: 5,
            terms: overrideTerms,
            presentationSections: [{ clientId: 'so', parentId: null, title: 'Package', sortOrder: 0 }],
            items: [{ clientId: 'io', name: 'Corporate Lunch', pricingKind: 'SERVICE', quantity: 1, unit: 'setup', unitPrice: 40000, sectionId: 'so', presentationSortOrder: 0 }],
          } as any, admin.id);
          await tx.quotation.update({ where: { id: v2Override.id }, data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' } });
          const v2OvrIssued = await svc.initiateAgreement(v2Override.id);
          const v2OvrRev = await tx.agreementRevision.findUniqueOrThrow({ where: { id: v2OvrIssued.agreementId } });
          assert.equal((v2OvrRev.snapshot as any).payload.applicableTerms.source, 'SAVED_QUOTATION_TERMS');
          assert.ok(v2OvrRev.html.includes(overrideTerms));
          assert.equal(v2OvrRev.html.includes(defaultTerms), false, 'Override must not conflict with default 50/40/10');
          assert.ok(pdfRunsText(Buffer.from(v2OvrRev.pdf)).includes(overrideTerms));

          // 4. Modify company defaultTerms -> prior issued V1 & V2 agreements remain immutable, while missing company default BLOCKS BOTH Legacy V1 and Structured V2 (even with general conditions!)
          await tx.setting.update({
            where: { key: 'company' },
            data: { value: { name: 'Thankam Events', website: 'https://thankamevents.in', defaultTerms: '' } },
          });

          const v1Preserved = await svc.getMyPortalAgreementHtml(phone, v1Default.id);
          const v2Preserved = await svc.getMyPortalAgreementHtml(phone, v2General.id);
          assert.equal(v1Preserved.html, v1Rev.html);
          assert.equal(v2Preserved.html, v2GenRev.html);

          // Missing payment terms BLOCK Legacy V1 (empty terms AND general-conditions-only terms)
          const v1BlockedEmpty = await svc.create({
            customerName: 'Blocked V1 Empty', customerPhone: phone, eventDate: '2030-08-04', eventType: 'Wedding', venue: 'Hall', guestCount: 50, gstPercent: 5,
            terms: '', items: [{ name: 'Rice', pricingKind: 'ITEM', quantity: 50, unit: 'plate', unitPrice: 100 }],
          } as any, admin.id);
          await tx.quotation.update({ where: { id: v1BlockedEmpty.id }, data: { status: QuotationStatus.FINALIZED } });
          await assert.rejects(svc.getAgreementHtml(v1BlockedEmpty.id), BadRequestException);
          await assert.rejects(svc.initiateAgreement(v1BlockedEmpty.id), BadRequestException);
          assert.equal(await tx.agreementRevision.count({ where: { quotationId: v1BlockedEmpty.id } }), 0);

          const v1BlockedGeneral = await svc.create({
            customerName: 'Blocked V1 General Only', customerPhone: phone, eventDate: '2030-08-05', eventType: 'Wedding', venue: 'Hall', guestCount: 50, gstPercent: 5,
            terms: 'Running water and tables provided by venue.',
            items: [{ name: 'Rice', pricingKind: 'ITEM', quantity: 50, unit: 'plate', unitPrice: 100 }],
          } as any, admin.id);
          await tx.quotation.update({ where: { id: v1BlockedGeneral.id }, data: { status: QuotationStatus.FINALIZED } });
          await assert.rejects(svc.initiateAgreement(v1BlockedGeneral.id), BadRequestException);
          assert.equal(await tx.agreementRevision.count({ where: { quotationId: v1BlockedGeneral.id } }), 0);

          // Missing payment terms BLOCK Structured V2 with general-conditions-only terms
          const v2BlockedGeneral = await svc.create({
            presentationSchemaVersion: 1,
            customerName: 'Blocked V2 General Only', customerPhone: phone, eventDate: '2030-08-06', eventType: 'Wedding', venue: 'Hall', guestCount: 50, gstPercent: 5,
            terms: 'Kitchen setup space required 3 hours prior.',
            presentationSections: [{ clientId: 'sb', parentId: null, title: 'Scope', sortOrder: 0 }],
            items: [{ clientId: 'ib', name: 'Counter', pricingKind: 'SERVICE', quantity: 1, unit: 'set', unitPrice: 5000, sectionId: 'sb', presentationSortOrder: 0 }],
          } as any, admin.id);
          await tx.quotation.update({ where: { id: v2BlockedGeneral.id }, data: { status: QuotationStatus.FINALIZED } });
          await assert.rejects(svc.getAgreementHtml(v2BlockedGeneral.id), BadRequestException);
          await assert.rejects(svc.initiateAgreement(v2BlockedGeneral.id), BadRequestException);
          assert.equal(await tx.agreementRevision.count({ where: { quotationId: v2BlockedGeneral.id } }), 0);

          throw ROLLBACK;
        }, { timeout: 60000 }),
        (err) => err === ROLLBACK,
      );
    });
  } finally {
    await db.$disconnect();
  }
});

test('Milestone 2 Targeted 4B: Protected Issued Agreement Email Compatibility across Feature Gates, Alternate Destinations, Corrupt Originals, and HTTP Auth', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const sentEmails: any[] = [];

  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
        const svc = makeWiredService(asTxProxy(tx), sentEmails);
        const phone = '9895334455';

        let issuedId = '';
        let revId = '';
        let revPdfSha = '';

        await withStructuredGate('true', async () => {
          const created = await svc.create({
            presentationSchemaVersion: 1,
            customerName: 'Protected Email V2 Client',
            customerPhone: phone,
            customerEmail: 'stored-client@example.invalid',
            eventDate: '2030-09-10',
            eventType: 'Wedding',
            venue: 'Lake Palace',
            guestCount: 100,
            gstPercent: 5,
            terms: '50% advance on confirmation, 40% on event date morning, 10% upon event completion.',
            presentationSections: [{ clientId: 'se', parentId: null, title: 'Services', sortOrder: 0 }],
            items: [{ clientId: 'ie', name: 'Banquet Service', pricingKind: 'SERVICE', quantity: 1, unit: 'setup', unitPrice: 20000, sectionId: 'se', presentationSortOrder: 0 }],
          } as any, admin.id);
          issuedId = created.id;
          await tx.quotation.update({ where: { id: issuedId }, data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' } });
          const initRes = await svc.initiateAgreement(issuedId);
          revId = initRes.agreementId;
          const revRow = await tx.agreementRevision.findUniqueOrThrow({ where: { id: revId } });
          revPdfSha = revRow.pdfSha256;
          await svc.acceptMyPortalAgreement(phone, issuedId, revId, 1);

          // Also create an ordinary draft structured quote to verify gate blocking applies ONLY to new generation, NOT issued delivery
          const draftOnly = await svc.create({
            presentationSchemaVersion: 1,
            customerName: 'Ordinary Structured Draft',
            customerPhone: '9895334466',
            customerEmail: 'draft@example.invalid',
            eventDate: '2030-09-11',
            eventType: 'Meeting',
            venue: 'Hall',
            guestCount: 20,
            gstPercent: 5,
            presentationSections: [{ clientId: 'sd', parentId: null, title: 'Scope', sortOrder: 0 }],
            items: [{ clientId: 'id1', name: 'Tea Service', pricingKind: 'SERVICE', quantity: 1, unit: 'set', unitPrice: 1500, sectionId: 'sd', presentationSortOrder: 0 }],
          } as any, admin.id);

          // 1. Authorized resend when gate is ENABLED
          sentEmails.length = 0;
          const onGateRes: any = await svc.manuallySendQuotationEmail(issuedId, 'alt-on@example.invalid');
          assert.equal(onGateRes.success, true);
          assert.equal(calculatePdfSha256(sentEmails[0].attachments[0].content), revPdfSha);

          // 2. Toggle gate OFF -> un-issued structured quotation email FAILS CLOSED, while ISSUED V2 agreement delivery SUCCEEDS cleanly!
          await withStructuredGate(undefined, async () => {
            await assert.rejects(svc.manuallySendQuotationEmail(draftOnly.id), BadRequestException);

            sentEmails.length = 0;
            const offGateRes: any = await svc.manuallySendQuotationEmail(issuedId, 'alt-off@example.invalid');
            assert.equal(offGateRes.success, true);
            assert.equal(sentEmails.length, 1);
            assert.equal(sentEmails[0].toEmail, 'alt-off@example.invalid');
            assert.equal(calculatePdfSha256(sentEmails[0].attachments[0].content), revPdfSha);

            const qCheck = await tx.quotation.findUniqueOrThrow({ where: { id: issuedId } });
            assert.equal(qCheck.customerEmail, 'stored-client@example.invalid');
            assert.equal(qCheck.acceptedAgreementId, revId);

            // Client-generated replacement PDF MUST be rejected
            await assert.rejects(svc.manuallySendQuotationEmail(issuedId, 'alt-off@example.invalid', 'JVBERi0xLjQK'), BadRequestException);

            // HTTP controller check: unauthenticated (401), STAFF (403), ADMIN (201) even with gate OFF!
            const secret = 'fictional-m2t-send-email-secret';
            const jwt = new JwtService();
            const mod = await Test.createTestingModule({
              controllers: [QuotationsController],
              providers: [JwtStrategy, { provide: ConfigService, useValue: { getOrThrow: () => secret } }, { provide: QuotationsService, useValue: svc }],
            }).compile();
            const app = mod.createNestApplication();
            app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
            await app.listen(0, '127.0.0.1');
            try {
              const port = (app.getHttpServer().address() as { port: number }).port;
              const adminTok = await jwt.signAsync({ sub: admin.id, role: Role.ADMIN }, { secret });
              const staffTok = await jwt.signAsync({ sub: 'staff-x', role: Role.STAFF }, { secret });
              assert.equal((await fetch(`http://127.0.0.1:${port}/quotations/${issuedId}/send-email`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.com' }) })).status, 401);
              assert.equal((await fetch(`http://127.0.0.1:${port}/quotations/${issuedId}/send-email`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${staffTok}` }, body: JSON.stringify({ email: 'a@b.com' }) })).status, 403);
              const okRes = await fetch(`http://127.0.0.1:${port}/quotations/${issuedId}/send-email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${adminTok}` },
                body: JSON.stringify({ email: 'http-alt@example.invalid' }),
              });
              assert.equal(okRes.status, 201);
            } finally {
              await app.close();
            }

            // 3. Corrupted stored PDF blocks delivery (409 ConflictException) and never regenerates
            const badPdf = Buffer.from(await tx.agreementRevision.findUniqueOrThrow({ where: { id: revId } }).then((r) => r.pdf));
            badPdf[0] ^= 0xff;
            await tx.agreementRevision.update({ where: { id: revId }, data: { pdf: badPdf } });
            sentEmails.length = 0;
            await assert.rejects(
              svc.manuallySendQuotationEmail(issuedId, 'corrupt@example.invalid'),
              (e: any) => e instanceof ConflictException || e?.status === 409,
            );
            assert.equal(sentEmails.length, 0);
          });
        });

        throw ROLLBACK;
      }, { timeout: 60000 }),
      (err) => err === ROLLBACK,
    );
  } finally {
    await db.$disconnect();
  }
});

test('Milestone 2 Targeted 4C: Actual Committed PostgreSQL Structured V2 Lifecycle, Independent 2-Connection Concurrency, Accepted Lock, Resend Off-Gate, and Scoped Cleanup', async () => {
  assertLocalDevDb();
  const db1 = new PrismaClient();
  const db2 = new PrismaClient();
  const createdIds: string[] = [];
  const phone = '9895667788';
  const committedEmails: any[] = [];

  try {
    await withStructuredGate('true', async () => {
      const admin = await db1.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
      const svc1 = makeWiredService(db1, committedEmails);
      const svc2 = makeWiredService(db2, committedEmails);

      // 1. Create and commit structured quotation on db1
      const created = await svc1.create({
        presentationSchemaVersion: 1,
        customerName: 'Fictional Committed M2 Client',
        customerPhone: phone,
        customerEmail: 'committed-primary@example.invalid',
        eventDate: '2030-10-12',
        eventType: 'Committed Wedding Test',
        venue: 'Quilon Venue',
        guestCount: 100,
        gstPercent: 5,
        terms: '', // Rely on real DB configured 50/40/10 defaultTerms
        presentationSections: [{ clientId: 'sc1', parentId: null, title: 'Committed Catering', sortOrder: 0 }],
        items: [
          {
            clientId: 'ic1',
            name: 'Sadya Package',
            pricingKind: 'GROUP',
            pricingGroupId: 'gc1',
            groupPricingMode: 'PER_PERSON',
            quantity: 100,
            unit: 'person',
            unitPrice: 300,
            sectionId: 'sc1',
            presentationSortOrder: 0,
            serviceDetails: { schemaVersion: 1, description: 'Banana leaf banquet', specifications: [], components: [], inclusions: ['Water'], exclusions: [], customerNotes: null },
            privateOperationalNotes: 'COMMITTED_PRIVATE_NOTE_NEVER_EXPOSE',
          },
          { clientId: 'dc1', name: 'Matta Rice', pricingKind: 'GROUP_DISH', pricingGroupId: 'gc1', quantity: 0, unitPrice: 0, sectionId: 'sc1', presentationSortOrder: 1 },
        ],
      } as any, admin.id);
      createdIds.push(created.id);

      await db1.quotation.update({
        where: { id: created.id },
        data: { source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED', status: QuotationStatus.FINALIZED },
      });

      // 2. Initiate structured V2 agreement using real Serializable production transaction
      const issued = await svc1.initiateAgreement(created.id);
      assert.equal(issued.agreementStatus, AgreementStatus.INITIATED);
      const committedRev = await db1.agreementRevision.findUniqueOrThrow({ where: { id: issued.agreementId } });
      assert.equal((committedRev.snapshot as any).schemaVersion, 2);
      assert.equal((committedRev.snapshot as any).payload.applicableTerms.source, 'EXPLICIT_APPROVED_TERMS');

      // 3. Retrieve exact issued HTML and PDF from independent second connection (db2)
      const portalHtml = await svc2.getMyPortalAgreementHtml(phone, created.id);
      assert.equal(portalHtml.html, committedRev.html);
      assert.equal(portalHtml.html.includes('COMMITTED_PRIVATE_NOTE_NEVER_EXPOSE'), false);
      const portalPdf = await svc2.generatePortalPdfStream(phone, created.id, 'AGREEMENT');
      assert.equal(calculatePdfSha256(portalPdf.buffer), committedRev.pdfSha256);

      // 4. Stale UUID / wrong version fail 409, then real competing 2-connection race (accept vs reject) commits exactly ONE
      await assert.rejects(
        svc2.acceptMyPortalAgreement(phone, created.id, randomUUID(), committedRev.commercialVersion),
        (e: any) => e instanceof ConflictException || e?.status === 409,
      );
      await assert.rejects(
        svc2.acceptMyPortalAgreement(phone, created.id, committedRev.id, committedRev.commercialVersion + 1),
        (e: any) => e instanceof ConflictException || e?.status === 409,
      );

      const race = await Promise.allSettled([
        svc1.acceptMyPortalAgreement(phone, created.id, committedRev.id, committedRev.commercialVersion),
        svc2.rejectMyPortalAgreement(phone, created.id, 'Competing reject race', committedRev.id, committedRev.commercialVersion),
      ]);
      const fulfilled = race.filter((r) => r.status === 'fulfilled');
      const rejected = race.filter((r) => r.status === 'rejected');
      assert.equal(fulfilled.length, 1, 'Exactly one competing response may succeed');
      assert.equal(rejected.length, 1, 'Competing second response must fail closed');

      const finalState = await db2.quotation.findUniqueOrThrow({ where: { id: created.id } });
      if (finalState.agreementStatus !== AgreementStatus.ACCEPTED) {
        // If reject won the race cleanly, verify rejection state then re-issue and accept to complete acceptance assertions
        assert.equal(finalState.agreementStatus, AgreementStatus.REJECTED);
        const reissued = await svc1.initiateAgreement(created.id);
        const accepted = await svc2.acceptMyPortalAgreement(phone, created.id, reissued.agreementId, committedRev.commercialVersion);
        assert.equal(accepted.agreementStatus, AgreementStatus.ACCEPTED);
      }

      // 5. Verify committed acceptance evidence, accepted-state lock, off-gate verified resend, and historical preservation
      const qAccepted = await db1.quotation.findUniqueOrThrow({ where: { id: created.id } });
      const acceptedRev = await db1.agreementRevision.findUniqueOrThrow({ where: { id: qAccepted.acceptedAgreementId! } });
      assert.equal(qAccepted.acceptedAgreementId, acceptedRev.id);
      assert.equal(qAccepted.acceptedCommercialVersion, acceptedRev.commercialVersion);
      assert.equal(qAccepted.acceptedByPhone, phone);
      assert.equal(qAccepted.acceptedDocumentSha256, acceptedRev.htmlSha256);
      assert.ok(qAccepted.agreementAcceptedAt instanceof Date);

      await assert.rejects(svc1.update(created.id, { venue: 'Blocked After Accept' } as any));
      await assert.rejects(svc1.setStatus(created.id, QuotationStatus.DRAFT));
      await assert.rejects(svc1.remove(created.id));
      await assert.rejects(svc1.initiateAgreement(created.id));

      await new Promise((r) => setTimeout(r, 50));
      await withStructuredGate(undefined, async () => {
        committedEmails.length = 0;
        const resendRes: any = await svc2.manuallySendQuotationEmail(created.id, 'committed-alt@example.invalid');
        assert.equal(resendRes.success, true);
        const altEmails = committedEmails.filter((e) => e.toEmail === 'committed-alt@example.invalid');
        assert.equal(altEmails.length, 1);
        assert.equal(calculatePdfSha256(altEmails[0].attachments[0].content), acceptedRev.pdfSha256);
      });

      // Historical revision bytes remain completely preserved
      const revCheck = await db2.agreementRevision.findUniqueOrThrow({ where: { id: acceptedRev.id } });
      assert.equal(revCheck.htmlSha256, acceptedRev.htmlSha256);
      assert.equal(revCheck.pdfSha256, acceptedRev.pdfSha256);
    });
  } finally {
    // Identity-scoped test cleanup using Prisma test client (no app deletion bypass added)
    if (createdIds.length > 0) {
      await db1.agreementRevision.deleteMany({ where: { quotationId: { in: createdIds } } });
      await db1.quotation.deleteMany({ where: { id: { in: createdIds } } });
    }
    await db1.$disconnect();
    await db2.$disconnect();
  }
});
