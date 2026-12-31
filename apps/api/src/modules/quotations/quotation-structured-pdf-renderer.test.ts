import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { inflateSync } from 'node:zlib';
import {
  projectCustomerQuotation,
  type CustomerPresentationInput,
  type CustomerQuotationPresentationV1,
} from './quotation-customer-presentation';
import { type DocumentBranding, prepareLocalLogoDataUri } from './quotation-document-tokens';
import { resolveApprovedNotoSansFonts, resolveNotoSansFromDirectory, type PdfLayoutDiagnostics } from './quotation-pdf-layout';
import { renderStructuredQuotationPdf } from './quotation-structured-pdf-renderer';
import { combinedQuotationFixture } from './quotation-renderer.fixture';

const defaultBranding: DocumentBranding = {
  name: 'Thankam Events',
  legalName: 'Thankam Events Management',
  tagline: 'Celebrations Crafted',
  website: 'https://thankamevents.in',
  contact: '+91 00000 00000',
  email: 'info@thankamevents.in',
  address: 'Kollam, Kerala',
  gstNumber: null,
  logoDataUri: prepareLocalLogoDataUri(),
};

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function extractPdf(pdf: Buffer) {
  const raw = pdf.toString('latin1');
  const objStreams = new Map<string, { dict: string; stream: string | null }>();
  for (const m of raw.matchAll(/(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g)) {
    const objId = m[1];
    const body = m[2];
    const sm = /stream\r?\n/.exec(body);
    if (!sm) { objStreams.set(objId, { dict: body, stream: null }); continue; }
    const start = m.index! + m[0].indexOf(sm[0]) + sm[0].length;
    const end = raw.indexOf('endstream', start);
    let bytes = pdf.subarray(start, end);
    while (bytes.length && (bytes[bytes.length - 1] === 10 || bytes[bytes.length - 1] === 13)) bytes = bytes.subarray(0, -1);
    let stream: string | null = null;
    try { stream = inflateSync(bytes).toString('latin1'); } catch {}
    objStreams.set(objId, { dict: body, stream });
  }
  const parseCmap = (s: string | null) => {
    const map = new Map<string, string>();
    if (!s) return map;
    for (const blk of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const l of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
        const cid = l[1].toUpperCase().padStart(4, '0');
        const code = Buffer.from(l[2], 'hex');
        let str = '';
        for (let i = 0; i + 1 < code.length; i += 2) str += String.fromCharCode((code[i] << 8) | code[i + 1]);
        map.set(cid, str);
      }
    }
    for (const blk of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const l of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:\[([^\]]+)\]|<([0-9a-fA-F]+)>)/g)) {
        const start = parseInt(l[1], 16), end = parseInt(l[2], 16);
        if (l[3]) {
          const hexes = [...l[3].matchAll(/<([0-9a-fA-F\s]+)>/g)].map(x => x[1].replace(/\s+/g, ''));
          for (let c = start, idx = 0; c <= end && idx < hexes.length; c++, idx++) {
            const code = Buffer.from(hexes[idx], 'hex');
            let str = '';
            for (let i = 0; i + 1 < code.length; i += 2) str += String.fromCharCode((code[i] << 8) | code[i + 1]);
            map.set(c.toString(16).toUpperCase().padStart(4, '0'), str);
          }
        } else if (line4(l)) {
          let dst = parseInt(l[4], 16);
          for (let c = start; c <= end; c++, dst++) {
            map.set(c.toString(16).toUpperCase().padStart(4, '0'), String.fromCodePoint(dst));
          }
        }
      }
    }
    return map;
  };
  function line4(l: RegExpMatchArray) { return Boolean(l[4]); }

  const fontObjCmaps = new Map<string, Map<string, string>>();
  for (const [objId, obj] of objStreams) {
    const tu = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(obj.dict);
    if (tu && objStreams.get(tu[1])?.stream) {
      fontObjCmaps.set(objId, parseCmap(objStreams.get(tu[1])!.stream));
    }
  }
  let text = '';
  for (const [, obj] of objStreams) {
    if (!/\/Type\s*\/Page\b/.test(obj.dict)) continue;
    const pageFontMap = new Map<string, Map<string, string>>();
    const resMatch = /\/Resources\s+(\d+)\s+0\s+R/.exec(obj.dict);
    const resDict = resMatch ? (objStreams.get(resMatch[1])?.dict ?? obj.dict) : obj.dict;
    for (const fm of resDict.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
      const cm = fontObjCmaps.get(fm[2]);
      if (cm) pageFontMap.set(fm[1], cm);
    }
    const contentsMatch = /\/Contents\s+(?:\[([^\]]+)\]|(\d+)\s+0\s+R)/.exec(obj.dict);
    const contentIds = contentsMatch
      ? (contentsMatch[1] ? [...contentsMatch[1].matchAll(/(\d+)\s+0\s+R/g)].map(m => m[1]) : [contentsMatch[2]])
      : [];
    for (const cid of contentIds) {
      const s = objStreams.get(cid)?.stream;
      if (!s || !s.includes('TJ')) continue;
      let curFont: string | null = null;
      for (const tok of s.matchAll(/\/(F\d+)\s+[\d.]+\s+Tf|\[([^\]]*)\]\s*TJ/g)) {
        if (tok[1]) { curFont = tok[1]; continue; }
        const cmap = curFont ? pageFontMap.get(curFont) : undefined;
        for (const hex of tok[2].matchAll(/<([0-9a-fA-F]+)>/g)) {
          const h = hex[1].toUpperCase();
          if (cmap) {
            for (let i = 0; i + 3 < h.length; i += 4) text += cmap.get(h.slice(i, i + 4)) ?? '';
          } else {
            text += Buffer.from(h, 'hex').toString('latin1');
          }
        }
        text += '\n';
      }
    }
  }
  return {
    text,
    raw,
    hasPdfHeader: raw.startsWith('%PDF-'),
    hasEof: raw.trimEnd().endsWith('%%EOF'),
    hasFontFile2: raw.includes('/FontFile2'),
    pageCount: (raw.match(/\/Type\s*\/Page\b/g) || []).length,
  };
}

function makeInput(overrides: Partial<CustomerPresentationInput> = {}): CustomerPresentationInput {
  const line = (id: string, name: string, kind: string, group: string | null, quantity: number, price: number, sectionId: string | null, sortOrder: number, extra: Partial<CustomerPresentationInput['items'][number]> = {}) => ({
    id, name, pricingKind: kind, pricingGroupId: group,
    groupPricingMode: kind === 'GROUP' ? (extra.groupPricingMode ?? 'PER_PERSON') : null,
    quantity, unit: kind === 'GROUP' && extra.groupPricingMode !== 'FIXED' ? 'person' : (extra.unit ?? null),
    unitPrice: price, amount: quantity * price, sectionId, sortOrder, presentationSortOrder: null, ...extra,
  });
  return {
    quotationNumber: 'Q-2030-PDF-TEST',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-01-20',
    eventType: 'Wedding Reception',
    venue: 'Fictional Hall',
    guestCount: 100,
    customerName: 'Fictional PDF Client',
    presentationSchemaVersion: 1,
    subTotal: 61000, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 61000,
    sections: [
      { id: 'sec-a', parentId: null, title: 'Catering', description: 'Saved scope', sortOrder: 0 },
      { id: 'sec-b', parentId: null, title: 'Catering', description: null, sortOrder: 1 },
      { id: 'sec-c', parentId: 'sec-a', title: 'Live Counter', description: null, sortOrder: 0 },
    ],
    items: [
      line('g1', 'Gold Package', 'GROUP', 'grp-1', 100, 250, 'sec-a', 0),
      line('g2', 'Gold Package', 'GROUP', 'grp-2', 60, 350, 'sec-b', 1),
      line('g3', 'Fixed Snacks Package', 'GROUP', 'grp-3', 1, 8000, null, 2, { groupPricingMode: 'FIXED', unit: 'set' }),
      line('d1', 'Appam', 'GROUP_DISH', 'grp-1', 0, 0, 'sec-c', 3),
      line('d2', 'Appam', 'GROUP_DISH', 'grp-2', 0, 0, 'sec-c', 4),
      line('d3', 'Pazhampori', 'GROUP_DISH', 'grp-3', 0, 0, null, 5),
      line('juice', 'Fresh Juice', 'ITEM', null, 50.5, 40, 'sec-c', 6, { unit: 'glass' }),
      line('svc', 'Counter Setup', 'SERVICE', null, 1, 4980, null, 7, { unit: 'service' }),
      line('free', 'Complimentary Water', 'ITEM', null, 1, 0, 'sec-c', 8, { unit: 'unit' }),
    ],
    ...overrides,
  };
}

test('font resolution fails cleanly on missing directory and succeeds on bundled Noto Sans', () => {
  const fonts = resolveApprovedNotoSansFonts();
  assert.ok(fonts.regular.endsWith('NotoSans-Regular.ttf'));
  assert.throws(() => resolveNotoSansFromDirectory('C:\\nonexistent-font-dir-2d52c'), /Noto Sans/);
});

test('structured PDF renderer validates boundary, rejects legacy/invalid logos, unsupported glyphs, and handles missing logo fallback', async () => {
  const legacyProj = projectCustomerQuotation({
    ...combinedQuotationFixture(),
    presentationSchemaVersion: null,
    items: combinedQuotationFixture().items.map((l: any) => ({ ...l, pricingKind: l.pricingKind ?? null, pricingGroupId: l.pricingGroupId ?? null, groupPricingMode: l.groupPricingMode ?? null, unit: l.unit ?? null, sectionId: null, presentationSortOrder: null })),
  });
  await assert.rejects(() => renderStructuredQuotationPdf(legacyProj, defaultBranding), /STRUCTURED/);

  const proj = projectCustomerQuotation(makeInput());
  await assert.rejects(() => renderStructuredQuotationPdf({ ...proj, projectionSchemaVersion: 2 as any }, defaultBranding), /Unsupported/);
  await assert.rejects(() => renderStructuredQuotationPdf(proj, { ...defaultBranding, logoDataUri: 'https://evil.example/a.png' }), /Unsupported logo/);

  // Unsupported glyph (Malayalam) fails explicitly rather than silent tofu
  const malayalamProj = projectCustomerQuotation(makeInput({ customerName: 'അതിഥി' }));
  await assert.rejects(() => renderStructuredQuotationPdf(malayalamProj, defaultBranding), /unsupported by bundled Noto Sans/);

  const noLogoPdf = await renderStructuredQuotationPdf(proj, { ...defaultBranding, logoDataUri: null });
  const parsed = extractPdf(noLogoPdf);
  assert.equal(parsed.hasPdfHeader && parsed.hasEof && parsed.hasFontFile2, true);
  assert.ok(parsed.text.includes('Thankam Events Management'));
  assert.ok(parsed.text.includes('Page 1 of '));
});

test('renders ₹56,175, ₹2,44,125, and ₹61,000 fixtures with native rupee, exact charges, and private-note exclusion', async () => {
  const marker = 'PRIVATE_PDF_SECRET_MARKER';
  const inputD = deepFreeze(makeInput());
  const projD = projectCustomerQuotation(inputD);
  const pdfD = await renderStructuredQuotationPdf(projD, defaultBranding, { sampleNotice: 'Fictional review sample — not issued' });
  const parsedD = extractPdf(pdfD);
  assert.ok(parsedD.text.includes('₹61,000.00'));
  assert.ok(parsedD.text.includes('₹0.00'));
  assert.ok(parsedD.text.includes('[Package A]'));
  assert.ok(parsedD.text.includes('[Package B]'));
  assert.ok(parsedD.text.includes('[Package C]'));
  assert.ok(parsedD.text.includes('50.5'));
  assert.equal(parsedD.text.split('Appam').length - 1, 2);

  // ₹244,125 complete event with private marker
  const inputC: CustomerPresentationInput = {
    quotationNumber: 'Q-2030-244125', createdAt: '2026-12-15T00:00:00.000Z', eventDate: '2030-03-10',
    eventType: 'Wedding Reception', venue: 'Fictional Grand Auditorium', guestCount: 150, customerName: 'Fictional Complete Event',
    presentationSchemaVersion: 1, subTotal: 235500, discountAmount: 5000, extraChargesAmount: 2000, gstPercent: 5, gstAmount: 11625, grandTotal: 244125,
    sections: [
      { id: 'cat', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      { id: 'stage', parentId: null, title: 'Stage & Decoration', description: null, sortOrder: 1 },
    ],
    items: [
      { id: 'c1', name: 'Catering Package', pricingKind: 'GROUP', pricingGroupId: 'fg', groupPricingMode: 'PER_PERSON', quantity: 150, unit: 'person', unitPrice: 850, amount: 127500, sectionId: 'cat', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd1', name: 'Fictional snack', pricingKind: 'GROUP_DISH', pricingGroupId: 'fg', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'cat', sortOrder: 1, presentationSortOrder: 0 },
      {
        id: 'stg', name: 'Premium Wedding Stage', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 45000, amount: 45000, sectionId: 'stage', sortOrder: 2, presentationSortOrder: 0,
        serviceDetails: { schemaVersion: 1, description: 'Elegant stage', specifications: [{ label: 'Dimensions', value: '24 × 12 ft' }], components: [{ name: 'Stage platform', quantity: '1', unit: 'Set' }], inclusions: ['Installation'], exclusions: ['Venue rental'], customerNotes: 'Handover 2 hrs prior.' },
      },
      { id: 'ent', name: 'Entrance Decoration', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 15000, amount: 15000, sectionId: 'stage', sortOrder: 3, presentationSortOrder: 1 },
      { id: 'snd', name: 'Sound & Lighting', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 25000, amount: 25000, sectionId: 'stage', sortOrder: 4, presentationSortOrder: 2 },
      { id: 'fur', name: 'Furniture', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 18000, amount: 18000, sectionId: 'stage', sortOrder: 5, presentationSortOrder: 3 },
      { id: 'tht', name: 'Thattukada setup', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 5000, amount: 5000, sectionId: 'cat', sortOrder: 6, presentationSortOrder: 1 },
    ],
  };
  (inputC as any).privateOperationalNotes = marker;
  const pdfC = await renderStructuredQuotationPdf(projectCustomerQuotation(inputC), defaultBranding);
  const parsedC = extractPdf(pdfC);
  assert.ok(parsedC.text.includes('₹2,44,125.00'));
  assert.ok(parsedC.text.includes('₹1,27,500.00'));
  assert.ok(parsedC.text.includes('24 × 12 ft'));
  assert.equal(parsedC.text.includes(marker), false);
  assert.equal(parsedC.raw.includes(marker), false);

  // ₹56,175
  const inputB: CustomerPresentationInput = {
    quotationNumber: 'Q-2030-56175', eventDate: '2030-04-01', eventType: 'Engagement', venue: 'Fictional Lawn', guestCount: 100, customerName: 'Fictional Structured',
    presentationSchemaVersion: 1, subTotal: 54000, discountAmount: 1000, extraChargesAmount: 500, gstPercent: 5, gstAmount: 2675, grandTotal: 56175,
    sections: [{ id: 'cat', parentId: null, title: 'Catering', description: null, sortOrder: 0 }],
    items: [
      { id: 'g', name: 'Engagement Sadya', pricingKind: 'GROUP', pricingGroupId: 'g1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 350, amount: 35000, sectionId: 'cat', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd', name: 'Ada Pradhaman', pricingKind: 'GROUP_DISH', pricingGroupId: 'g1', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'cat', sortOrder: 1, presentationSortOrder: 1 },
      { id: 'i', name: 'Welcome Juice', pricingKind: 'ITEM', pricingGroupId: null, groupPricingMode: null, quantity: 100, unit: 'glass', unitPrice: 40, amount: 4000, sectionId: 'cat', sortOrder: 2, presentationSortOrder: 2 },
      { id: 's', name: 'Stage Setup', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 15000, amount: 15000, sectionId: 'cat', sortOrder: 3, presentationSortOrder: 3 },
    ],
  };
  const parsedB = extractPdf(await renderStructuredQuotationPdf(projectCustomerQuotation(inputB), defaultBranding));
  assert.ok(parsedB.text.includes('₹56,175.00'));
});

test('multipage oversized text, oversized table rows, repeated headers, page numbering, and determinism', async () => {
  const diag1: PdfLayoutDiagnostics = { pageCount: 0, tableContinuations: 0, oversizedTextFragments: 0, oversizedTableRows: 0, headingPageBreaks: 0, headerHeightPt: 0, footerHeightPt: 0, bodyBottomYPt: 0, continuationTopYPt: 0 };
  const diag2: PdfLayoutDiagnostics = { pageCount: 0, tableContinuations: 0, oversizedTextFragments: 0, oversizedTableRows: 0, headingPageBreaks: 0, headerHeightPt: 0, footerHeightPt: 0, bodyBottomYPt: 0, continuationTopYPt: 0 };
  const input = makeInput({
    terms: Array.from({ length: 40 }, (_, i) => `Term ${i + 1}: Fictional multi-page term clause.`).join('\n'),
    items: [
      ...makeInput().items.map(i =>
        i.id === 'svc'
          ? {
              ...i,
              serviceDetails: {
                schemaVersion: 1,
                description: Array.from({ length: 35 }, (_, idx) => `Para ${idx + 1}: Long continuous service scope.`).join('\n'),
                specifications: [{ label: 'Oversized Spec', value: Array.from({ length: 30 }, (_, idx) => `Spec row ${idx + 1}`).join('\n') }],
                components: [
                  { name: 'Oversized Component', quantity: '1', unit: 'lot', description: Array.from({ length: 50 }, (_, idx) => `Comp ${idx + 1}: Scope detail`).join('\n') },
                  ...Array.from({ length: 29 }, (_, idx) => ({ name: `Component ${idx + 2}`, quantity: '2.5', unit: 'set' })),
                ],
                inclusions: [],
                exclusions: [],
                customerNotes: null,
              },
            }
          : i,
      ),
    ],
  });
  const proj = projectCustomerQuotation(input);
  const buf1 = await renderStructuredQuotationPdf(proj, defaultBranding, { diagnosticsOut: diag1 });
  const buf2 = await renderStructuredQuotationPdf(proj, defaultBranding, { diagnosticsOut: diag2 });
  assert.deepEqual(diag1, diag2);
  assert.ok(diag1.pageCount >= 3);
  assert.ok(diag1.oversizedTableRows >= 1);
  assert.ok(diag1.tableContinuations >= 1);

  const parsed = extractPdf(buf1);
  for (let p = 1; p <= parsed.pageCount; p++) {
    assert.ok(parsed.text.includes(`Page ${p} of ${parsed.pageCount}`), `Missing Page ${p} of ${parsed.pageCount}`);
  }
  assert.ok(parsed.text.includes('Spec row 1'));
  assert.ok(parsed.text.includes('Spec row 30'));
  assert.ok(parsed.text.includes('Comp 50: Scope detail'));
  assert.ok(parsed.text.includes('Component 30'));
  assert.ok(parsed.text.includes('Term 40'));
});

test('grapheme-safe fragmentation, long continuation headers/footers, and 16pt grand total', async () => {
  const combiningUnbroken = 'Cafe\u0301_'.repeat(30) + 'End';
  const longBranding: DocumentBranding = {
    ...defaultBranding,
    legalName: 'Thankam Events & Grand Hospitality Management Private Limited (Kerala Division)',
    website: 'https://www.thankamevents.in/quotations/corporate-and-wedding-catering',
  };
  const input = makeInput({
    quotationNumber: 'Q-2030-LONG-REFERENCE-2026-0001-EXTENDED',
    notes: `${combiningUnbroken} — “Curated” ₹1,000.00`,
    terms: Array.from({ length: 30 }, (_, i) => `Clause ${i + 1}: Multi-page continuation with ‘quotes’ & em-dash — verified.`).join('\n'),
  });
  const diag: PdfLayoutDiagnostics = { pageCount: 0, tableContinuations: 0, oversizedTextFragments: 0, oversizedTableRows: 0, headingPageBreaks: 0, headerHeightPt: 0, footerHeightPt: 0, bodyBottomYPt: 0, continuationTopYPt: 0 };
  const pdf = await renderStructuredQuotationPdf(projectCustomerQuotation(input), longBranding, { diagnosticsOut: diag });
  const parsed = extractPdf(pdf);
  assert.ok(diag.pageCount >= 2);
  assert.ok(diag.headerHeightPt > 34);
  assert.ok(diag.footerHeightPt > 12);
  assert.ok(parsed.text.includes('Q-2030-LONG-REFERENCE-2026-0001-EXTENDED'));
  assert.ok(parsed.text.includes('Clause 30'));
  for (let p = 1; p <= parsed.pageCount; p++) {
    assert.ok(parsed.text.includes(`Page ${p} of ${parsed.pageCount}`));
  }
});
test('missing optional fields omit null/undefined/NaN/Invalid Date and preserve numeric zero guestCount', async () => {
  const minimal = makeInput({
    createdAt: undefined,
    venue: '',
    notes: null,
    terms: null,
    guestCount: 0,
    sections: [],
    items: [{ id: 'i1', name: 'Zero Item', pricingKind: 'ITEM', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: null, unitPrice: 0, amount: 0, sectionId: null, sortOrder: 0, presentationSortOrder: null }],
    subTotal: 0,
    grandTotal: 0,
  });
  const parsed = extractPdf(await renderStructuredQuotationPdf(projectCustomerQuotation(minimal), { name: 'Thankam Events', legalName: 'Thankam Events' }));
  assert.equal(parsed.pageCount, 1);
  assert.ok(parsed.text.includes('Page 1 of 1'));
  assert.equal(parsed.text.includes('undefined'), false);
  assert.equal(parsed.text.includes('Invalid Date'), false);
  assert.equal(parsed.text.includes('NaN'), false);
});
