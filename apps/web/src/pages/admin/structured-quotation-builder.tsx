import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { toast } from 'sonner';
import { apiClient } from '@/services/api-client';
import {
  quotationsService,
  type QuotationReferenceImageRow,
  type QuotationRow,
} from '@/features/quotations/quotations.service';
import { settingsService } from '@/features/settings/settings.service';
import type { MenuRow } from '@/features/menus/menus.service';
import { formatInr } from '@/utils/currency';
import { QuotationCatalogPicker, type CatalogDish } from './quotation-catalog-picker';
import { ServiceDetailsEditor, ServiceDetailsReview } from './service-details-editor';
import { ReferenceImagesPanel } from '@/components/quotations/reference-images-panel';
import { EventTemplatesModal } from '@/components/quotations/event-templates-modal';
import {
  EventServiceCatalogDrawer,
  type PendingServiceReferenceImage,
} from '@/components/quotations/event-service-catalog-drawer';
import { applyIdentityMap, changedFields, menuConflicts, newId, orderedReview, payloadForDraft, serviceDetailsFromServer, totals, unsectionAndRemove, validateDraft, type Draft, type Line, type Section } from './structured-builder-model';

const UNRESOLVED_DEFERRAL_PATTERN =
  /\b(?:to\s+be\s+(?:decided|discussed|agreed|finalized|confirmed|determined|worked\s+out|advised|communicated)|will\s+be\s+(?:decided|discussed|agreed|finalized|confirmed|communicated|informed)|discussed\s+later|decided\s+later|confirmed\s+later|agreed\s+later|finalized\s+later|at\s+a\s+later\s+(?:date|stage|time)|pending\s+(?:confirmation|approval|discussion|finalization)|subject\s+to\s+(?:discussion|agreement|mutual\s+consent|confirmation)|tbd|tba|must\s+be\s+coordinated|to\s+be\s+coordinated|as\s+discussed\s+later)\b/i;

const PAYMENT_INTENT_PATTERN =
  /\b(?:payment|payments|installment|installments|advance|deposit|settlement|payable|balance\s+(?:due|payable|amount)|milestone|milestones|booking\s+(?:fee|amount)|fee\s+schedule|amount\s+due)\b/i;

const CONCRETE_PERCENT_PAYMENT_PATTERN =
  /(?:\b\d+(?:\.\d+)?\s*%\s*(?:advance|booking\s+advance|deposit|balance|payment|payable|settlement|installment|on\s+confirmation|upon\s+booking|at\s+signing|prior|before|upon|on\s+event|completion|delivery|arrival)\b|\b(?:advance|booking\s+advance|deposit|balance|payment|settlement|installment)\s*(?:of|:|-)?\s*\d+(?:\.\d+)?\s*%)/i;

const CONCRETE_NON_PERCENT_OBLIGATION_PATTERN =
  /(?:(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d{1,2})?\s*(?:advance|booking|deposit|payable|due|balance|installment|settlement|on\s+confirmation|upon|at|before|prior)|\b(?:full|remaining|balance|final|total)\s+(?:amount|payment|balance|settlement)\s+(?:is\s+)?(?:due|payable)\b|\b(?:payment|amount|balance|advance|deposit|settlement)\s+(?:is\s+)?(?:due|payable)\b|\bnet\s+\d+\s+days\b)/i;

const CONCRETE_PAYMENT_TIMING_PATTERN =
  /\b(?:(?:on|upon|at|before|prior\s+to|by|within)\s+(?:the\s+)?(?:booking|confirmation|signing|contract\s+signing|event(?:\s+date)?(?:\s+morning|\s+evening|\s+day)?|function|completion|delivery|setup(?:\s+completion)?|arrival|invoice(?:\s+presentation|\s+date)?|\d+\s*(?:days?|hours?|hrs?|weeks?))|\d+\s*(?:days?|hours?|hrs?|weeks?)\s+(?:prior\s+to|before|after|from)\b|booking\s+advance|net\s+\d+\s+days)\b/i;

function evaluatePreviewPaymentTerms(text: string): 'EMPTY' | 'GENERAL_ONLY' | 'VALID' | 'AMBIGUOUS_OR_INCOMPLETE' {
  const trimmed = text.trim();
  if (!trimmed) return 'EMPTY';
  const clauses = trimmed.split(/[\n;]+|(?<!\b(?:Rs|Re|No|St|Mr|Mrs|Ms|Dr|vs|approx))\.(?=\s|$)/i).map((c) => c.trim()).filter(Boolean);
  let hasValid = false;
  let hasIncomplete = false;
  for (const clause of clauses) {
    const hasIntent = PAYMENT_INTENT_PATTERN.test(clause) || /\d+\s*%/.test(clause);
    const hasDeferral = UNRESOLVED_DEFERRAL_PATTERN.test(clause);
    if (hasDeferral && hasIntent) return 'AMBIGUOUS_OR_INCOMPLETE';
    if (hasIntent) {
      const okObligation = CONCRETE_PERCENT_PAYMENT_PATTERN.test(clause) || CONCRETE_NON_PERCENT_OBLIGATION_PATTERN.test(clause);
      const okTiming = CONCRETE_PAYMENT_TIMING_PATTERN.test(clause);
      if (okObligation && okTiming && !hasDeferral) hasValid = true;
      else hasIncomplete = true;
    }
  }
  if (hasIncomplete) return 'AMBIGUOUS_OR_INCOMPLETE';
  return hasValid ? 'VALID' : 'GENERAL_ONLY';
}

function resolvePreviewApplicableTerms(
  quoteTerms: string,
  companyDefaultTerms: string,
  paymentPolicyMode: '' | 'COMPANY_DEFAULT' | 'CUSTOM',
): {
  mode: 'QUOTATION_OVERRIDE' | 'COMPANY_DEFAULT' | 'MISSING';
  label: string;
  content: string;
} {
  const qTrim = quoteTerms.trim();
  const cTrim = companyDefaultTerms.trim();
  const qEval = evaluatePreviewPaymentTerms(qTrim);
  const cEval = evaluatePreviewPaymentTerms(cTrim);

  if (paymentPolicyMode === 'CUSTOM') {
    if (qEval === 'VALID') {
      return { mode: 'QUOTATION_OVERRIDE', label: 'Quotation-Specific Payment Terms (Custom Override)', content: qTrim };
    }
    return {
      mode: 'MISSING',
      label: qEval === 'AMBIGUOUS_OR_INCOMPLETE' ? 'Incomplete / Ambiguous Custom Payment Terms (Blocked)' : 'Custom Payment Terms Incomplete (Blocked)',
      content: 'Define complete payment obligations and timing (e.g. percentages/fixed amounts + due triggers), or explicitly switch policy mode to Company Default.',
    };
  }

  if (paymentPolicyMode === 'COMPANY_DEFAULT') {
    if (qEval === 'VALID' || qEval === 'AMBIGUOUS_OR_INCOMPLETE') {
      return {
        mode: 'MISSING',
        label: 'Conflicting Payment Wording with Company Default (Blocked)',
        content: 'Clear custom or ambiguous payment wording from Terms when using Company Default schedule, or switch to Custom Payment Terms.',
      };
    }
    if (cEval === 'VALID') {
      return {
        mode: 'COMPANY_DEFAULT',
        label: qTrim ? 'Configured Company Default Payment Terms + General Conditions' : 'Configured Company Default Payment Terms',
        content: qTrim ? `Payment Terms:\n${cTrim}\n\nContractual & Event Terms:\n${qTrim}` : cTrim,
      };
    }
    return {
      mode: 'MISSING',
      label: 'Configured Company Default Payment Terms Missing/Invalid (Blocked)',
      content: 'Configure valid payment terms in Settings or switch to Custom Payment Terms.',
    };
  }

  if (qEval === 'VALID') {
    return { mode: 'QUOTATION_OVERRIDE', label: 'Quotation-Specific Payment Terms (Override)', content: qTrim };
  }
  if (qEval === 'AMBIGUOUS_OR_INCOMPLETE') {
    return {
      mode: 'MISSING',
      label: 'Incomplete or Ambiguous Payment Terms — Silent Fallback Blocked',
      content: 'Complete concrete payment obligations & timing, or explicitly confirm switching to Company Default.',
    };
  }
  if (cEval === 'VALID') {
    return {
      mode: 'COMPANY_DEFAULT',
      label: qTrim ? 'Configured Company Default Payment Terms + General Conditions' : 'Configured Company Default Payment Terms',
      content: qTrim ? `Payment Terms:\n${cTrim}\n\nContractual & Event Terms:\n${qTrim}` : cTrim,
    };
  }
  return {
    mode: 'MISSING',
    label: 'Missing Applicable Payment Terms (Agreement Issuance Blocked)',
    content: qTrim ? 'General conditions present, but no applicable payment terms found. Define payment terms or configure company defaults before agreement issuance.' : 'No payment terms defined. Define quotation payment terms or configure company default terms before agreement issuance.',
  };
}

type Props = { selected: QuotationRow | null; catalog: CatalogDish[]; menus: MenuRow[]; onBack: () => void; onSaved: () => void };
type Form = { customerName: string; customerPhone: string; customerEmail: string; eventDate: string; eventType: string; venue: string; guestCount: number; discountAmount: number; extraChargesAmount: number; gstPercent: number; notes: string; terms: string; paymentPolicyMode: '' | 'COMPANY_DEFAULT' | 'CUSTOM' };
const emptyForm: Form = { customerName: '', customerPhone: '', customerEmail: '', eventDate: '', eventType: '', venue: '', guestCount: 100, discountAmount: 0, extraChargesAmount: 0, gstPercent: 5, notes: '', terms: '', paymentPolicyMode: '' };
const button = 'rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50';
const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const label = 'block space-y-1 text-sm font-medium';

function fromServer(q: any): { draft: Draft; form: Form } {
  if (q.presentationSchemaVersion !== 1 || !Array.isArray(q.sections) || !Array.isArray(q.items)) throw new Error('This quotation cannot be opened by the structured editor.');
  if (q.items.some((l: any) => !['GROUP', 'GROUP_DISH', 'ITEM', 'SERVICE'].includes(l.pricingKind) || (l.pricingKind === 'GROUP' && !['PER_PERSON', 'FIXED'].includes(l.groupPricingMode)))) throw new Error('This quotation contains pricing lines that need manual review. It has not been changed.');
  return { form: { customerName: q.customerName, customerPhone: q.customerPhone, customerEmail: q.customerEmail || '', eventDate: q.eventDate.slice(0, 10), eventType: q.eventType, venue: q.venue, guestCount: Number(q.guestCount), discountAmount: Number(q.discountAmount), extraChargesAmount: Number(q.extraChargesAmount), gstPercent: Number(q.gstPercent), notes: q.notes || '', terms: q.terms || '', paymentPolicyMode: q.paymentPolicyMode === 'COMPANY_DEFAULT' || q.paymentPolicyMode === 'CUSTOM' ? q.paymentPolicyMode : '' }, draft: { sections: q.sections.map((s: any) => ({ key: s.id, saved: true, parentId: s.parentId, title: s.title, description: s.description || '', sortOrder: s.sortOrder })), lines: q.items.map((l: any) => ({ key: l.id, saved: true, itemId: l.itemId, name: l.name, pricingKind: l.pricingKind, pricingGroupId: l.pricingGroupId, groupPricingMode: l.groupPricingMode, quantity: Number(l.quantity), unit: l.unit || '', unitPrice: Number(l.unitPrice), sectionId: l.sectionId, presentationSortOrder: l.presentationSortOrder ?? null, sortOrder: l.sortOrder, serviceDetails: serviceDetailsFromServer(l.serviceDetails), privateOperationalNotes: l.privateOperationalNotes ?? null })), removedIds: [] } };
}

export function StructuredQuotationBuilder({ selected, catalog, menus, onBack, onSaved }: Props) {
  const [id, setId] = useState<string | null>(selected?.id ?? null);
  const [quotationNumber, setQuotationNumber] = useState<string>(selected?.quotationNumber ?? '');
  const [status, setStatus] = useState<'DRAFT' | 'FINALIZED'>(selected?.status ?? 'DRAFT');
  const [agreementStatus, setAgreementStatus] = useState<'NOT_INITIATED' | 'INITIATED' | 'REJECTED' | 'ACCEPTED'>(selected?.agreementStatus ?? 'NOT_INITIATED');
  const [agreementRejectReason, setAgreementRejectReason] = useState<string | null>(selected?.agreementRejectReason ?? null);
  const [acceptedMeta, setAcceptedMeta] = useState<{ agreementId?: string | null; commercialVersion?: number | null; sha256?: string | null; acceptedAt?: string | null } | null>(null);
  const [versions, setVersions] = useState<{ commercialVersion: number; reviewVersion: number }>({ commercialVersion: 1, reviewVersion: 1 });
  const [updatedAt, setUpdatedAt] = useState<string | undefined>();
  const [serverTotal, setServerTotal] = useState<number | null>(null);
  const [referenceImages, setReferenceImages] = useState<QuotationReferenceImageRow[]>([]);
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [serviceCatalogOpen, setServiceCatalogOpen] = useState(false);
  const [serviceCatalogCode, setServiceCatalogCode] = useState<string | null>(null);
  const [pendingServiceImages, setPendingServiceImages] = useState<PendingServiceReferenceImage[]>([]);
  const [catalogWarnings, setCatalogWarnings] = useState<Array<{ itemName: string; message: string }>>([]);
  const [form, setForm] = useState<Form>(emptyForm);
  const [draft, setDraft] = useState<Draft>({ sections: [], lines: [], removedIds: [] });
  const [active, setActive] = useState<string | null>(null);
  const [stage, setStage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(Boolean(selected));
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [zeroConfirmed, setZeroConfirmed] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [kind, setKind] = useState<'ITEM' | 'SERVICE' | 'GROUP_DISH'>('ITEM');
  const [groupId, setGroupId] = useState('');
  const [menuId, setMenuId] = useState('');
  const [preview, setPreview] = useState<{ title: string; html: string; pdfKind: 'QUOTATION' | 'AGREEMENT' } | null>(null);
  const [alternateEmail, setAlternateEmail] = useState('');
  const [companyDefaultTerms, setCompanyDefaultTerms] = useState('');
  const [serverPaymentCheck, setServerPaymentCheck] = useState<{ valid: boolean; blockingReason: string | null; applicableContent?: string } | null>(null);
  useEffect(() => {
    let active = true;
    void settingsService.list().then((rows) => {
      if (!active) return;
      const co = rows.find((r) => r.key === 'company')?.value;
      setCompanyDefaultTerms(typeof co?.defaultTerms === 'string' ? co.defaultTerms : '');
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const applicableTermsPreview = useMemo(
    () => resolvePreviewApplicableTerms(form.terms, companyDefaultTerms, form.paymentPolicyMode),
    [form.terms, companyDefaultTerms, form.paymentPolicyMode],
  );
  const summary = useMemo(() => totals(draft.lines, form.discountAmount, form.extraChargesAmount, form.gstPercent), [draft.lines, form.discountAmount, form.extraChargesAmount, form.gstPercent]);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void quotationsService
        .validatePaymentTerms(form.terms, form.paymentPolicyMode || null, summary.total)
        .then((res) => {
          if (!cancelled) setServerPaymentCheck({ valid: res.valid, blockingReason: res.blockingReason, applicableContent: res.applicableContent });
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [form.terms, form.paymentPolicyMode, summary.total]);
  const savedFormRef = useRef<Form | null>(null);
  const dirtyRef = useRef(false); dirtyRef.current = dirty;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirtyRef.current && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useEffect(() => { if (blocker.state === 'blocked') { if (window.confirm('Discard unsaved quotation changes?')) { dirtyRef.current = false; blocker.proceed(); } else blocker.reset(); } }, [blocker]);
  useEffect(() => { const handler = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', handler); return () => window.removeEventListener('beforeunload', handler); }, []);
  const load = useCallback(async (quotationId: string, preserveActive = false) => {
    const data: any = await quotationsService.getOne(quotationId);
    const state = fromServer(data);
    setDraft(state.draft);
    setForm(state.form);
    savedFormRef.current = state.form;
    setId(data.id);
    setQuotationNumber(data.quotationNumber || '');
    setStatus(data.status || 'DRAFT');
    setAgreementStatus(data.agreementStatus || 'NOT_INITIATED');
    setAgreementRejectReason(data.agreementRejectReason ?? null);
    setAcceptedMeta(
      data.acceptedAgreementId
        ? {
            agreementId: data.acceptedAgreementId,
            commercialVersion: data.acceptedCommercialVersion ?? null,
            sha256: data.acceptedDocumentSha256 ?? null,
            acceptedAt: data.agreementAcceptedAt ?? null,
          }
        : null,
    );
    setVersions({
      commercialVersion: Number(data.commercialVersion ?? 1),
      reviewVersion: Number(data.reviewVersion ?? 1),
    });
    setUpdatedAt(data.updatedAt);
    setServerTotal(Number(data.grandTotal));
    setReferenceImages(Array.isArray(data.referenceImages) ? data.referenceImages : []);
    if (!preserveActive) {
      setActive(null);
      setPendingServiceImages([]);
    }
    setConflict(false);
    setDirty(false);
    dirtyRef.current = false;
  }, []);
  useEffect(() => { if (!selected?.id) return; setLoading(true); load(selected.id).catch((e: Error) => setError(e.message)).finally(() => setLoading(false)); }, [selected?.id, load]);
  const editDraft = (fn: (value: Draft) => Draft) => { setDraft(fn); setDirty(true); setZeroConfirmed(false); };
  const editForm = (patch: Partial<Form>) => { setForm(current => ({ ...current, ...patch })); setDirty(true); setZeroConfirmed(false); };
  const groups = draft.lines.filter(l => l.pricingKind === 'GROUP');
  const activeLines = draft.lines.filter(line => line.sectionId === active).sort((a, b) => (a.presentationSortOrder ?? a.sortOrder ?? 0) - (b.presentationSortOrder ?? b.sortOrder ?? 0) || a.key.localeCompare(b.key));
  const moveSection = (key: string, direction: number) => editDraft(d => { const chosen = d.sections.find(s => s.key === key)!; const peers = d.sections.filter(s => s.parentId === chosen.parentId).sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key)); const index = peers.findIndex(s => s.key === key), other = index + direction; if (other < 0 || other >= peers.length) return d; [peers[index], peers[other]] = [peers[other], peers[index]]; const order = new Map(peers.map((s, i) => [s.key, i])); return { ...d, sections: d.sections.map(s => order.has(s.key) ? { ...s, sortOrder: order.get(s.key)! } : s) }; });
  const moveLine = (key: string, direction: number) => editDraft(d => { const line = d.lines.find(l => l.key === key)!; const peers = d.lines.filter(l => l.sectionId === line.sectionId).sort((a, b) => (a.presentationSortOrder ?? a.sortOrder ?? 0) - (b.presentationSortOrder ?? b.sortOrder ?? 0) || a.key.localeCompare(b.key)); const index = peers.findIndex(l => l.key === key), other = index + direction; if (other < 0 || other >= peers.length) return d; [peers[index], peers[other]] = [peers[other], peers[index]]; const order = new Map(peers.map((l, i) => [l.key, i])); return { ...d, lines: d.lines.map(l => order.has(l.key) ? { ...l, presentationSortOrder: order.get(l.key)! } : l) }; });
  const patchSection = (key: string, patch: Partial<Section>) => editDraft(d => ({ ...d, sections: d.sections.map(s => s.key === key ? { ...s, ...patch } : s) }));
  const patchLine = (key: string, patch: Partial<Line>) => editDraft(d => ({ ...d, lines: d.lines.map(l => l.key === key ? { ...l, ...patch } : l) }));
  const addSection = (parentId: string | null) => { const key = newId(); editDraft(d => ({ ...d, sections: [...d.sections, { key, saved: false, parentId, title: 'New heading', description: '', sortOrder: d.sections.length }] })); setActive(key); };
  const duplicateSection = (section: Section) => { const key = newId(); const children = draft.sections.filter(s => s.parentId === section.key); editDraft(d => ({ ...d, sections: [...d.sections, { ...section, key, saved: false, title: `${section.title} (copy)`, sortOrder: d.sections.length }, ...children.map((child, index) => ({ ...child, key: newId(), saved: false, parentId: key, sortOrder: index }))] })); setActive(key); };
  const removeSection = (section: Section) => {
    const affected = draft.lines.filter(l => l.sectionId === section.key); const children = draft.sections.filter(s => s.parentId === section.key).length;
    const choice = affected.length ? window.prompt(`Remove “${section.title}”: enter U to move its ${affected.length} lines to Unsectioned, M to move them to another heading, or R to remove the lines. ${children} child headings will be promoted to root.`, 'U')?.trim().toUpperCase() : 'U';
    if (!choice || !['U', 'M', 'R'].includes(choice)) return;
    let target: string | null = null;
    if (choice === 'M') { const candidates = draft.sections.filter(s => s.key !== section.key); const answer = window.prompt(`Enter destination heading number:\n${candidates.map((s, i) => `${i + 1}. ${s.title}`).join('\n')}`); const index = Number(answer) - 1; if (!answer || !Number.isInteger(index) || !candidates[index]) return; target = candidates[index].key; }
    const groupsToRemove = new Set(affected.filter(l => l.pricingKind === 'GROUP').map(l => l.pricingGroupId));
    const removed = choice === 'R' ? draft.lines.filter(l => l.sectionId === section.key || (l.pricingKind === 'GROUP_DISH' && groupsToRemove.has(l.pricingGroupId))) : [];
    const impact = removed.reduce((sum, line) => sum + (line.pricingKind === 'GROUP_DISH' ? 0 : line.quantity * line.unitPrice), 0);
    if (!window.confirm(`Remove heading? ${children} child headings will become root headings.${choice === 'R' ? ` ${removed.length} lines will be removed; charges decrease by ${formatInr(impact)} before adjustments.` : ' Pricing will not change.'}`)) return;
    editDraft(d => { const cleared = unsectionAndRemove(d, section.key); if (choice === 'M') return { ...cleared, lines: cleared.lines.map(l => l.sectionId === null && affected.some(a => a.key === l.key) ? { ...l, sectionId: target } : l) }; if (choice !== 'R') return cleared; const keys = new Set(removed.map(l => l.key)); return { ...cleared, lines: cleared.lines.filter(l => !keys.has(l.key)), removedIds: [...cleared.removedIds, ...removed.filter(l => l.saved).map(l => l.key)] }; });
    if (active === section.key) setActive(null);
  };
  const removeLine = (line: Line) => { const children = line.pricingKind === 'GROUP' ? draft.lines.filter(l => l.pricingKind === 'GROUP_DISH' && l.pricingGroupId === line.pricingGroupId) : []; if (!window.confirm(`Remove ${line.name}${children.length ? ` and its ${children.length} included items` : ''}? Charge removed: ${formatInr(line.pricingKind === 'GROUP_DISH' ? 0 : line.quantity * line.unitPrice)}.`)) return; const keys = new Set([line.key, ...children.map(c => c.key)]); editDraft(d => ({ ...d, lines: d.lines.filter(l => !keys.has(l.key)), removedIds: [...d.removedIds, ...d.lines.filter(l => keys.has(l.key) && l.saved).map(l => l.key)] })); };
  const addRows = (items: Array<{ id?: string; name: string; unit?: string | null }>) => { if (kind === 'GROUP_DISH' && !groups.some(g => g.pricingGroupId === groupId)) { toast.error('Choose a package first.'); return; } editDraft(d => ({ ...d, lines: [...d.lines, ...items.map((item, index): Line => ({ key: newId(), saved: false, itemId: item.id || null, name: item.name, pricingKind: kind, pricingGroupId: kind === 'GROUP_DISH' ? groupId : null, groupPricingMode: null, quantity: kind === 'GROUP_DISH' ? 0 : 1, unit: item.unit || (kind === 'SERVICE' ? 'service' : 'item'), unitPrice: 0, sectionId: active, presentationSortOrder: d.lines.length + index }))] })); setSelection([]); };
  const addPackage = (mode: 'PER_PERSON' | 'FIXED') => { const key = newId(); const group = newId(); editDraft(d => ({ ...d, lines: [...d.lines, { key, saved: false, itemId: null, name: 'New package', pricingKind: 'GROUP', pricingGroupId: group, groupPricingMode: mode, quantity: mode === 'FIXED' ? 1 : form.guestCount, unit: mode === 'FIXED' ? 'group' : 'person', unitPrice: 0, sectionId: active, presentationSortOrder: d.lines.length }] })); setGroupId(group); };
  const importMenu = () => { const menu = menus.find(m => m.id === menuId); if (!menu || menu.menuItems.some(m => !m.item?.id || !m.item.name)) { toast.error('Choose a menu with available items.'); return; } const duplicates = menuConflicts(draft.lines, menu.menuItems.map(m => m.item.id), active, kind, groupId); if (duplicates.length) { toast.error(`${duplicates.length} menu items already exist here with this pricing. Review before importing.`); return; } if (kind === 'GROUP_DISH' && !groups.some(g => g.pricingGroupId === groupId)) { toast.error('Choose a package first.'); return; } addRows(menu.menuItems.map(m => m.item)); setMenuId(''); };
  const save = async () => { const invalid = validateDraft(draft); if (invalid) { toast.error(invalid); return; } if (!form.customerName.trim() || !form.customerPhone.trim() || !form.eventDate || !form.eventType.trim() || !form.venue.trim() || !Number.isInteger(form.guestCount) || form.guestCount < 1) { setStage(1); toast.error('Complete customer and event details.'); return; } if ([form.discountAmount, form.extraChargesAmount, form.gstPercent, ...draft.lines.flatMap(l => [l.quantity, l.unitPrice])].some(n => !Number.isFinite(n) || n < 0 || Number(n.toFixed(2)) !== n) || summary.taxable < 0) { toast.error('Check amounts, decimal places and discount.'); return; } if (!zeroConfirmed && draft.lines.some(l => l.pricingKind !== 'GROUP_DISH' && l.unitPrice === 0)) { setStage(4); toast.error('Confirm the zero rates before saving.'); return; } if (id && !updatedAt) { toast.error('Reload the quotation before saving.'); return; }
    setBusy(true); try { const rawFields = id && savedFormRef.current ? changedFields(form, savedFormRef.current) : form; const fields: Record<string, unknown> = { ...rawFields }; if (fields.paymentPolicyMode === '') fields.paymentPolicyMode = null; const payload = { ...fields, ...payloadForDraft(draft), ...(id ? { expectedUpdatedAt: updatedAt } : {}) }; const response = id ? await apiClient.patch(`/quotations/${id}`, payload) : await apiClient.post('/quotations', payload); const saved = response.data; setId(saved.id); setUpdatedAt(saved.updatedAt); setServerTotal(Number(saved.grandTotal)); savedFormRef.current = form; setDirty(false); dirtyRef.current = false; setConflict(false); onSaved(); let mapped: Draft; try { mapped = applyIdentityMap(draft, saved.presentationIdentityMap || {}); } catch { try { await load(saved.id); toast.success('Structured draft saved and reloaded'); } catch { setError('The quotation was saved, but its identities could not be reloaded. Return to the list and reopen it before editing.'); } return; } setDraft(mapped); setActive(previous => previous === null ? null : saved.presentationIdentityMap?.sections?.[previous] ?? previous);
      const secMap = saved.presentationIdentityMap?.sections ?? {};
      const itemMap = saved.presentationIdentityMap?.items ?? {};
      const queuedForSave = pendingServiceImages.filter((img) =>
        img.targetType === 'SECTION'
          ? mapped.sections.some((s) => s.key === (secMap[img.targetKey] ?? img.targetKey))
          : mapped.lines.some((l) => l.key === (itemMap[img.targetKey] ?? img.targetKey)),
      );
      let attachedQueued = 0;
      for (const img of queuedForSave) {
        const resolvedId =
          img.targetType === 'SECTION'
            ? (secMap[img.targetKey] ?? img.targetKey)
            : (itemMap[img.targetKey] ?? img.targetKey);
        try {
          await quotationsService.attachReferenceFromEventService(
            saved.id,
            img.eventServiceId,
            img.targetType,
            resolvedId,
            img.caption,
            img.isCustomerVisible,
          );
          attachedQueued++;
        } catch (imgErr: any) {
          toast.warning(imgErr?.response?.data?.message ?? `Could not carry reference image from "${img.serviceName}".`);
        }
      }
      setPendingServiceImages([]);
      toast.success(attachedQueued > 0 ? `Structured draft saved (${attachedQueued} service image attached)` : 'Structured draft saved'); try { await load(saved.id, true); } catch { toast.warning('Saved, but reload failed. Your saved identities were retained.'); } } catch (e: any) { if (e?.response?.status === 409) { setConflict(true); toast.error('This quotation changed elsewhere. Your edits are still here.'); } else toast.error(e?.response?.data?.message || 'Could not save draft. Your edits are still here.'); } finally { setBusy(false); } };
  const runDocumentAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? e?.message ?? 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <p>Loading structured draft…</p>;
  if (error) return <div role="alert">{error} <button className={button} onClick={onBack}>Back</button></div>;

  const isLocked = status === 'FINALIZED' || agreementStatus === 'INITIATED' || agreementStatus === 'ACCEPTED';
  const canEditCommercial = !isLocked;

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button className={button} onClick={() => { if (!dirty || window.confirm('Discard unsaved quotation changes?')) { dirtyRef.current = false; onBack(); } }}>← All quotations</button>
        <button type="button" className={button} disabled={busy} onClick={() => setTemplatesModalOpen(true)}>Event Templates</button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {quotationNumber && <span className="font-mono font-bold text-slate-800">{quotationNumber}</span>}
        <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
          {status === 'FINALIZED' ? 'Finalized' : 'Draft'} · v{versions.commercialVersion}
        </span>
        {agreementStatus !== 'NOT_INITIATED' && (
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
            agreementStatus === 'ACCEPTED'
              ? 'bg-emerald-100 text-emerald-800'
              : agreementStatus === 'REJECTED'
                ? 'bg-rose-100 text-rose-800'
                : 'bg-amber-100 text-amber-800'
          }`}>
            Agreement: {agreementStatus}
          </span>
        )}
        <span>{dirty ? 'Unsaved estimate' : serverTotal !== null ? `Saved total ${formatInr(serverTotal)}` : 'New draft'} · Estimate {formatInr(summary.total)}</span>
      </div>
    </div>

    {id && (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-3">
        <button
          type="button"
          className={button}
          disabled={busy || dirty}
          onClick={() => void runDocumentAction(async () => {
            const res = await quotationsService.getPrintHtml(id);
            setPreview({ title: `Quotation Preview — ${quotationNumber}`, html: res.html, pdfKind: 'QUOTATION' });
          })}
        >
          Preview Quotation
        </button>
        <button
          type="button"
          className={button}
          disabled={busy || dirty}
          onClick={() => void runDocumentAction(() => quotationsService.downloadPdf(id, `Quotation-${quotationNumber || id}.pdf`))}
        >
          Download Quotation PDF
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="email"
            placeholder={form.customerEmail || 'Recipient email override (optional)'}
            value={alternateEmail}
            onChange={(e) => setAlternateEmail(e.target.value)}
            aria-label="Recipient email address"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:w-56"
          />
          <button
            type="button"
            className={button}
            disabled={busy || dirty}
            onClick={() => void runDocumentAction(async () => {
              const target = alternateEmail.trim() || undefined;
              const res = await quotationsService.sendEmail(id, target);
              if (!res.success) throw new Error(res.error || 'Email dispatch failed');
              toast.success(agreementStatus === 'ACCEPTED' || agreementStatus === 'INITIATED' ? 'Verified agreement copy emailed' : 'Structured quotation emailed');
            })}
          >
            {agreementStatus === 'ACCEPTED' || agreementStatus === 'INITIATED' ? 'Email Agreement Copy' : 'Email Quotation'}
          </button>
        </div>

        {(agreementStatus === 'NOT_INITIATED' || agreementStatus === 'REJECTED') && (
          <button
            type="button"
            className={button}
            disabled={busy || dirty}
            onClick={() => void runDocumentAction(async () => {
              if (status === 'FINALIZED') {
                await quotationsService.draft(id);
                toast.success('Quotation moved to draft');
              } else {
                await quotationsService.finalize(id);
                toast.success('Quotation finalized');
              }
              await load(id);
              onSaved();
            })}
          >
            {status === 'FINALIZED' ? 'Move to Draft' : 'Finalize Quotation'}
          </button>
        )}

        {status === 'FINALIZED' && (
          <>
            <button
              type="button"
              className={button}
              disabled={busy || dirty}
              onClick={() => void runDocumentAction(async () => {
                const res = await quotationsService.getAgreementHtml(id);
                setPreview({ title: `Agreement Preview — ${quotationNumber}`, html: res.html, pdfKind: 'AGREEMENT' });
              })}
            >
              Preview Agreement
            </button>
            <button
              type="button"
              className={button}
              disabled={busy || dirty}
              onClick={() => void runDocumentAction(() => quotationsService.downloadAgreementPdf(id, `Agreement-${quotationNumber || id}.pdf`))}
            >
              Download Agreement PDF
            </button>
            {(agreementStatus === 'NOT_INITIATED' || agreementStatus === 'REJECTED') && (
              <button
                type="button"
                className="rounded-lg bg-amber-600 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                disabled={busy || dirty}
                onClick={() => {
                  if (!window.confirm(`${agreementStatus === 'REJECTED' ? 'Re-issue' : 'Initiate'} binding V2 agreement for ${quotationNumber}?`)) return;
                  void runDocumentAction(async () => {
                    await quotationsService.initiateAgreement(id);
                    toast.success('Structured V2 agreement initiated');
                    await load(id);
                    onSaved();
                  });
                }}
              >
                {agreementStatus === 'REJECTED' ? 'Re-issue Agreement' : 'Initiate Agreement'}
              </button>
            )}
          </>
        )}
        {dirty && <span className="w-full text-xs text-amber-700">Save your draft edits before previewing, downloading, emailing, or initiating documents.</span>}
        <button
          type="button"
          className={button}
          disabled={busy || dirty}
          onClick={() => {
            const tplName = window.prompt('Save current event structure as reusable template (excludes customer info & private notes):', `${form.eventType || 'Custom Event'} Template`)?.trim();
            if (!tplName) return;
            const tplDesc = window.prompt('Optional template description:', '')?.trim() || undefined;
            void runDocumentAction(async () => {
              await quotationsService.saveQuotationAsTemplate(id, { name: tplName, description: tplDesc });
              toast.success(`Saved reusable template "${tplName}"`);
            });
          }}
        >
          Save as Template
        </button>
      </div>
    )}

    {catalogWarnings.length > 0 && (
      <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
        <strong>Template Catalog Compatibility Review:</strong>
        <ul className="ml-4 mt-1 list-disc space-y-0.5">
          {catalogWarnings.map((w, idx) => <li key={idx}>{w.message}</li>)}
        </ul>
      </div>
    )}

    {agreementStatus === 'REJECTED' && agreementRejectReason && (
      <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
        <strong>Customer requested agreement correction:</strong> {agreementRejectReason}
      </div>
    )}

    {agreementStatus === 'ACCEPTED' && acceptedMeta && (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1">
        <p className="font-bold">✓ Binding Structured Agreement Accepted &amp; Protected</p>
        <p>
          Agreement ID: <span className="font-mono">{acceptedMeta.agreementId}</span>
          {acceptedMeta.commercialVersion ? ` · Commercial v${acceptedMeta.commercialVersion}` : ''}
          {acceptedMeta.acceptedAt ? ` · Accepted ${new Date(acceptedMeta.acceptedAt).toLocaleString('en-IN')}` : ''}
        </p>
        {acceptedMeta.sha256 && <p className="truncate font-mono text-[11px]">SHA-256: {acceptedMeta.sha256}</p>}
      </div>
    )}

    {preview && (
      <div role="dialog" aria-modal="true" aria-label={preview.title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
        <div className="flex h-[90vh] w-full max-w-5xl flex-col rounded-xl bg-white shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
            <strong>{preview.title}</strong>
            <div className="flex gap-2">
              {id && (
                <button
                  type="button"
                  className={button}
                  onClick={() => void runDocumentAction(() =>
                    preview.pdfKind === 'AGREEMENT'
                      ? quotationsService.downloadAgreementPdf(id, `Agreement-${quotationNumber || id}.pdf`)
                      : quotationsService.downloadPdf(id, `Quotation-${quotationNumber || id}.pdf`),
                  )}
                >
                  Download PDF
                </button>
              )}
              <button type="button" className={button} onClick={() => setPreview(null)}>Close</button>
            </div>
          </div>
          <iframe title={preview.title} sandbox="" srcDoc={preview.html} className="w-full flex-1 border-0" />
        </div>
      </div>
    )}

    <fieldset disabled={busy || !canEditCommercial} className="space-y-4">
    {isLocked && (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
        {agreementStatus === 'ACCEPTED' || agreementStatus === 'INITIATED'
          ? 'This quotation is locked while an agreement is active or accepted. Use Duplicate to create an editable copy.'
          : 'This quotation is finalized. Move to Draft to make edits (when no agreement is active/accepted), or initiate/preview documents above.'}
      </div>
    )}
    {conflict && <div role="alert" className="rounded-xl border border-amber-400 bg-amber-50 p-4">This quotation changed elsewhere. Your unsaved work is preserved. <button className={button} onClick={() => { if (id && window.confirm('Discard local changes and load the latest saved quotation?')) { setBusy(true); void load(id).catch(() => toast.error('Could not reload; your local changes remain.')).finally(() => setBusy(false)); } }}>Reload latest</button></div>}
    <nav className="flex flex-wrap gap-2">{['Customer & event', 'Build quotation', 'Pricing & commercials', 'Internal review'].map((name, i) => <button key={name} className={stage === i + 1 ? 'rounded-lg bg-slate-900 px-3 py-2 text-sm text-white' : button} onClick={() => setStage(i + 1)}>{i + 1}. {name}</button>)}</nav>
    {stage === 1 && <section className="grid gap-3 rounded-xl border bg-white p-5 md:grid-cols-2">{([['customerName','Customer name'],['customerPhone','Phone'],['customerEmail','Email'],['eventDate','Event date'],['eventType','Event type'],['venue','Venue']] as const).map(([key, title]) => <label className={label} key={key}>{title}<input className={input} type={key === 'eventDate' ? 'date' : 'text'} value={form[key]} onChange={e => editForm({ [key]: e.target.value })} /></label>)}<label className={label}>Guests<input className={input} type="number" min="1" value={form.guestCount} onChange={e => editForm({ guestCount: Number(e.target.value) })} /></label></section>}
    {stage === 2 && <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)_220px]">
      <aside className="space-y-2 rounded-xl border bg-white p-4"><div className="flex justify-between"><strong>Headings</strong><button className={button} onClick={() => addSection(null)}>+ Root</button></div><button className={active === null ? 'w-full rounded-lg bg-slate-900 p-2 text-left text-white' : `${button} w-full text-left`} onClick={() => setActive(null)}>Unsectioned</button>{draft.sections.filter(s => !s.parentId).sort((a,b) => a.sortOrder-b.sortOrder || a.key.localeCompare(b.key)).map(root => <div key={root.key}><button className={active === root.key ? 'w-full rounded-lg bg-slate-900 p-2 text-left text-white' : `${button} w-full text-left`} onClick={() => setActive(root.key)}>{root.title}</button>{draft.sections.filter(s => s.parentId === root.key).sort((a,b) => a.sortOrder-b.sortOrder || a.key.localeCompare(b.key)).map(child => <button key={child.key} className={active === child.key ? 'ml-3 mt-1 block rounded bg-slate-700 p-2 text-left text-white' : `${button} ml-3 mt-1 block text-left`} onClick={() => setActive(child.key)}>{child.title}</button>)}</div>)}</aside>
      <main className="space-y-4 rounded-xl border bg-white p-4">{active && (() => { const s = draft.sections.find(x => x.key === active); if (!s) return null; const hasChildren = draft.sections.some(x => x.parentId === s.key); return <div className="space-y-3 rounded-lg border p-3"><label className={label}>Heading<input className={input} maxLength={200} value={s.title} onChange={e => patchSection(s.key, { title: e.target.value })} /></label><label className={label}>Description<textarea className={input} maxLength={5000} value={s.description} onChange={e => patchSection(s.key, { description: e.target.value })} /></label><label className={label}>Parent heading<select className={input} value={s.parentId || ''} onChange={e => patchSection(s.key, { parentId: e.target.value || null })}><option value="">Root heading</option>{!hasChildren && draft.sections.filter(x => !x.parentId && x.key !== s.key).map(x => <option key={x.key} value={x.key}>{x.title}</option>)}</select></label><div className="flex flex-wrap gap-2">{!s.parentId && <button className={button} onClick={() => addSection(s.key)}>+ Child heading</button>}<button className={button} onClick={() => moveSection(s.key, -1)}>Move heading ↑</button><button className={button} onClick={() => moveSection(s.key, 1)}>Move heading ↓</button><button className={button} onClick={() => duplicateSection(s)}>Duplicate heading</button><button className={button} onClick={() => removeSection(s)}>Remove heading</button></div><ReferenceImagesPanel quotationId={id} targetType="SECTION" targetId={s.key} targetSaved={s.saved} targetLabel={s.title} images={referenceImages} disabled={busy || !canEditCommercial} onChanged={async () => { if (id) await load(id, true); }} /></div>; })()}
        <h2 className="text-lg font-bold">{active ? draft.sections.find(s => s.key === active)?.title : 'Unsectioned'}</h2>
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => addPackage('PER_PERSON')}>+ Per-person package</button>
          <button className={button} onClick={() => addPackage('FIXED')}>+ Fixed package</button>
          <button className={button} onClick={() => { const name = window.prompt('Custom item or service name')?.trim(); if (name) addRows([{ name }]); }}>+ Custom {kind === 'SERVICE' ? 'service' : 'item'}</button>
          <button type="button" className="rounded-lg border border-amber-500 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50" onClick={() => { setServiceCatalogCode(null); setServiceCatalogOpen(true); }}>+ Event Services &amp; Live Counters</button>
          <button type="button" className="rounded-lg border border-amber-500 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50" onClick={() => { setServiceCatalogCode('proposal-old-kerala-thattukada'); setServiceCatalogOpen(true); }}>+ Old Kerala Style Thattukada</button>
        </div>
        {activeLines.filter(line => line.pricingKind === 'GROUP').map(group => <label className={label} key={`mode-${group.key}`}>Pricing basis for {group.name}<select className={input} value={group.groupPricingMode || 'PER_PERSON'} onChange={e => { const mode = e.target.value as 'PER_PERSON' | 'FIXED'; if (!window.confirm(`Change the pricing basis for ${group.name}? Review its new quantity and rate before saving.`)) return; patchLine(group.key, { groupPricingMode: mode, quantity: mode === 'FIXED' ? 1 : form.guestCount, unit: mode === 'FIXED' ? 'group' : 'person' }); }}><option value="PER_PERSON">Per person</option><option value="FIXED">Fixed package</option></select></label>)}
        <div className="grid gap-2 sm:grid-cols-2"><label className={label}>Add as<select className={input} value={kind} onChange={e => setKind(e.target.value as typeof kind)}><option value="ITEM">Individual item</option><option value="SERVICE">Service</option><option value="GROUP_DISH">Included in package</option></select></label>{kind === 'GROUP_DISH' && <label className={label}>Package<select className={input} value={groupId} onChange={e => setGroupId(e.target.value)}><option value="">Choose package</option>{groups.map(g => <option key={g.key} value={g.pricingGroupId || ''}>{g.name}</option>)}</select></label>}</div>
        <details><summary className="cursor-pointer font-semibold">Choose catalog items</summary><QuotationCatalogPicker catalog={catalog} selectedIds={selection} onToggle={(dish, checked) => setSelection(ids => checked ? [...new Set([...ids, dish.id])] : ids.filter(id => id !== dish.id))} /><button className={button} disabled={!selection.length} onClick={() => addRows(catalog.filter(c => selection.includes(c.id)))}>Add selected items</button></details>
        <div className="flex flex-wrap gap-2"><select className={input} value={menuId} onChange={e => setMenuId(e.target.value)}><option value="">Choose saved menu</option>{menus.map(m => <option key={m.id} value={m.id}>{m.name} ({m.menuItems.length})</option>)}</select><button className={button} onClick={importMenu}>Import menu into this heading</button></div>
        {activeLines.map(l => <article key={l.key} className="space-y-2 rounded-lg border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{l.pricingKind === 'GROUP_DISH' ? `Included · ${groups.find(g => g.pricingGroupId === l.pricingGroupId)?.name || 'Choose package'}` : l.pricingKind === 'GROUP' ? `${l.groupPricingMode === 'FIXED' ? 'Fixed' : 'Per-person'} package` : l.pricingKind === 'SERVICE' ? 'Service' : 'Individual item'}</strong><span>{l.pricingKind === 'GROUP_DISH' ? 'Included' : formatInr(l.quantity * l.unitPrice)}</span></div><label className={label}>Name<input className={input} value={l.name} onChange={e => patchLine(l.key, { name: e.target.value })} /></label>{l.pricingKind !== 'GROUP' && <label className={label}>Commercial pricing<select className={input} value={l.pricingKind === 'GROUP_DISH' ? `group:${l.pricingGroupId}` : l.pricingKind} onChange={e => { const value = e.target.value; const current = l.pricingKind === 'GROUP_DISH' ? `group:${l.pricingGroupId}` : l.pricingKind; if (value === current) return; if (!window.confirm(`Change pricing for ${l.name}? Current separate charge: ${formatInr(l.pricingKind === 'GROUP_DISH' ? 0 : l.quantity * l.unitPrice)}. Moving into a package removes that separate charge; moving out starts at zero rate.`)) return; if (value.startsWith('group:')) { if ((l.serviceDetails || l.privateOperationalNotes) && !window.confirm('Included dishes cannot retain service details. Clear the customer-visible details and private note to continue?')) return; patchLine(l.key, { pricingKind: 'GROUP_DISH', pricingGroupId: value.slice(6), groupPricingMode: null, quantity: 0, unitPrice: 0, serviceDetails: null, privateOperationalNotes: null }); } else patchLine(l.key, { pricingKind: value as 'ITEM' | 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: l.pricingKind === 'GROUP_DISH' ? 1 : l.quantity, unitPrice: l.pricingKind === 'GROUP_DISH' ? 0 : l.unitPrice }); }}><option value="ITEM">Individual item</option><option value="SERVICE">Service</option>{groups.map(g => <option key={g.key} value={`group:${g.pricingGroupId}`}>Included in {g.name}</option>)}</select></label>}<div className="grid gap-2 sm:grid-cols-3">{l.pricingKind !== 'GROUP_DISH' && <><label className={label}>Quantity<input className={input} type="number" min="0" value={l.quantity} disabled={l.pricingKind === 'GROUP' && l.groupPricingMode === 'FIXED'} onChange={e => patchLine(l.key, { quantity: Number(e.target.value) })} /></label><label className={label}>Unit<input className={input} value={l.unit} onChange={e => patchLine(l.key, { unit: e.target.value })} /></label><label className={label}>Rate ₹<input className={input} type="number" min="0" value={l.unitPrice} onChange={e => patchLine(l.key, { unitPrice: Number(e.target.value) })} /></label></>}<label className={label}>Display under<select className={input} value={l.sectionId || ''} onChange={e => patchLine(l.key, { sectionId: e.target.value || null })}><option value="">Unsectioned</option>{draft.sections.map(s => <option key={s.key} value={s.key}>{s.title}</option>)}</select></label></div><div className="flex flex-wrap gap-2"><button className={button} onClick={() => moveLine(l.key, -1)}>Move ↑</button><button className={button} onClick={() => moveLine(l.key, 1)}>Move ↓</button><button className={button} onClick={() => removeLine(l)}>Remove</button></div>{l.pricingKind !== 'GROUP_DISH' && <><ServiceDetailsEditor value={l.serviceDetails ?? null} privateNote={l.privateOperationalNotes ?? null} onChange={(serviceDetails, privateOperationalNotes) => patchLine(l.key, { serviceDetails, privateOperationalNotes })} /><ReferenceImagesPanel quotationId={id} targetType="ITEM" targetId={l.key} targetSaved={l.saved} targetLabel={l.name} images={referenceImages} disabled={busy || !canEditCommercial} onChanged={async () => { if (id) await load(id, true); }} />{pendingServiceImages.filter(p => p.targetType === 'ITEM' && p.targetKey === l.key).map((p, idx) => <div key={idx} className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">Queued service image from <strong>{p.serviceName}</strong> ({p.isCustomerVisible ? 'Customer visible' : 'Internal only'}) — attaches automatically when draft is saved.</div>)}</>}</article>)}
      </main><aside className="rounded-xl border bg-white p-4"><strong>Commercial summary</strong>{groups.map(g => <p key={g.key} className="mt-2 text-sm">{g.name}: {formatInr(g.quantity * g.unitPrice)}</p>)}<p className="mt-4 font-bold">Estimate {formatInr(summary.total)}</p><p className="mt-2 text-xs">Packages are charged once even when their items appear under several headings.</p></aside>
    </div>}
    {stage === 3 && <section className="grid gap-3 rounded-xl border bg-white p-5 md:grid-cols-2">{([['discountAmount','Discount'],['extraChargesAmount','Additional charges'],['gstPercent','GST %']] as const).map(([key, title]) => <label className={label} key={key}>{title}<input type="number" min="0" className={input} value={form[key]} onChange={e => editForm({ [key]: Number(e.target.value) })} /></label>)}<label className={label}>Payment Policy Mode<select className={input} value={form.paymentPolicyMode} onChange={e => editForm({ paymentPolicyMode: e.target.value as Form['paymentPolicyMode'] })}><option value="">Auto (Default if general/empty; require valid custom if payment wording)</option><option value="COMPANY_DEFAULT">Use Configured Company Default Payment Schedule</option><option value="CUSTOM">Require Quotation-Specific Custom Payment Terms</option></select></label><label className={label}>Notes<textarea className={input} value={form.notes} onChange={e => editForm({ notes: e.target.value })} /></label><label className={label}>Terms &amp; Payment Obligations<textarea className={input} value={form.terms} placeholder={companyDefaultTerms || 'Enter payment schedule and/or general contractual conditions'} onChange={e => editForm({ terms: e.target.value })} /></label><div className={`rounded-lg border p-3 text-xs md:col-span-2 ${(serverPaymentCheck ? !serverPaymentCheck.valid : applicableTermsPreview.mode === 'MISSING') ? 'border-rose-300 bg-rose-50 text-rose-900' : 'border-amber-200 bg-amber-50/70 text-slate-800'}`}><p className="font-bold">{serverPaymentCheck ? (serverPaymentCheck.valid ? (serverPaymentCheck.applicableContent === companyDefaultTerms || form.paymentPolicyMode === 'COMPANY_DEFAULT' ? 'Configured Company Default Payment Terms (Verified)' : 'Quotation-Specific Payment Terms (Verified)') : 'Incomplete / Invalid Payment Terms (Blocked)') : applicableTermsPreview.label}</p><p className="mt-1 whitespace-pre-wrap">{serverPaymentCheck ? (serverPaymentCheck.valid ? serverPaymentCheck.applicableContent : serverPaymentCheck.blockingReason) : applicableTermsPreview.content}</p></div><p className="md:col-span-2">Subtotal {formatInr(summary.subtotal)} · Tax {formatInr(summary.tax)} · Estimated total {formatInr(summary.total)}</p></section>}
    {stage === 4 && <section className="space-y-3 rounded-xl border bg-white p-5"><h2 className="text-lg font-bold">Structured review &amp; issuance summary</h2><p>{form.customerName} · {form.eventType} · {form.eventDate} · {form.venue} · {form.guestCount} guests</p>{orderedReview(draft).map(({ section, lines }) => <div key={section?.key || 'unsectioned'} className="border-t pt-2"><strong>{section ? section.title : 'Unsectioned'}</strong><p className="text-sm">{lines.map(l => `${l.name}${l.pricingKind === 'GROUP_DISH' ? ' (included)' : ''}`).join(', ') || 'No items'}</p>{lines.filter(l => l.serviceDetails || l.privateOperationalNotes).map(l => <div key={l.key} className="mt-2 rounded border p-2"><strong>{l.name}</strong><ServiceDetailsReview value={l.serviceDetails ?? null} privateNote={l.privateOperationalNotes ?? null} /></div>)}</div>)}<div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"><p className="font-bold">Reference Images Summary</p><p className="mt-1">Total attached: {referenceImages.length} · Customer visible: {referenceImages.filter(r => r.isCustomerVisible).length} · Internal planning only: {referenceImages.filter(r => !r.isCustomerVisible).length}</p></div><h3 className="font-semibold">Charges</h3>{draft.lines.filter(l => l.pricingKind !== 'GROUP_DISH').map(l => <p key={l.key} className="text-sm">{l.name}: {formatInr(l.quantity * l.unitPrice)}</p>)}<p>Subtotal {formatInr(summary.subtotal)} · Discount {formatInr(form.discountAmount)} · Extra {formatInr(form.extraChargesAmount)} · GST {formatInr(summary.tax)}</p><strong>Estimated total {formatInr(summary.total)}</strong><div className={`rounded-lg border p-3 text-xs ${(serverPaymentCheck ? !serverPaymentCheck.valid : applicableTermsPreview.mode === 'MISSING') ? 'border-rose-300 bg-rose-50 text-rose-900' : 'border-slate-200 bg-slate-50 text-slate-800'}`}><p className="font-bold">Applicable Agreement Terms Preview — {serverPaymentCheck ? (serverPaymentCheck.valid ? (serverPaymentCheck.applicableContent === companyDefaultTerms || form.paymentPolicyMode === 'COMPANY_DEFAULT' ? 'Configured Company Default Payment Terms (Verified)' : 'Quotation-Specific Payment Terms (Verified)') : 'Incomplete / Invalid Payment Terms (Blocked)') : applicableTermsPreview.label}</p><p className="mt-1 whitespace-pre-wrap">{serverPaymentCheck ? (serverPaymentCheck.valid ? serverPaymentCheck.applicableContent : serverPaymentCheck.blockingReason) : applicableTermsPreview.content}</p></div>{serverTotal !== null && <p className="text-sm">Last saved server total: {formatInr(serverTotal)}</p>}{draft.lines.some(l => l.pricingKind !== 'GROUP_DISH' && l.unitPrice === 0) && <label className="flex gap-2 text-sm"><input type="checkbox" checked={zeroConfirmed} onChange={e => setZeroConfirmed(e.target.checked)} /> I reviewed all zero rates and intend them to be complimentary.</label>}<div className="flex flex-wrap gap-2"><button className={button} disabled={busy || !canEditCommercial} onClick={() => void save()}>{busy ? 'Saving…' : 'Save draft'}</button></div></section>}
    </fieldset>
    {id && !dirty && <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={() => { setBusy(true); void quotationsService.duplicate(id).then(async (copy: any) => { await load(copy.id); onSaved(); toast.success('Duplicate draft opened'); }).catch(() => toast.error('Could not duplicate draft.')).finally(() => setBusy(false)); }}>Duplicate and open</button></div>}
    <EventTemplatesModal
      open={templatesModalOpen}
      onClose={() => setTemplatesModalOpen(false)}
      onAppliedQuotation={(res) => {
        setTemplatesModalOpen(false);
        setCatalogWarnings(res.catalogWarnings ?? []);
        void load(res.quotation.id).then(() => onSaved());
      }}
    />
    <EventServiceCatalogDrawer
      open={serviceCatalogOpen}
      onClose={() => setServiceCatalogOpen(false)}
      foodCatalog={catalog.filter((d) => d.isActive !== false && d.isFood !== false)}
      guestCount={form.guestCount}
      activeSectionId={active}
      packages={groups.filter((g) => Boolean(g.pricingGroupId)).map((g) => ({ pricingGroupId: g.pricingGroupId!, name: g.name }))}
      initialFilterCategory={serviceCatalogCode === 'proposal-old-kerala-thattukada' ? 'LIVE_FOOD_COUNTER' : 'ALL'}
      initialCode={serviceCatalogCode}
      onInsertIntoDraft={({ newSection, targetSectionId, lines: insertedLines, serviceReferenceImage }) => {
        editDraft((d) => ({
          ...d,
          sections: newSection
            ? [...d.sections, { ...newSection, sortOrder: d.sections.length }]
            : d.sections,
          lines: [
            ...d.lines,
            ...insertedLines.map((l, idx) => ({
              ...l,
              presentationSortOrder: d.lines.length + idx,
            })),
          ],
        }));
        if (serviceReferenceImage) {
          setPendingServiceImages((prev) => [...prev, serviceReferenceImage]);
        }
        if (targetSectionId) setActive(targetSectionId);
      }}
    />
  </div>;
}
