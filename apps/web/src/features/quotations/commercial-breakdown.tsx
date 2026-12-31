import { formatInr } from '@/utils/currency';
import { AuthorizedImage } from '@/components/quotations/authorized-image';

export type CommercialPresentation = {
  sections: Array<{
    id: string;
    name: string;
    basis: string;
    quantity: string;
    unit: string | null;
    guestCount: string | null;
    rate: string | null;
    fixedAmount: string | null;
    amount: string;
    order: number;
    includedDishes: Array<{ name: string; id?: string }>;
  }>;
  subtotal: string;
  discount: string;
  extraCharges: string;
  taxable: string;
  gstPercent: string;
  gst: string;
  total: string;
};

type StructuredServiceDetails = {
  schemaVersion?: number;
  description?: string | null;
  specifications?: Array<{ label: string; value: string }>;
  components?: Array<{ name: string; description?: string | null; quantity?: string | null; unit?: string | null; notes?: string | null }>;
  inclusions?: string[];
  exclusions?: string[];
  customerNotes?: string | null;
};

type StructuredReferenceImage = {
  id: string;
  mimeType: string;
  caption?: string | null;
  sortOrder: number;
  width?: number;
  height?: number;
};

type StructuredEntry = {
  id: string;
  name: string;
  kind: string;
  packageId?: string | null;
  serviceDetails?: StructuredServiceDetails | null;
  referenceImages?: StructuredReferenceImage[];
};

type StructuredSection = {
  id: string;
  title: string;
  description?: string | null;
  entries: StructuredEntry[];
  children: StructuredSection[];
  referenceImages?: StructuredReferenceImage[];
};

export type StructuredCustomerPresentation = {
  projectionSchemaVersion: 1;
  presentationMode: 'STRUCTURED' | 'LEGACY';
  sections: StructuredSection[];
  unsectionedEntries: StructuredEntry[];
  commercialPackages: Array<{
    id: string;
    name: string;
    displayReference: string;
    pricingMode: string;
    quantity: string;
    unit: string | null;
    rate: string;
    amount: string;
    serviceDetails?: StructuredServiceDetails | null;
    referenceImages?: StructuredReferenceImage[];
  }>;
  commercialSummary: {
    rows: Array<{
      id: string;
      name: string;
      kind: string;
      packageId: string | null;
      quantity: string;
      unit: string | null;
      rate: string;
      amount: string;
    }>;
    subtotal: string;
    discount: string;
    extraCharges: string;
    taxable: string;
    gstPercent: string;
    gst: string;
    total: string;
  };
};

function renderServiceScope(details: StructuredServiceDetails | null | undefined) {
  if (!details) return null;
  const specs = details.specifications ?? [];
  const comps = details.components ?? [];
  const inc = details.inclusions ?? [];
  const exc = details.exclusions ?? [];
  if (!details.description && !specs.length && !comps.length && !inc.length && !exc.length && !details.customerNotes) {
    return null;
  }
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 text-xs text-neutral-700">
      {details.description && <p className="whitespace-pre-wrap">{details.description}</p>}
      {specs.length > 0 && (
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {specs.map((s, idx) => (
            <div key={idx} className="flex gap-1.5">
              <dt className="font-semibold text-neutral-800">{s.label}:</dt>
              <dd>{s.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {comps.length > 0 && (
        <div>
          <span className="font-semibold text-neutral-800">Included components:</span>
          <ul className="ml-4 mt-1 list-disc space-y-0.5">
            {comps.map((c, idx) => (
              <li key={idx}>
                <span className="font-medium">{c.name}</span>
                {c.quantity !== null && c.quantity !== undefined ? ` — ${c.quantity}${c.unit ? ` ${c.unit}` : ''}` : c.unit ? ` — ${c.unit}` : ''}
                {c.description ? `: ${c.description}` : ''}
                {c.notes ? ` (${c.notes})` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      {inc.length > 0 && (
        <div>
          <span className="font-semibold text-emerald-800">Inclusions:</span>{' '}
          <span>{inc.join(' • ')}</span>
        </div>
      )}
      {exc.length > 0 && (
        <div>
          <span className="font-semibold text-rose-800">Exclusions:</span>{' '}
          <span>{exc.join(' • ')}</span>
        </div>
      )}
      {details.customerNotes && (
        <p className="italic text-neutral-600">Note: {details.customerNotes}</p>
      )}
    </div>
  );
}

function renderCustomerReferenceGallery(
  images: StructuredReferenceImage[] | undefined,
  quotationId?: string,
) {
  if (!images || images.length === 0 || !quotationId) return null;
  const sorted = [...images].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-2">
      {sorted.map((img) => (
        <figure
          key={img.id}
          className="overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50 p-2"
        >
          <AuthorizedImage
            apiPath={`/portal/quotations/my/${quotationId}/reference-images/${img.id}/content`}
            alt={img.caption || 'Reference visual'}
            className="h-32 w-full rounded bg-white object-contain"
          />
          {img.caption && (
            <figcaption className="mt-1.5 text-[11px] text-neutral-700">{img.caption}</figcaption>
          )}
        </figure>
      ))}
    </div>
  );
}

function renderEntryList(
  entries: StructuredEntry[],
  pkgById: Map<string, StructuredCustomerPresentation['commercialPackages'][number]>,
  renderedPkgIds: Set<string>,
  quotationId?: string,
) {
  if (!entries.length) return null;
  return (
    <ul className="space-y-2 text-sm">
      {entries.map((entry) => {
        const pkg = entry.packageId ? pkgById.get(entry.packageId) : undefined;
        let scopeNode: ReturnType<typeof renderServiceScope> = null;
        let imageNode: ReturnType<typeof renderCustomerReferenceGallery> = null;
        if (entry.kind === 'PACKAGE' && pkg && !renderedPkgIds.has(pkg.id)) {
          renderedPkgIds.add(pkg.id);
          scopeNode = renderServiceScope(pkg.serviceDetails);
          imageNode = renderCustomerReferenceGallery(pkg.referenceImages, quotationId);
        } else if (entry.kind !== 'PACKAGE' && entry.kind !== 'INCLUDED_DISH') {
          scopeNode = renderServiceScope(entry.serviceDetails);
          imageNode = renderCustomerReferenceGallery(entry.referenceImages, quotationId);
        }
        return (
          <li key={entry.id} className="rounded-lg border border-neutral-100 bg-white px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-neutral-900">{entry.name}</span>
              <span className="text-xs text-neutral-500">
                {entry.kind === 'INCLUDED_DISH'
                  ? `Included${pkg ? ` · ${pkg.displayReference}` : ''}`
                  : entry.kind === 'PACKAGE' && pkg
                    ? `${pkg.displayReference} · ${pkg.pricingMode === 'FIXED' ? 'Fixed package' : `${pkg.quantity} × ${formatInr(Number(pkg.rate))}`}`
                    : entry.kind === 'SERVICE'
                      ? 'Service'
                      : 'Item'}
              </span>
            </div>
            {scopeNode}
            {imageNode}
          </li>
        );
      })}
    </ul>
  );
}

function renderSectionTree(
  section: StructuredSection,
  pkgById: Map<string, StructuredCustomerPresentation['commercialPackages'][number]>,
  renderedPkgIds: Set<string>,
  quotationId?: string,
  depth = 1,
) {
  return (
    <div key={section.id} className={depth > 1 ? 'ml-3 border-l-2 border-amber-200 pl-3 space-y-2' : 'border-t border-neutral-200 pt-3 space-y-2'}>
      <div>
        <h4 className="font-bold text-neutral-900">{section.title}</h4>
        {section.description && <p className="text-xs text-neutral-600">{section.description}</p>}
      </div>
      {renderCustomerReferenceGallery(section.referenceImages, quotationId)}
      {renderEntryList(section.entries, pkgById, renderedPkgIds, quotationId)}
      {section.children.map((child) => renderSectionTree(child, pkgById, renderedPkgIds, quotationId, depth + 1))}
    </div>
  );
}

/** Displays the persisted server breakdown, never recalculating a commercial amount. */
export function CommercialBreakdown({
  presentation,
  quotationId,
}: {
  presentation: CommercialPresentation | StructuredCustomerPresentation;
  quotationId?: string;
}) {
  if ('projectionSchemaVersion' in presentation && presentation.projectionSchemaVersion === 1) {
    const pkgById = new Map(presentation.commercialPackages.map((p) => [p.id, p]));
    const renderedPkgIds = new Set<string>();
    const summary = presentation.commercialSummary;
    const fallbackPackages = presentation.commercialPackages.filter(
      (pkg) => (pkg.serviceDetails != null || (pkg.referenceImages?.length ?? 0) > 0) && !renderedPkgIds.has(pkg.id),
    );

    return (
      <section className="customer-record-panel space-y-4 p-4 sm:p-5" aria-label="Quotation breakdown">
        <h3 className="customer-record-section-title">Scope &amp; Commercial Breakdown</h3>
        {presentation.sections.map((sec) => renderSectionTree(sec, pkgById, renderedPkgIds, quotationId, 1))}
        {presentation.unsectionedEntries.length > 0 && (
          <div className="border-t border-neutral-200 pt-3 space-y-2">
            {presentation.sections.length > 0 && <h4 className="font-bold text-neutral-900">Additional Items &amp; Services</h4>}
            {renderEntryList(presentation.unsectionedEntries, pkgById, renderedPkgIds)}
          </div>
        )}
        {fallbackPackages.map((pkg) => (
          <div key={`fb-${pkg.id}`} className="border-t border-neutral-200 pt-3">
            <h4 className="font-semibold text-neutral-900">{pkg.name} ({pkg.displayReference})</h4>
            {renderServiceScope(pkg.serviceDetails)}
          </div>
        ))}
        <div className="space-y-1.5 border-t border-neutral-200 pt-3 text-sm">
          <h4 className="font-bold text-neutral-900">Commercial Summary</h4>
          {summary.rows.map((row) => {
            const pkg = row.packageId ? pkgById.get(row.packageId) : undefined;
            return (
              <div key={row.id} className="flex justify-between gap-3 border-b border-neutral-100 py-1 text-xs sm:text-sm">
                <span>
                  {row.name}
                  {pkg ? ` [${pkg.displayReference}]` : ''}
                  {' · '}
                  {row.kind === 'GROUP' && pkg?.pricingMode === 'FIXED'
                    ? 'Fixed'
                    : `${row.quantity} ${row.unit || ''} × ${formatInr(Number(row.rate))}`}
                </span>
                <strong className="tabular-nums">{formatInr(Number(row.amount))}</strong>
              </div>
            );
          })}
          <div className="pt-2 space-y-1 text-sm">
            <p>Subtotal: {formatInr(Number(summary.subtotal))}</p>
            {Number(summary.discount) > 0 && <p>Discount: −{formatInr(Number(summary.discount))}</p>}
            {Number(summary.extraCharges) > 0 && <p>Additional charges: +{formatInr(Number(summary.extraCharges))}</p>}
            <p>Taxable amount: {formatInr(Number(summary.taxable))}</p>
            {Number(summary.gst) > 0 && <p>GST ({summary.gstPercent}%): {formatInr(Number(summary.gst))}</p>}
            <p className="font-bold text-neutral-900">Grand Total: {formatInr(Number(summary.total))}</p>
          </div>
        </div>
      </section>
    );
  }

  const legacy = presentation as CommercialPresentation;
  return <section className="customer-record-panel space-y-4 p-4 sm:p-5" aria-label="Quotation breakdown">
    <h3 className="customer-record-section-title">Quotation breakdown</h3>
    {legacy.sections.map((section, index) => <div key={section.id + ':' + index} className="border-t border-neutral-200 pt-3 text-sm">
      <div className="flex justify-between gap-3"><strong>{section.name}</strong><strong>{formatInr(Number(section.amount))}</strong></div>
      {section.basis === 'PER_PERSON' && <p className="mt-1 text-neutral-600">{section.guestCount} people × {formatInr(Number(section.rate))} per person</p>}
      {section.basis === 'FIXED' && <p className="mt-1 text-neutral-600">Fixed group amount</p>}
      {(section.basis === 'ITEM' || section.basis === 'SERVICE' || section.basis === 'LEGACY') && <p className="mt-1 text-neutral-600">{section.quantity} {section.unit || 'units'} × {formatInr(Number(section.rate))}{section.basis === 'LEGACY' ? ' (original line)' : ''}</p>}
      {section.includedDishes.length > 0 && <div className="mt-2"><span className="text-neutral-600">Included dishes:</span><ul className="ml-4 list-disc">{section.includedDishes.map((dish, i) => <li key={dish.id ?? i}>{dish.name}</li>)}</ul></div>}
    </div>)}
    <div className="space-y-1 border-t border-neutral-200 pt-3 text-sm">
      <p>Subtotal: {formatInr(Number(legacy.subtotal))}</p>
      <p>Discount: {formatInr(Number(legacy.discount))}</p>
      <p>Extra charges: {formatInr(Number(legacy.extraCharges))}</p>
      <p>Taxable amount: {formatInr(Number(legacy.taxable))}</p>
      <p>GST ({legacy.gstPercent}%): {formatInr(Number(legacy.gst))}</p>
      <p className="font-bold">Total: {formatInr(Number(legacy.total))}</p>
    </div>
  </section>;
}
