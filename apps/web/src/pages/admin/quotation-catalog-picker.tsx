import { useMemo, useState } from 'react';
import { filterQuotationCatalog } from './quotation-builder-helpers';

export type CatalogDish = {
  id: string;
  name: string;
  categoryName: string;
  secondaryCategoryNames?: string[];
  isActive?: boolean;
  isFood?: boolean;
  unit?: string | null;
  catalogId?: string | null;
  aliases?: Array<{ alias: string; normalizedAlias: string }>;
};

/** A lightweight catalog is already loaded by the quotation page; keep choices local. */
export function QuotationCatalogPicker({ catalog, selectedIds = [], onToggle, title = 'Choose dishes', foodOnly = false }: { catalog: CatalogDish[]; selectedIds?: string[]; onToggle: (dish: CatalogDish, selected: boolean) => void; title?: string; foodOnly?: boolean }) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const eligibleCatalog = useMemo(
    () =>
      catalog.filter(
        (dish) => dish.isActive !== false && (!foodOnly || dish.isFood !== false),
      ),
    [catalog, foodOnly],
  );
  const categories = useMemo(
    () =>
      [
        ...new Set(
          eligibleCatalog.flatMap((dish) => [dish.categoryName, ...(dish.secondaryCategoryNames ?? [])]).filter(Boolean),
        ),
      ].sort(),
    [eligibleCatalog],
  );
  const filtered = useMemo(() => filterQuotationCatalog(eligibleCatalog, search, category, foodOnly), [eligibleCatalog, search, category, foodOnly]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  return <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3" aria-label={title}>
    <div className="flex flex-wrap justify-between gap-2"><strong className="text-sm">{title}</strong><span className="text-xs text-slate-600">{selected.size} selected · {filtered.length} available</span></div>
    <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs font-medium">Search dishes<input className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by name" /></label><label className="text-xs font-medium">Category<select className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" value={category} onChange={event => setCategory(event.target.value)}><option value="">All categories</option>{categories.map(value => <option key={value} value={value}>{value}</option>)}</select></label></div>
    {!catalog.length ? <p className="text-sm text-slate-600">No catalog items are available. You can add a custom item.</p> : !filtered.length ? <p className="text-sm text-slate-600">No dishes match your search.</p> : <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white">{filtered.map(dish => <label key={dish.id} className="flex cursor-pointer items-start gap-3 border-b border-slate-100 px-3 py-2 text-sm last:border-0"><input type="checkbox" className="mt-1" checked={selected.has(dish.id)} onChange={event => onToggle(dish, event.target.checked)} /><span className="min-w-0 break-words"><span className="font-medium">{dish.name}</span><span className="ml-2 text-xs text-slate-500">{dish.categoryName}</span></span></label>)}</div>}
  </section>;
}
