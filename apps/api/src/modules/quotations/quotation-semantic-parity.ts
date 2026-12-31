import { inflateSync } from 'zlib';
import type { CustomerQuotationPresentationV1, CustomerServiceDetails } from './quotation-customer-presentation';
import { cleanOptionalText, formatDocumentDate, formatInrString } from './quotation-document-tokens';

export type SemanticManifestEntry = {
  ownerName: string;
  kind: 'PACKAGE' | 'ITEM' | 'SERVICE';
  packageRef: string | null;
  sectionTitle: string | null;
  details: CustomerServiceDetails | null;
};

export type SemanticManifest = {
  reference: string;
  quoteDate: string | null;
  customerName: string;
  eventType: string;
  eventDate: string | null;
  venue: string | null;
  guestCount: string;
  orderedSectionHeadings: Array<{ title: string; level: 1 | 2; description: string | null }>;
  orderedMenuOccurrences: Array<{ name: string; packageRef: string | null; sectionTitle: string | null }>;
  orderedSectionAndEntryTokens: string[];
  serviceScopeEntries: SemanticManifestEntry[];
  packageScopeCount: number;
  commercialRows: Array<{
    name: string;
    packageRef: string | null;
    isFixed: boolean;
    quantity: string;
    unit: string | null;
    rate: string;
    amount: string;
  }>;
  totals: Array<{ label: string; value: string }>;
  notes: string | null;
  terms: string | null;
};

export type SemanticParityCounts = {
  headings: { expected: number; htmlActual: number | null; pdfActual: number | null };
  menuOccurrences: { expected: number; htmlActual: number | null; pdfActual: number | null };
  packageScopeOccurrences: { expected: number; htmlActual: number | null; pdfActual: number | null };
  serviceDetailsBlocks: { expected: number; htmlActual: number | null; pdfActual: number | null };
  commercialRows: { expected: number; htmlActual: number | null; pdfActual: number | null };
  totalsRows: { expected: number; htmlActual: number | null; pdfActual: number | null };
};

export type SemanticParityResult = {
  passed: boolean;
  htmlPassed: boolean;
  pdfPassed: boolean;
  status: 'VERIFIED' | 'FAILED' | 'PARTIAL_UNVERIFIED';
  failures: string[];
  htmlFailures: string[];
  pdfFailures: string[];
  unverifiedConditions: string[];
  counts: SemanticParityCounts;
};

export function buildExpectedSemanticManifest(projection: CustomerQuotationPresentationV1): SemanticManifest {
  const packagesById = new Map(projection.commercialPackages.map(p => [p.id, p]));
  const multiPackage = projection.commercialPackages.length > 1;
  const orderedSectionHeadings: SemanticManifest['orderedSectionHeadings'] = [];
  const orderedMenuOccurrences: SemanticManifest['orderedMenuOccurrences'] = [];
  const orderedSectionAndEntryTokens: string[] = [];
  const serviceScopeEntries: SemanticManifestEntry[] = [];
  const seenPkgIds = new Set<string>();
  let packageScopeCount = 0;

  const visitEntries = (entries: CustomerQuotationPresentationV1['unsectionedEntries'], sectionTitle: string | null) => {
    for (const entry of entries) {
      if (entry.kind === 'INCLUDED_DISH') {
        const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
        const ref = multiPackage && pkg ? pkg.displayReference : null;
        orderedMenuOccurrences.push({
          name: entry.name,
          packageRef: ref,
          sectionTitle,
        });
        orderedSectionAndEntryTokens.push(ref ? `${entry.name} [${ref}]` : entry.name);
      } else if (entry.kind === 'PACKAGE') {
        const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
        const hasScope = Boolean(pkg && pkg.serviceDetails && !seenPkgIds.has(pkg.id));
        if (hasScope && pkg) {
          seenPkgIds.add(pkg.id);
          packageScopeCount += 1;
        }
        serviceScopeEntries.push({
          ownerName: entry.name,
          kind: 'PACKAGE',
          packageRef: multiPackage && pkg ? pkg.displayReference : null,
          sectionTitle,
          details: hasScope && pkg ? pkg.serviceDetails : null,
        });
        orderedSectionAndEntryTokens.push(entry.name);
      } else if (entry.kind === 'ITEM' || entry.kind === 'SERVICE') {
        serviceScopeEntries.push({
          ownerName: entry.name,
          kind: entry.kind,
          packageRef: null,
          sectionTitle,
          details: entry.serviceDetails ?? null,
        });
        orderedSectionAndEntryTokens.push(entry.name);
      }
    }
  };

  for (const root of projection.sections) {
    orderedSectionHeadings.push({ title: root.title, level: 1, description: cleanOptionalText(root.description) });
    orderedSectionAndEntryTokens.push(root.title);
    visitEntries(root.entries, root.title);
    for (const child of root.children) {
      orderedSectionHeadings.push({ title: child.title, level: 2, description: cleanOptionalText(child.description) });
      orderedSectionAndEntryTokens.push(child.title);
      visitEntries(child.entries, child.title);
    }
  }
  if (projection.unsectionedEntries.length > 0) {
    const unsecTitle = projection.sections.length > 0 ? 'Additional Items & Services' : null;
    if (unsecTitle) orderedSectionHeadings.push({ title: unsecTitle, level: 1, description: null });
    visitEntries(projection.unsectionedEntries, unsecTitle);
  }
  for (const pkg of projection.commercialPackages) {
    if (pkg.serviceDetails && !seenPkgIds.has(pkg.id)) {
      seenPkgIds.add(pkg.id);
      packageScopeCount += 1;
      serviceScopeEntries.push({
        ownerName: pkg.name,
        kind: 'PACKAGE',
        packageRef: multiPackage ? pkg.displayReference : null,
        sectionTitle: 'Package Scope Details',
        details: pkg.serviceDetails,
      });
    }
  }

  const s = projection.commercialSummary;
  const showDiscount = !/^0(?:\.0+)?$/.test(s.discount.trim());
  const showExtra = !/^0(?:\.0+)?$/.test(s.extraCharges.trim());
  const showGst = !/^0(?:\.0+)?$/.test(s.gst.trim()) || !/^0(?:\.0+)?$/.test(s.gstPercent.trim());
  const totals: Array<{ label: string; value: string }> = [{ label: 'Subtotal', value: formatInrString(s.subtotal) }];
  if (showDiscount) totals.push({ label: 'Discount', value: `-${formatInrString(s.discount)}` });
  if (showExtra) totals.push({ label: 'Additional Charges', value: formatInrString(s.extraCharges) });
  if (showDiscount || showExtra || showGst) totals.push({ label: 'Taxable Amount', value: formatInrString(s.taxable) });
  if (showGst) totals.push({ label: `GST (${s.gstPercent}%)`, value: formatInrString(s.gst) });
  totals.push({ label: 'GRAND TOTAL', value: formatInrString(s.total) });

  return {
    reference: projection.quotation.reference,
    quoteDate: formatDocumentDate(projection.quotation.date),
    customerName: projection.customer.name,
    eventType: projection.event.type,
    eventDate: formatDocumentDate(projection.event.date),
    venue: cleanOptionalText(projection.event.venue),
    guestCount: String(projection.event.guestCount),
    orderedSectionHeadings,
    orderedMenuOccurrences,
    orderedSectionAndEntryTokens,
    serviceScopeEntries,
    packageScopeCount,
    commercialRows: s.rows.map(r => {
      const pkg = r.packageId ? packagesById.get(r.packageId) : undefined;
      return {
        name: r.name,
        packageRef: multiPackage && pkg ? pkg.displayReference : null,
        isFixed: pkg?.pricingMode === 'FIXED',
        quantity: r.quantity,
        unit: cleanOptionalText(r.unit),
        rate: formatInrString(r.rate),
        amount: formatInrString(r.amount),
      };
    }),
    totals,
    notes: cleanOptionalText(projection.terms.notes),
    terms: cleanOptionalText(projection.terms.terms),
  };
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function stripTagsPreserveNewlines(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, '').trim());
}

export type ExtractedHtmlStructure = {
  bodyText: string;
  metaPairs: Array<{ label: string; value: string }>;
  headings: string[];
  menuOccurrences: string[];
  menuOccurrenceSections: Array<string | null>;
  entryBlocks: Array<{
    title: string;
    sectionTitle: string | null;
    isPackageScope: boolean;
    rawInnerHtml: string;
    serviceDetailsText: string;
  }>;
  refGuideHasScope: boolean;
  commercialRows: Array<{ particulars: string; qty: string; unit: string; rate: string; amount: string }>;
  totals: Array<{ label: string; value: string }>;
  notes: string | null;
  terms: string | null;
};

export function extractHtmlStructured(html: string): ExtractedHtmlStructure {
  const withoutHead = html.replace(/<head>[\s\S]*?<\/head>/i, '').replace(/<img\b[^>]*>/gi, '');
  const bodyText = stripTags(withoutHead);

  const metaPairs = [...withoutHead.matchAll(/<div class="meta-item"><span class="meta-label">([\s\S]*?)<\/span><span class="meta-value">([\s\S]*?)<\/span><\/div>/g)].map(
    m => ({ label: stripTags(m[1]), value: stripTags(m[2]) }),
  );

  const scopeRegionMatch = /<section class="event-card"[\s\S]*?<\/section>([\s\S]*?)<section class="presentation-section" aria-label="Commercial summary">/.exec(withoutHead);
  const scopeHtml = scopeRegionMatch ? scopeRegionMatch[1] : withoutHead;

  const headingsAll = [...scopeHtml.matchAll(/<h[23] class="(?:root|child)-heading">([\s\S]*?)<\/h[23]>/g)].map(m => stripTags(m[1]));
  // Exclude Package Scope Details (fallback container heading, not in orderedSectionHeadings)
  const headings = headingsAll.filter(h => h !== 'Package Scope Details');

  const menuOccurrences: string[] = [];
  const menuOccurrenceSections: Array<string | null> = [];
  let currentHeading: string | null = null;
  const headingOrGridRe = /<h[23] class="(?:root|child)-heading">([\s\S]*?)<\/h[23]>|<ul class="dish-grid">([\s\S]*?)<\/ul>/g;
  let hgm: RegExpExecArray | null;
  while ((hgm = headingOrGridRe.exec(scopeHtml)) !== null) {
    if (hgm[1] !== undefined) {
      currentHeading = stripTags(hgm[1]);
    } else if (hgm[2] !== undefined) {
      for (const li of hgm[2].matchAll(/<li>([\s\S]*?)<\/li>/g)) {
        menuOccurrences.push(stripTags(li[1]));
        menuOccurrenceSections.push(currentHeading);
      }
    }
  }

  // Track preceding heading for each entry-block
  const headingPositions = [...scopeHtml.matchAll(/<h[23] class="(?:root|child)-heading">([\s\S]*?)<\/h[23]>/g)].map(m => ({
    index: m.index ?? 0,
    title: stripTags(m[1]),
  }));

  // Extract entry blocks with balanced <div> tracking
  const entryBlocks: ExtractedHtmlStructure['entryBlocks'] = [];
  const entryMarker = /<div class="entry-block[^"]*">/g;
  let em: RegExpExecArray | null;
  while ((em = entryMarker.exec(scopeHtml)) !== null) {
    let secTitle: string | null = null;
    for (const hp of headingPositions) {
      if (hp.index < (em.index ?? 0)) secTitle = hp.title;
      else break;
    }
    let depth = 1;
    let pos = em.index + em[0].length;
    while (pos < scopeHtml.length && depth > 0) {
      const nextOpen = scopeHtml.indexOf('<div', pos);
      const nextClose = scopeHtml.indexOf('</div>', pos);
      if (nextClose < 0) break;
      if (nextOpen >= 0 && nextOpen < nextClose) {
        depth += 1;
        pos = nextOpen + 4;
      } else {
        depth -= 1;
        if (depth === 0) {
          const inner = scopeHtml.slice(em.index + em[0].length, nextClose);
          const titleM = /<div class="entry-title">([\s\S]*?)<\/div>/.exec(inner);
          const title = titleM ? stripTags(titleM[1]) : '';
          const sdIdx = inner.indexOf('<div class="service-details">');
          const serviceDetailsText = sdIdx >= 0 ? stripTags(inner.slice(sdIdx)) : '';
          const isPackageScope =
            serviceDetailsText.length > 0 &&
            (em[0].includes('entry-package') || secTitle === 'Package Scope Details');
          entryBlocks.push({ title, sectionTitle: secTitle, isPackageScope, rawInnerHtml: inner, serviceDetailsText });
          break;
        }
        pos = nextClose + 6;
      }
    }
  }

  const refGuideM = /<div class="ref-guide"[\s\S]*?<\/div>\s*<\/section>/.exec(scopeHtml);
  const refGuideHasScope = Boolean(refGuideM && refGuideM[0].includes('service-details'));

  const commTableM = /<table class="commercial-table">[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(withoutHead);
  const commercialRows = commTableM
    ? [...commTableM[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(tr => {
        const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(td => stripTags(td[1]));
        return {
          particulars: cells[0] ?? '',
          qty: cells[1] ?? '',
          unit: cells[2] ?? '',
          rate: cells[3] ?? '',
          amount: cells[4] ?? '',
        };
      })
    : [];

  const totals = [
    ...[...withoutHead.matchAll(/<div class="total-row"><span>([\s\S]*?)<\/span><span>([\s\S]*?)<\/span><\/div>/g)].map(m => ({
      label: stripTags(m[1]),
      value: stripTags(m[2]),
    })),
    ...[...withoutHead.matchAll(/<div class="grand-total-row"><span class="grand-total-label">([\s\S]*?)<\/span><span class="grand-total-value">([\s\S]*?)<\/span><\/div>/g)].map(
      m => ({ label: stripTags(m[1]), value: stripTags(m[2]) }),
    ),
  ];

  const termsSecM = /<section class="terms-section"[\s\S]*?<\/section>/.exec(withoutHead);
  let notes: string | null = null;
  let terms: string | null = null;
  if (termsSecM) {
    for (const box of termsSecM[0].matchAll(/<div class="terms-box"><div class="scope-label">([\s\S]*?)<\/div><p class="plain-text">([\s\S]*?)<\/p><\/div>/g)) {
      const lbl = stripTags(box[1]);
      const val = stripTagsPreserveNewlines(box[2]);
      if (lbl === 'Customer Notes') notes = val;
      if (lbl === 'Terms & Conditions') terms = val;
    }
  }

  return { bodyText, metaPairs, headings, menuOccurrences, menuOccurrenceSections, entryBlocks, refGuideHasScope, commercialRows, totals, notes, terms };
}

export type PdfTextRun = {
  page: number;
  x: number;
  y: number;
  fontName: string;
  fontSize: number;
  text: string;
};

export type ExtractedPdfStructure = {
  rawText: string;
  bodyRuns: PdfTextRun[];
  normalizedBusinessText: string;
  pageCount: number;
  hasFontFile2: boolean;
  hasPdfHeader: boolean;
  hasEof: boolean;
};

export function extractPdfSemanticDetails(pdf: Buffer): ExtractedPdfStructure {
  const raw = pdf.toString('latin1');
  const objStreams = new Map<string, { dict: string; stream: string | null }>();
  for (const m of raw.matchAll(/(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g)) {
    const objId = m[1];
    const body = m[2];
    const sm = /stream\r?\n/.exec(body);
    if (!sm) {
      objStreams.set(objId, { dict: body, stream: null });
      continue;
    }
    const start = m.index! + m[0].indexOf(sm[0]) + sm[0].length;
    const end = raw.indexOf('endstream', start);
    let bytes = pdf.subarray(start, end);
    while (bytes.length && (bytes[bytes.length - 1] === 10 || bytes[bytes.length - 1] === 13)) bytes = bytes.subarray(0, -1);
    let stream: string | null = null;
    try {
      stream = inflateSync(bytes).toString('latin1');
    } catch {}
    objStreams.set(objId, { dict: body, stream });
  }

  const parseCmap = (s: string | null) => {
    const map = new Map<string, string>();
    if (!s) return map;
    for (const blk of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const l of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F\s]+)>/g)) {
        const cid = l[1].toUpperCase().padStart(4, '0');
        const code = Buffer.from(l[2].replace(/\s+/g, ''), 'hex');
        let str = '';
        for (let i = 0; i + 1 < code.length; i += 2) str += String.fromCharCode((code[i] << 8) | code[i + 1]);
        map.set(cid, str);
      }
    }
    for (const blk of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const l of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:\[([^\]]+)\]|<([0-9a-fA-F\s]+)>)/g)) {
        const start = parseInt(l[1], 16),
          end = parseInt(l[2], 16);
        if (l[3]) {
          const hexes = [...l[3].matchAll(/<([0-9a-fA-F\s]+)>/g)].map(x => x[1].replace(/\s+/g, ''));
          for (let c = start, idx = 0; c <= end && idx < hexes.length; c++, idx++) {
            const code = Buffer.from(hexes[idx], 'hex');
            let str = '';
            for (let i = 0; i + 1 < code.length; i += 2) str += String.fromCharCode((code[i] << 8) | code[i + 1]);
            map.set(c.toString(16).toUpperCase().padStart(4, '0'), str);
          }
        } else if (l[4]) {
          let dst = parseInt(l[4].replace(/\s+/g, ''), 16);
          for (let c = start; c <= end; c++, dst++) {
            map.set(c.toString(16).toUpperCase().padStart(4, '0'), String.fromCodePoint(dst));
          }
        }
      }
    }
    return map;
  };

  const fontObjCmaps = new Map<string, Map<string, string>>();
  for (const [objId, obj] of objStreams) {
    const tu = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(obj.dict);
    if (tu && objStreams.get(tu[1])?.stream) {
      fontObjCmaps.set(objId, parseCmap(objStreams.get(tu[1])!.stream));
    }
  }

  let rawText = '';
  const bodyRuns: PdfTextRun[] = [];
  let pageNum = 0;
  for (const [, obj] of objStreams) {
    if (!/\/Type\s*\/Page\b/.test(obj.dict)) continue;
    pageNum += 1;
    const pageFontMap = new Map<string, Map<string, string>>();
    const resMatch = /\/Resources\s+(\d+)\s+0\s+R/.exec(obj.dict);
    const resDict = resMatch ? (objStreams.get(resMatch[1])?.dict ?? obj.dict) : obj.dict;
    for (const fm of resDict.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
      const cm = fontObjCmaps.get(fm[2]);
      if (cm) pageFontMap.set(fm[1], cm);
    }
    const contentsMatch = /\/Contents\s+(?:\[([^\]]+)\]|(\d+)\s+0\s+R)/.exec(obj.dict);
    const contentIds = contentsMatch
      ? contentsMatch[1]
        ? [...contentsMatch[1].matchAll(/(\d+)\s+0\s+R/g)].map(m => m[1])
        : [contentsMatch[2]]
      : [];
    for (const cid of contentIds) {
      const s = objStreams.get(cid)?.stream;
      if (!s || !s.includes('TJ')) continue;
      let curFont = '';
      let curFontSize = 0;
      let curX = 0;
      let curY = 0;
      for (const tok of s.matchAll(/1\s+0\s+0\s+1\s+([\d.-]+)\s+([\d.-]+)\s+Tm|\/(F\d+)\s+([\d.]+)\s+Tf|\[([^\]]*)\]\s*TJ/g)) {
        if (tok[1] !== undefined) {
          curX = Number(tok[1]);
          // PDFKit flips Y with `1 0 0 -1 0 841.89 cm`, so top-down y = 841.89 - Tm_y
          curY = Number((841.89 - Number(tok[2])).toFixed(2));
          continue;
        }
        if (tok[3]) {
          curFont = tok[3];
          curFontSize = Number(tok[4]);
          continue;
        }
        const cmap = pageFontMap.get(curFont);
        let runStr = '';
        for (const hex of tok[5].matchAll(/<([0-9a-fA-F]+)>/g)) {
          const h = hex[1].toUpperCase();
          if (cmap) {
            for (let i = 0; i + 3 < h.length; i += 4) runStr += cmap.get(h.slice(i, i + 4)) ?? '';
          } else {
            runStr += Buffer.from(h, 'hex').toString('latin1');
          }
        }
        rawText += runStr + '\n';
        // Position-aware filtering of page footer (y >= 800) and continuation header (page > 1 && y <= 44)
        const isFooter = curY >= 800;
        const isContHeader = pageNum > 1 && curY <= 44;
        if (!isFooter && !isContHeader && runStr.length > 0) {
          bodyRuns.push({ page: pageNum, x: curX, y: curY, fontName: curFont, fontSize: curFontSize, text: runStr });
        }
      }
    }
  }

  const normalizedBusinessText = bodyRuns.map(r => r.text).join(' ').replace(/\s+/g, ' ').trim();
  return {
    rawText,
    bodyRuns,
    normalizedBusinessText,
    pageCount: pageNum,
    hasFontFile2: raw.includes('/FontFile2'),
    hasPdfHeader: raw.startsWith('%PDF-'),
    hasEof: raw.trimEnd().endsWith('%%EOF'),
  };
}

function parsePdfCommercialAndTotals(runs: PdfTextRun[]) {
  const commIdx = runs.findIndex(r => r.text.trim() === 'COMMERCIAL SUMMARY');
  if (commIdx < 0) return { rows: [], totals: [] as Array<{ label: string; value: string }>, afterTotalsRuns: [] as PdfTextRun[] };
  const afterComm = runs.slice(commIdx + 1);
  const subIdx = afterComm.findIndex(r => r.x >= 280 && r.text.trim() === 'Subtotal');
  const tableRuns = subIdx >= 0 ? afterComm.slice(0, subIdx) : afterComm;
  const postTableRuns = subIdx >= 0 ? afterComm.slice(subIdx) : [];

  // Group table runs into visual lines by (page, y)
  const lines: Array<{ page: number; y: number; cells: { p: string; q: string; u: string; r: string; a: string } }> = [];
  for (const run of tableRuns) {
    let line = lines.find(l => l.page === run.page && Math.abs(l.y - run.y) <= 2);
    if (!line) {
      line = { page: run.page, y: run.y, cells: { p: '', q: '', u: '', r: '', a: '' } };
      lines.push(line);
    }
    const t = run.text.trim();
    if (run.x < 268) line.cells.p = (line.cells.p + ' ' + t).trim();
    else if (run.x < 323) line.cells.q = (line.cells.q + ' ' + t).trim();
    else if (run.x < 378) line.cells.u = (line.cells.u + ' ' + t).trim();
    else if (run.x < 463) line.cells.r = (line.cells.r + ' ' + t).trim();
    else line.cells.a = (line.cells.a + ' ' + t).trim();
  }

  // Filter out repeated table header lines
  const dataLines = lines.filter(
    l => !(l.cells.p === 'Particulars' && l.cells.q === 'Qty' && l.cells.u === 'Unit' && l.cells.r === 'Rate' && l.cells.a === 'Amount'),
  );

  // Assemble logical rows (a logical row has rate & amount on its first visual line; continuation wrapped lines append to particulars)
  const rows: Array<{ particulars: string; qty: string; unit: string; rate: string; amount: string }> = [];
  for (const l of dataLines) {
    if (l.cells.r || l.cells.a) {
      rows.push({ particulars: l.cells.p, qty: l.cells.q, unit: l.cells.u, rate: l.cells.r, amount: l.cells.a });
    } else if (rows.length > 0 && l.cells.p && l.cells.p !== '(cont.)') {
      const cur = rows[rows.length - 1];
      cur.particulars = (cur.particulars + ' ' + l.cells.p).trim();
      if (l.cells.q) cur.qty = (cur.qty + ' ' + l.cells.q).trim();
      if (l.cells.u) cur.unit = (cur.unit + ' ' + l.cells.u).trim();
    }
  }

  // Parse totals label/value pairs up to GRAND TOTAL
  const totals: Array<{ label: string; value: string }> = [];
  const notesIdx = postTableRuns.findIndex(r => r.text.trim() === 'NOTES & TERMS');
  const totalsRuns = notesIdx >= 0 ? postTableRuns.slice(0, notesIdx) : postTableRuns;
  const totalsByY: Array<{ page: number; y: number; label: string; value: string }> = [];
  for (const run of totalsRuns) {
    let row = totalsByY.find(t => t.page === run.page && Math.abs(t.y - run.y) <= 4);
    if (!row) {
      row = { page: run.page, y: run.y, label: '', value: '' };
      totalsByY.push(row);
    }
    if (run.x < 420) row.label = (row.label + ' ' + run.text.trim()).trim();
    else row.value = (row.value + ' ' + run.text.trim()).trim();
  }
  for (const t of totalsByY) {
    if (t.label && t.value) totals.push({ label: t.label, value: t.value });
  }

  return { rows, totals, afterTotalsRuns: notesIdx >= 0 ? postTableRuns.slice(notesIdx) : [] };
}

type PdfScopeBlock = {
  title: string;
  isPackageScope: boolean;
  sectionTitle: string | null;
  blockText: string;
};

type ExtractedPdfScope = {
  headings: Array<{ title: string; level: 1 | 2 }>;
  menuOccurrences: Array<{ text: string; sectionTitle: string | null }>;
  scopeBlocks: PdfScopeBlock[];
  refGuideHasScope: boolean;
  ambiguousChildHeadings: string[];
};

function parsePdfScopeRegion(runs: PdfTextRun[], commercialParticulars: Set<string>): ExtractedPdfScope {
  const commIdx = runs.findIndex(r => Math.abs(r.fontSize - 13) < 0.2 && r.text.trim() === 'COMMERCIAL SUMMARY');
  const endIdx = commIdx >= 0 ? commIdx : runs.length;

  // Scope region starts at the first 13pt root heading, 11pt subheading/entry, or 10pt bullet dish
  let startIdx = runs.findIndex(
    (r, idx) =>
      idx < endIdx &&
      (Math.abs(r.fontSize - 13) < 0.2 ||
        Math.abs(r.fontSize - 11) < 0.2 ||
        (Math.abs(r.fontSize - 10) < 0.2 && r.text.startsWith('•  '))),
  );
  if (startIdx < 0) startIdx = endIdx;

  const refGuideIdx = runs.findIndex(
    (r, idx) => idx >= startIdx && idx < endIdx && Math.abs(r.fontSize - 10) < 0.2 && r.text.trim() === 'PACKAGE REFERENCE GUIDE',
  );
  const scopeEndIdx = refGuideIdx >= 0 ? refGuideIdx : endIdx;

  const refGuideRuns = refGuideIdx >= 0 ? runs.slice(refGuideIdx + 1, endIdx) : [];
  const refGuideHasScope = refGuideRuns.some(
    r =>
      Math.abs(r.fontSize - 9) < 0.2 &&
      ['SPECIFICATIONS', 'INCLUDED COMPONENTS', 'INCLUSIONS', 'EXCLUSIONS', 'NOTES'].includes(r.text.trim()),
  );

  const scopeRuns = runs.slice(startIdx, scopeEndIdx);

  // Merge multi-line 13pt / 11pt headings at x ~ 36
  type ScopeItem =
    | { kind: 'HEADING'; size: 13 | 11; text: string; startRunIdx: number; endRunIdx: number };
  const headingNodes: ScopeItem[] = [];
  for (let i = 0; i < scopeRuns.length; i++) {
    const r = scopeRuns[i];
    const is13 = Math.abs(r.fontSize - 13) < 0.2;
    const is11 = Math.abs(r.fontSize - 11) < 0.2;
    if ((is13 || is11) && r.x <= 40) {
      const sz: 13 | 11 = is13 ? 13 : 11;
      let combined = r.text.trim();
      let lastIdx = i;
      while (
        lastIdx + 1 < scopeRuns.length &&
        Math.abs(scopeRuns[lastIdx + 1].fontSize - sz) < 0.2 &&
        scopeRuns[lastIdx + 1].x <= 40 &&
        scopeRuns[lastIdx + 1].page === scopeRuns[lastIdx].page &&
        scopeRuns[lastIdx + 1].y - scopeRuns[lastIdx].y <= 22
      ) {
        lastIdx += 1;
        combined = `${combined} ${scopeRuns[lastIdx].text.trim()}`.trim();
      }
      headingNodes.push({ kind: 'HEADING', size: sz, text: combined, startRunIdx: i, endRunIdx: lastIdx });
      i = lastIdx;
    }
  }

  const headings: Array<{ title: string; level: 1 | 2 }> = [];
  const scopeBlocks: PdfScopeBlock[] = [];
  const ambiguousChildHeadings: string[] = [];
  const runSectionByIndex = new Map<number, string | null>();

  let currentSection: string | null = null;
  let inFallback = false;

  for (let hIdx = 0; hIdx < headingNodes.length; hIdx++) {
    const node = headingNodes[hIdx];
    const nextStart = hIdx + 1 < headingNodes.length ? headingNodes[hIdx + 1].startRunIdx : scopeRuns.length;
    const bodySlice = scopeRuns.slice(node.endRunIdx + 1, nextStart);

    if (node.size === 13) {
      if (node.text === 'PACKAGE SCOPE DETAILS') {
        currentSection = 'Package Scope Details';
        inFallback = true;
      } else {
        headings.push({ title: node.text, level: 1 });
        currentSection = node.text;
        inFallback = false;
      }
      for (let ri = node.startRunIdx; ri < nextStart; ri++) runSectionByIndex.set(ri, currentSection);
      continue;
    }

    // 11pt node: classify as Package, Fallback Package, Service-details entry, Commercial Item/Service, or Child Heading
    const isPackageTitle = /\((?:Fixed|Per-Person) Package\)$/.test(node.text);
    const hasDetails = bodySlice.some(
      r =>
        (!r.text.startsWith('•  ') && Math.abs(r.x - 44) <= 2 && Math.abs(r.fontSize - 10) < 0.2) ||
        (Math.abs(r.fontSize - 9) < 0.2 &&
          ['SPECIFICATIONS', 'INCLUDED COMPONENTS', 'INCLUSIONS', 'EXCLUSIONS', 'NOTES'].includes(r.text.trim())),
    );
    const baseTitle = node.text.replace(/\s+\[(?:[^\]]+)\]\s+\((?:Fixed|Per-Person) Package\)$/, '').replace(/\s+\((?:Fixed|Per-Person) Package\)$/, '');
    const isCommercialRow = commercialParticulars.has(node.text) || commercialParticulars.has(baseTitle);

    if (inFallback || isPackageTitle || hasDetails || isCommercialRow) {
      if (hasDetails) {
        scopeBlocks.push({
          title: node.text,
          isPackageScope: inFallback || isPackageTitle,
          sectionTitle: currentSection,
          blockText: bodySlice.map(r => r.text).join(' ').replace(/\s+/g, ' ').trim(),
        });
      }
    } else {
      headings.push({ title: node.text, level: 2 });
      currentSection = node.text;
    }
    for (let ri = node.startRunIdx; ri < nextStart; ri++) runSectionByIndex.set(ri, currentSection);
  }

  // Extract 10pt dish bullets (fontSize === 10), merging wrapped continuation lines at same x
  const menuOccurrences: Array<{ text: string; sectionTitle: string | null }> = [];
  for (let i = 0; i < scopeRuns.length; i++) {
    const r = scopeRuns[i];
    if (Math.abs(r.fontSize - 10) < 0.2 && r.text.startsWith('•  ')) {
      let full = r.text.slice(3).trim();
      let lastY = r.y;
      let lastPage = r.page;
      let j = i + 1;
      while (j < scopeRuns.length) {
        const nxt = scopeRuns[j];
        if (
          Math.abs(nxt.fontSize - 10) < 0.2 &&
          !nxt.text.startsWith('•  ') &&
          Math.abs(nxt.x - r.x) <= 2 &&
          ((nxt.page === lastPage && nxt.y - lastY <= 18) || nxt.page === lastPage + 1)
        ) {
          full = `${full} ${nxt.text.trim()}`.trim();
          lastY = nxt.y;
          lastPage = nxt.page;
          j++;
        } else {
          break;
        }
      }
      menuOccurrences.push({ text: full, sectionTitle: runSectionByIndex.get(i) ?? null });
    }
  }

  return { headings, menuOccurrences, scopeBlocks, refGuideHasScope, ambiguousChildHeadings };
}

function assertOrderedSubstrings(haystack: string, needles: string[], context: string): string[] {
  const failures: string[] = [];
  let cursor = 0;
  for (const needle of needles) {
    const clean = needle.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const idx = haystack.indexOf(clean, cursor);
    if (idx < 0) {
      failures.push(`${context}: missing or out-of-order "${clean.slice(0, 60)}"`);
    } else {
      cursor = idx + clean.length;
    }
  }
  return failures;
}

function verifyServiceDetailsInBlock(
  blockText: string,
  details: CustomerServiceDetails,
  context: string,
): string[] {
  const failures: string[] = [];
  const splitLines = (s: string) => s.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const expected: string[] = [];
  if (details.description) expected.push(...splitLines(details.description));
  for (const sp of details.specifications) expected.push(sp.label, ...splitLines(sp.value));
  for (const cp of details.components) {
    expected.push(cp.name);
    if (cp.quantity) expected.push(cp.quantity);
    if (cp.unit) expected.push(cp.unit);
    if (cp.description) expected.push(...splitLines(cp.description));
    if (cp.notes) {
      for (const nLine of splitLines(cp.notes)) {
        if (!blockText.includes(nLine)) failures.push(`${context}: missing component note "${nLine}"`);
      }
    }
  }
  for (const inc of details.inclusions) expected.push(inc);
  for (const exc of details.exclusions) expected.push(exc);
  if (details.customerNotes) expected.push(...splitLines(details.customerNotes));
  failures.push(...assertOrderedSubstrings(blockText, expected, context));
  return failures;
}

export function verifySemanticParity(
  manifest: SemanticManifest,
  html: string,
  pdf: Buffer,
  forbiddenMarkers: string[] = [],
): SemanticParityResult {
  const htmlFailures: string[] = [];
  const pdfFailures: string[] = [];
  const unverifiedConditions: string[] = [];
  const htmlStruct = extractHtmlStructured(html);
  const pdfStruct = extractPdfSemanticDetails(pdf);
  const pdfComm = parsePdfCommercialAndTotals(pdfStruct.bodyRuns);
  const pdfCommercialParticulars = new Set(pdfComm.rows.map(r => r.particulars));
  const pdfScope = parsePdfScopeRegion(pdfStruct.bodyRuns, pdfCommercialParticulars);
  unverifiedConditions.push(...pdfScope.ambiguousChildHeadings);

  // 1. Metadata
  const metaNeedles = [
    manifest.reference,
    manifest.customerName,
    manifest.eventType,
    manifest.guestCount,
    ...(manifest.quoteDate ? [manifest.quoteDate] : []),
    ...(manifest.eventDate ? [manifest.eventDate] : []),
    ...(manifest.venue ? [manifest.venue] : []),
  ];
  for (const m of metaNeedles) {
    if (!htmlStruct.bodyText.includes(m)) htmlFailures.push(`HTML missing metadata "${m}"`);
    if (!pdfStruct.normalizedBusinessText.includes(m)) pdfFailures.push(`PDF missing metadata "${m}"`);
  }

  // 2. Presentation hierarchy: exact heading count & order (independently extracted for both HTML and PDF)
  const expectedHeadingTitles = manifest.orderedSectionHeadings.map(h => h.title);
  if (htmlStruct.headings.length !== expectedHeadingTitles.length) {
    htmlFailures.push(`HTML heading count mismatch: expected ${expectedHeadingTitles.length}, got ${htmlStruct.headings.length}`);
  } else {
    expectedHeadingTitles.forEach((t, idx) => {
      if (htmlStruct.headings[idx] !== t) htmlFailures.push(`HTML heading[${idx}] mismatch: expected "${t}", got "${htmlStruct.headings[idx]}"`);
    });
  }
  const expectedPdfHeadingTitles = manifest.orderedSectionHeadings.map(h => (h.level === 1 ? h.title.toUpperCase() : h.title));
  if (pdfScope.headings.length !== expectedPdfHeadingTitles.length) {
    pdfFailures.push(`PDF heading count mismatch: expected ${expectedPdfHeadingTitles.length}, got ${pdfScope.headings.length}`);
  } else {
    expectedPdfHeadingTitles.forEach((t, idx) => {
      if (pdfScope.headings[idx].title !== t) {
        pdfFailures.push(`PDF heading[${idx}] mismatch: expected "${t}", got "${pdfScope.headings[idx].title}"`);
      }
      if (pdfScope.headings[idx].level !== manifest.orderedSectionHeadings[idx].level) {
        pdfFailures.push(
          `PDF heading[${idx}] level mismatch: expected ${manifest.orderedSectionHeadings[idx].level}, got ${pdfScope.headings[idx].level}`,
        );
      }
    });
  }

  // 3. Menu occurrences: exact count, order, section placement & package reference (independently extracted)
  const expectedMenus = manifest.orderedMenuOccurrences.map(m => (m.packageRef ? `${m.name} [${m.packageRef}]` : m.name));
  if (htmlStruct.menuOccurrences.length !== expectedMenus.length) {
    htmlFailures.push(`HTML menu count mismatch: expected ${expectedMenus.length}, got ${htmlStruct.menuOccurrences.length}`);
  } else {
    expectedMenus.forEach((m, idx) => {
      if (htmlStruct.menuOccurrences[idx] !== m) {
        htmlFailures.push(`HTML menu[${idx}] mismatch: expected "${m}", got "${htmlStruct.menuOccurrences[idx]}"`);
      }
      const expSec = manifest.orderedMenuOccurrences[idx].sectionTitle;
      const actSec = htmlStruct.menuOccurrenceSections[idx];
      if (expSec !== null && actSec !== expSec) {
        htmlFailures.push(`HTML menu[${idx}] "${m}" section mismatch: expected "${expSec}", got "${actSec}"`);
      }
    });
  }
  if (pdfScope.menuOccurrences.length !== expectedMenus.length) {
    pdfFailures.push(`PDF menu count mismatch: expected ${expectedMenus.length}, got ${pdfScope.menuOccurrences.length}`);
  } else {
    expectedMenus.forEach((m, idx) => {
      const act = pdfScope.menuOccurrences[idx];
      if (act.text !== m) {
        pdfFailures.push(`PDF menu[${idx}] mismatch: expected "${m}", got "${act.text}"`);
      }
      const expSec = manifest.orderedMenuOccurrences[idx].sectionTitle;
      const expPdfSec = expSec ? (manifest.orderedSectionHeadings.find(h => h.title === expSec)?.level === 1 ? expSec.toUpperCase() : expSec) : null;
      if (expPdfSec !== null && act.sectionTitle !== expPdfSec) {
        pdfFailures.push(`PDF menu[${idx}] "${m}" section mismatch: expected "${expPdfSec}", got "${act.sectionTitle}"`);
      }
    });
  }
  const pdfCommStart = pdfStruct.normalizedBusinessText.indexOf('COMMERCIAL SUMMARY');
  const pdfScopeOnly = pdfCommStart >= 0 ? pdfStruct.normalizedBusinessText.slice(0, pdfCommStart) : pdfStruct.normalizedBusinessText;
  pdfFailures.push(
    ...assertOrderedSubstrings(
      pdfScopeOnly.toLowerCase(),
      manifest.orderedSectionAndEntryTokens.map(t => t.toLowerCase()),
      'PDF section/entry placement',
    ),
  );

  // 4. Contextual service-scope ownership & exactly-once package scope (independently extracted)
  const expectedScopeBlocks = manifest.serviceScopeEntries.filter(e => e.details !== null);
  const htmlScopeBlocks = htmlStruct.entryBlocks.filter(b => b.serviceDetailsText.length > 0);
  const htmlPackageScopeBlocks = htmlScopeBlocks.filter(b => b.isPackageScope);
  if (htmlScopeBlocks.length !== expectedScopeBlocks.length) {
    htmlFailures.push(`HTML service-details block count mismatch: expected ${expectedScopeBlocks.length}, got ${htmlScopeBlocks.length}`);
  }
  if (htmlPackageScopeBlocks.length !== manifest.packageScopeCount) {
    htmlFailures.push(`HTML package scope count mismatch: expected ${manifest.packageScopeCount}, got ${htmlPackageScopeBlocks.length}`);
  }
  if (htmlStruct.refGuideHasScope) {
    htmlFailures.push('HTML Package Reference Guide unexpectedly contains service details');
  }
  expectedScopeBlocks.forEach((exp, idx) => {
    const htmlBlk = htmlScopeBlocks[idx];
    if (!htmlBlk) return;
    if (!htmlBlk.title.includes(exp.ownerName)) {
      htmlFailures.push(`HTML service block[${idx}] owner mismatch: expected "${exp.ownerName}", got "${htmlBlk.title}"`);
    }
    if (exp.sectionTitle !== null && htmlBlk.sectionTitle !== exp.sectionTitle) {
      htmlFailures.push(`HTML service block[${idx}] section mismatch: expected "${exp.sectionTitle}", got "${htmlBlk.sectionTitle}"`);
    }
    if (exp.details) {
      htmlFailures.push(...verifyServiceDetailsInBlock(htmlBlk.serviceDetailsText, exp.details, `HTML service "${exp.ownerName}"`));
    }
  });

  const pdfPackageScopeBlocks = pdfScope.scopeBlocks.filter(b => b.isPackageScope);
  if (pdfScope.scopeBlocks.length !== expectedScopeBlocks.length) {
    pdfFailures.push(`PDF service-details block count mismatch: expected ${expectedScopeBlocks.length}, got ${pdfScope.scopeBlocks.length}`);
  }
  if (pdfPackageScopeBlocks.length !== manifest.packageScopeCount) {
    pdfFailures.push(`PDF package scope count mismatch: expected ${manifest.packageScopeCount}, got ${pdfPackageScopeBlocks.length}`);
  }
  if (pdfScope.refGuideHasScope) {
    pdfFailures.push('PDF Package Reference Guide unexpectedly contains service details');
  }
  expectedScopeBlocks.forEach((exp, idx) => {
    const pdfBlk = pdfScope.scopeBlocks[idx];
    if (!pdfBlk) return;
    if (!pdfBlk.title.includes(exp.ownerName)) {
      pdfFailures.push(`PDF service block[${idx}] owner mismatch: expected "${exp.ownerName}", got "${pdfBlk.title}"`);
    }
    const expPdfSec = exp.sectionTitle
      ? manifest.orderedSectionHeadings.find(h => h.title === exp.sectionTitle)?.level === 1
        ? exp.sectionTitle.toUpperCase()
        : exp.sectionTitle
      : null;
    if (expPdfSec !== null && pdfBlk.sectionTitle !== expPdfSec) {
      pdfFailures.push(`PDF service block[${idx}] section mismatch: expected "${expPdfSec}", got "${pdfBlk.sectionTitle}"`);
    }
    if (exp.details) {
      pdfFailures.push(...verifyServiceDetailsInBlock(pdfBlk.blockText, exp.details, `PDF service "${exp.ownerName}"`));
    }
  });

  // 5. HTML cell-level commercial verification
  if (htmlStruct.commercialRows.length !== manifest.commercialRows.length) {
    htmlFailures.push(`HTML commercial row count mismatch: expected ${manifest.commercialRows.length}, got ${htmlStruct.commercialRows.length}`);
  } else {
    manifest.commercialRows.forEach((exp, idx) => {
      const act = htmlStruct.commercialRows[idx];
      const expectedParticulars = `${exp.name}${exp.packageRef ? ` [${exp.packageRef}]` : ''}${exp.isFixed ? ' (Fixed)' : ''}`;
      if (act.particulars !== expectedParticulars) {
        htmlFailures.push(`HTML commercial[${idx}] particulars mismatch: expected "${expectedParticulars}", got "${act.particulars}"`);
      }
      if (act.qty !== exp.quantity) htmlFailures.push(`HTML commercial[${idx}] qty mismatch: expected "${exp.quantity}", got "${act.qty}"`);
      if (act.unit !== (exp.unit ?? '')) htmlFailures.push(`HTML commercial[${idx}] unit mismatch: expected "${exp.unit ?? ''}", got "${act.unit}"`);
      if (act.rate !== exp.rate) htmlFailures.push(`HTML commercial[${idx}] rate mismatch: expected "${exp.rate}", got "${act.rate}"`);
      if (act.amount !== exp.amount) htmlFailures.push(`HTML commercial[${idx}] amount mismatch: expected "${exp.amount}", got "${act.amount}"`);
    });
  }

  // 6. PDF row-level commercial verification
  if (pdfComm.rows.length !== manifest.commercialRows.length) {
    pdfFailures.push(`PDF commercial row count mismatch: expected ${manifest.commercialRows.length}, got ${pdfComm.rows.length}`);
  } else {
    manifest.commercialRows.forEach((exp, idx) => {
      const act = pdfComm.rows[idx];
      const expectedParticulars = `${exp.name}${exp.packageRef ? ` [${exp.packageRef}]` : ''}${exp.isFixed ? ' (Fixed)' : ''}`;
      if (act.particulars !== expectedParticulars) {
        pdfFailures.push(`PDF commercial[${idx}] particulars mismatch: expected "${expectedParticulars}", got "${act.particulars}"`);
      }
      if (act.qty !== exp.quantity) pdfFailures.push(`PDF commercial[${idx}] qty mismatch: expected "${exp.quantity}", got "${act.qty}"`);
      if (act.unit !== (exp.unit ?? '')) pdfFailures.push(`PDF commercial[${idx}] unit mismatch: expected "${exp.unit ?? ''}", got "${act.unit}"`);
      if (act.rate !== exp.rate) pdfFailures.push(`PDF commercial[${idx}] rate mismatch: expected "${exp.rate}", got "${act.rate}"`);
      if (act.amount !== exp.amount) pdfFailures.push(`PDF commercial[${idx}] amount mismatch: expected "${exp.amount}", got "${act.amount}"`);
    });
  }

  // 7. Monetary label/value totals verification
  if (htmlStruct.totals.length !== manifest.totals.length) {
    htmlFailures.push(`HTML totals count mismatch: expected ${manifest.totals.length}, got ${htmlStruct.totals.length}`);
  } else {
    manifest.totals.forEach((exp, idx) => {
      const act = htmlStruct.totals[idx];
      if (act.label !== exp.label || act.value !== exp.value) {
        htmlFailures.push(`HTML total[${idx}] mismatch: expected "${exp.label}: ${exp.value}", got "${act.label}: ${act.value}"`);
      }
    });
  }
  if (pdfComm.totals.length !== manifest.totals.length) {
    pdfFailures.push(`PDF totals count mismatch: expected ${manifest.totals.length}, got ${pdfComm.totals.length}`);
  } else {
    manifest.totals.forEach((exp, idx) => {
      const act = pdfComm.totals[idx];
      if (act.label !== exp.label || act.value !== exp.value) {
        pdfFailures.push(`PDF total[${idx}] mismatch: expected "${exp.label}: ${exp.value}", got "${act.label}: ${act.value}"`);
      }
    });
  }

  // 8. Notes & terms
  if ((htmlStruct.notes ?? null) !== manifest.notes) {
    htmlFailures.push(`HTML notes mismatch: expected ${JSON.stringify(manifest.notes)}, got ${JSON.stringify(htmlStruct.notes)}`);
  }
  if ((htmlStruct.terms ?? null) !== manifest.terms) {
    htmlFailures.push(`HTML terms mismatch: expected ${JSON.stringify(manifest.terms)}, got ${JSON.stringify(htmlStruct.terms)}`);
  }
  const splitLines = (s: string) => s.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (manifest.notes) {
    pdfFailures.push(...assertOrderedSubstrings(pdfStruct.normalizedBusinessText, splitLines(manifest.notes), 'PDF customer notes'));
  }
  if (manifest.terms) {
    pdfFailures.push(...assertOrderedSubstrings(pdfStruct.normalizedBusinessText, splitLines(manifest.terms), 'PDF terms'));
  }

  // 9. Privacy markers
  for (const marker of forbiddenMarkers) {
    if (html.includes(marker) || htmlStruct.bodyText.includes(marker)) htmlFailures.push(`HTML leaked forbidden marker "${marker}"`);
    if (pdfStruct.rawText.includes(marker)) pdfFailures.push(`PDF leaked forbidden marker "${marker}"`);
  }

  const counts: SemanticParityCounts = {
    headings: { expected: expectedHeadingTitles.length, htmlActual: htmlStruct.headings.length, pdfActual: pdfScope.headings.length },
    menuOccurrences: { expected: expectedMenus.length, htmlActual: htmlStruct.menuOccurrences.length, pdfActual: pdfScope.menuOccurrences.length },
    packageScopeOccurrences: {
      expected: manifest.packageScopeCount,
      htmlActual: htmlPackageScopeBlocks.length,
      pdfActual: pdfPackageScopeBlocks.length,
    },
    serviceDetailsBlocks: {
      expected: expectedScopeBlocks.length,
      htmlActual: htmlScopeBlocks.length,
      pdfActual: pdfScope.scopeBlocks.length,
    },
    commercialRows: { expected: manifest.commercialRows.length, htmlActual: htmlStruct.commercialRows.length, pdfActual: pdfComm.rows.length },
    totalsRows: { expected: manifest.totals.length, htmlActual: htmlStruct.totals.length, pdfActual: pdfComm.totals.length },
  };

  const htmlPassed = htmlFailures.length === 0;
  const pdfPassed = pdfFailures.length === 0;
  const status: SemanticParityResult['status'] = !htmlPassed || !pdfPassed ? 'FAILED' : unverifiedConditions.length > 0 ? 'PARTIAL_UNVERIFIED' : 'VERIFIED';

  return {
    passed: status === 'VERIFIED',
    htmlPassed,
    pdfPassed,
    status,
    failures: [...htmlFailures, ...pdfFailures],
    htmlFailures,
    pdfFailures,
    unverifiedConditions,
    counts,
  };
}
