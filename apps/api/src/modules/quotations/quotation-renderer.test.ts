import 'reflect-metadata';
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { QuotationsService } from './quotations.service';
import { QuotationPdfService } from './quotation-pdf.service';
import { combinedQuotationFixture, sampleCompany } from './quotation-renderer.fixture';

function pdfText(pdf: Buffer) {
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
    } catch { /* PDF streams can contain images or other non-text data. */ }
  }
  return result;
}

async function outputs(quotation: ReturnType<typeof combinedQuotationFixture>) {
  const service = Object.create(QuotationsService.prototype) as QuotationsService;
  const pdf = new QuotationPdfService();
  return [service.renderPrintableHtml(quotation as any, sampleCompany as any).html,
    service.renderAgreementHtml(quotation as any, sampleCompany as any).html,
    pdfText(await pdf.generateQuotationPdf(quotation, sampleCompany)),
    pdfText(await pdf.generateAgreementPdf(quotation, sampleCompany))];
}

test('actual combined HTML and PDF renderers preserve saved order, dishes and totals', async () => {
  for (const [renderer, output] of (await outputs(combinedQuotationFixture())).entries()) {
    const names = ['Lime Juice', 'Traditional Sadya', 'Live Appam Counter', 'Evening Snacks', 'Additional Dinner'];
    let previous = -1;
    for (const name of names) { const at = output.indexOf(name, previous + 1); assert.ok(at > previous, `${name} missing or out of order`); previous = at; }
    for (const name of ['Matta Rice', 'Sambar', 'Avial', 'Thoran', 'Payasam', 'Pazhampori', 'Chicken Cutlet', 'Tea', 'Chicken Biriyani', 'Salad', 'Pickle']) assert.ok(output.includes(name), `missing ${name}`);
    for (const amount of ['56,000.00', '1,000.00', '500.00', '55,500.00', '2,775.00', '58,275.00']) assert.ok(output.includes(amount), `renderer ${renderer}: missing ${amount}`);
    assert.ok(output.includes('Fixed group amount'));
  }
});

test('actual renderers retain individual kinds and complimentary rows', async () => {
  const base = combinedQuotationFixture();
  for (const kind of ['ITEM', 'SERVICE', 'PER_PERSON', 'FIXED']) {
    const quotation = combinedQuotationFixture();
    const group = quotation.items.find(i => i.pricingKind === 'GROUP' && i.groupPricingMode === kind);
    quotation.items = kind === 'ITEM' || kind === 'SERVICE' ? base.items.filter(i => i.pricingKind === kind) : base.items.filter(i => i.pricingGroupId && i.pricingGroupId === group?.pricingGroupId);
    if (kind === 'ITEM') quotation.items = [{ ...base.items[0], name: 'Complimentary Water', unitPrice: 0, amount: 0 }];
    for (const output of await outputs(quotation)) assert.ok(output.includes(kind === 'ITEM' ? 'Complimentary Water' : kind === 'SERVICE' ? 'Live Appam Counter' : group.name));
  }
});

test('large groups produce multi-page PDF with first and last dishes', async () => {
  const quotation = combinedQuotationFixture();
  const children = Array.from({ length: 100 }, (_, n) => ({ name: `Special Long Menu Dish Number ${String(n).padStart(3, '0')} With Local Ingredients`, pricingKind: 'GROUP_DISH', pricingGroupId: 'sadya', quantity: 0, unitPrice: 0, amount: 0, sortOrder: n + 2 }));
  quotation.items = [quotation.items[1], ...children];
  const pdf = new QuotationPdfService();
  for (const bytes of [await pdf.generateQuotationPdf(quotation, sampleCompany), await pdf.generateAgreementPdf(quotation, sampleCompany)]) {
    assert.ok((bytes.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length > 1);
    const output = pdfText(bytes);
    assert.ok(output.includes('Special Long Menu Dish Number 000'));
    assert.ok(output.includes('Special Long Menu Dish Number 099'));
  }
});

test('mixed typed and untyped rows and multiple fixed groups remain visible', async () => {
  const quotation = combinedQuotationFixture();
  quotation.items[7].item = { description: 'Freshly prepared live appam' };
  quotation.items.push({ name: 'Historical custom charge', quantity: 2, unit: 'hour', unitPrice: 25, amount: 50, sortOrder: 99 });
  quotation.items.push({ name: 'Second fixed group', pricingKind: 'GROUP', pricingGroupId: 'fixed-two', groupPricingMode: 'FIXED', quantity: 1, unit: 'group', unitPrice: 50, amount: 50, sortOrder: 100 });
  quotation.items.push({ name: 'Second fixed dish', pricingKind: 'GROUP_DISH', pricingGroupId: 'fixed-two', quantity: 0, unitPrice: 0, amount: 0, sortOrder: 101 });
  for (const output of await outputs(quotation)) for (const name of ['Historical custom charge', 'Second fixed group', 'Second fixed dish', 'Freshly prepared live appam']) assert.ok(output.includes(name), `missing ${name}`);
});

test('untyped historical lines remain visible in actual renderers', async () => {
  const quotation = combinedQuotationFixture();
  quotation.items = [
    { name: 'Historical Rice', quantity: 25, unit: 'plate', unitPrice: 10, amount: 250, sortOrder: 0 },
    { name: 'Historical Soup', quantity: 25, unit: 'cup', unitPrice: 5, amount: 125, sortOrder: 1 },
  ];
  for (const output of await outputs(quotation)) for (const name of ['Historical Rice', 'Historical Soup']) assert.ok(output.includes(name), `missing ${name}`);
});

test('Milestone 2 6B: legacy printable quotation HTML escapes all user fields and rejects unsafe URL schemes', () => {
  const service = Object.create(QuotationsService.prototype) as QuotationsService;
  const xssQuote: any = {
    ...combinedQuotationFixture(),
    quotationNumber: '<script>alert(1)</script>',
    customerName: '<img src=x onerror=alert(2)>Alice',
    customerPhone: '9876543210<svg onload=alert(3)>',
    eventType: 'Wedding"><script>alert(4)</script>',
    venue: '<iframe src="javascript:alert(5)">Hall',
    notes: '<script>alert(6)</script>Special menu',
    terms: '<b>Term</b><script>alert(7)</script>',
    templateStyle: 'MODERN_MINIMAL" onload="alert(8)',
    items: [
      { id: 'x1', name: '<script>alert(9)</script>Biriyani', quantity: 10, unit: '<b onmouseenter=x>plate', unitPrice: 100, amount: 1000, sortOrder: 0 },
    ],
    subTotal: 1000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 5,
    gstAmount: 50,
    grandTotal: 1050,
  };
  const unsafeCompany: any = {
    ...sampleCompany,
    website: 'https://thankamevents.in',
    logoUrl: 'javascript:alert(10)',
    faviconUrl: 'data:text/html,<script>alert(11)</script>',
  };
  const { html } = service.renderPrintableHtml(xssQuote, unsafeCompany);
  assert.equal(html.includes('<script>alert('), false);
  assert.equal(html.includes('<img src='), false);
  assert.equal(html.includes('<svg onload='), false);
  assert.equal(html.includes('<iframe src='), false);
  assert.equal(html.includes('rel="icon"'), false);
  assert.equal(html.includes('<body class="CLEAN_SIMPLE">'), true);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(2)&gt;Alice'));
  assert.ok(html.includes('default-src \'none\''));
});

test('Milestone 2 6A: payment wording across legacy and company terms has no contradicting hardcoded 50%/50% vs advancePaid=0', async () => {
  const service = Object.create(QuotationsService.prototype) as QuotationsService;
  const pdf = new QuotationPdfService();
  const q: any = {
    ...combinedQuotationFixture(),
    terms: '',
  };
  const coWithDefaultTerms: any = {
    ...sampleCompany,
    defaultTerms: '50% advance on confirmation, 40% on event date morning, 10% upon event completion.',
  };
  const agrHtml = service.renderAgreementHtml(q, coWithDefaultTerms).html;
  const agrPdfText = pdfText(await pdf.generateAgreementPdf(q, coWithDefaultTerms));
  const qPdfText = pdfText(await pdf.generateQuotationPdf(q, coWithDefaultTerms));

  for (const out of [agrHtml, agrPdfText, qPdfText]) {
    assert.ok(out.includes('50% advance on confirmation, 40% on event date morning, 10% upon event completion.'));
    assert.equal(out.includes('50% ADVANCE (CONFIRMATION)'), false);
    assert.equal(out.includes('50% FINAL BALANCE (PRE-DEPLOYMENT)'), false);
    assert.equal(out.includes('Advance Paid'), false);
    assert.equal(out.includes('Advance paid:'), false);
  }
});
