import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { AuthorizedImage } from '@/components/quotations/authorized-image';
import {
  eventServicesService,
  type EventServiceCatalogCategory,
  type EventServiceCatalogEntry,
  type EventServiceCatalogKind,
  type EventServiceCategoryMeta,
  type LegacyNonFoodCatalogEntry,
} from '@/features/items/event-services.service';
import { QuotationCatalogPicker, type CatalogDish } from '@/pages/admin/quotation-catalog-picker';
import {
  newId,
  type Line,
  type Section,
  type ServiceDetails,
} from '@/pages/admin/structured-builder-model';

export type LiveCounterPricingChoice =
  | 'FIXED_SERVICE'
  | 'PER_PERSON_GROUP'
  | 'INCLUDED_IN_PACKAGE'
  | 'INDIVIDUAL_ITEMS'
  | 'COMBINED_FOOD_AND_SERVICE';

type PackageOption = {
  pricingGroupId: string;
  name: string;
};

export type PendingServiceReferenceImage = {
  eventServiceId: string;
  serviceName: string;
  targetType: 'SECTION' | 'ITEM';
  targetKey: string;
  caption?: string;
  isCustomerVisible: boolean;
};

type Props = {
  open: boolean;
  onClose: () => void;
  foodCatalog: CatalogDish[];
  guestCount: number;
  activeSectionId: string | null;
  packages: PackageOption[];
  initialFilterCategory?: EventServiceCatalogCategory | 'ALL';
  initialCode?: string | null;
  onInsertIntoDraft: (payload: {
    newSection?: Section;
    targetSectionId: string | null;
    lines: Line[];
    serviceReferenceImage?: PendingServiceReferenceImage;
  }) => void;
};

const CATEGORY_TABS: Array<{ key: EventServiceCatalogCategory | 'ALL'; label: string }> = [
  { key: 'ALL', label: 'All Services' },
  { key: 'LIVE_FOOD_COUNTER', label: 'Live Counters & Thattukada' },
  { key: 'STAGE_AND_BACKDROP', label: 'Stage & Backdrop' },
  { key: 'DECORATION_AND_FLORAL', label: 'Decor & Floral' },
  { key: 'LIGHTING_AND_SOUND', label: 'Lighting & Sound' },
  { key: 'INFRASTRUCTURE_AND_VENUE', label: 'Infrastructure & Seating' },
  { key: 'CUSTOM_SERVICE', label: 'Other Admin Services' },
];

const FALLBACK_CREATE_CATEGORIES: EventServiceCategoryMeta[] = [
  { key: 'STAGE_AND_BACKDROP', label: 'Stage & Backdrop', description: '', sortOrder: 1 },
  { key: 'DECORATION_AND_FLORAL', label: 'Decoration & Floral Arrangements', description: '', sortOrder: 2 },
  { key: 'LIGHTING_AND_SOUND', label: 'Lighting & Sound', description: '', sortOrder: 3 },
  { key: 'INFRASTRUCTURE_AND_VENUE', label: 'Infrastructure, Furniture & Venue Setup', description: '', sortOrder: 4 },
  { key: 'LIVE_FOOD_COUNTER', label: 'Live Food Counters & Experiences', description: '', sortOrder: 5 },
  { key: 'CUSTOM_SERVICE', label: 'Other Administrator-Defined Services', description: '', sortOrder: 6 },
];

type UnifiedSelection =
  | { kind: 'CATALOG'; entry: EventServiceCatalogEntry }
  | { kind: 'LEGACY'; entry: LegacyNonFoodCatalogEntry };

export function EventServiceCatalogDrawer({
  open,
  onClose,
  foodCatalog,
  guestCount,
  activeSectionId,
  packages,
  initialFilterCategory = 'ALL',
  initialCode = null,
  onInsertIntoDraft,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [categories, setCategories] = useState<EventServiceCategoryMeta[]>([]);
  const [services, setServices] = useState<EventServiceCatalogEntry[]>([]);
  const [legacyItems, setLegacyItems] = useState<LegacyNonFoodCatalogEntry[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<EventServiceCatalogCategory | 'ALL'>(initialFilterCategory);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<UnifiedSelection | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [savingNew, setSavingNew] = useState(false);

  // Configuration state for adding selected entry cleanly to draft
  const [headingMode, setHeadingMode] = useState<'ACTIVE' | 'NEW'>('NEW');
  const [headingTitle, setHeadingTitle] = useState('');
  const [headingDesc, setHeadingDesc] = useState('');
  const [pricingMode, setPricingMode] = useState<LiveCounterPricingChoice>('FIXED_SERVICE');
  const [packageGroupId, setPackageGroupId] = useState('');
  const [serviceName, setServiceName] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [unit, setUnit] = useState('setup');
  const [rate, setRate] = useState(0);
  const [dimensions, setDimensions] = useState('');
  const [materials, setMaterials] = useState('');
  const [counterType, setCounterType] = useState('');
  const [prepMethod, setPrepMethod] = useState('');
  const [equipment, setEquipment] = useState('');
  const [staffing, setStaffing] = useState('');
  const [inclusionsText, setInclusionsText] = useState('');
  const [exclusionsText, setExclusionsText] = useState('');
  const [customSpecs, setCustomSpecs] = useState<Array<{ label: string; value: string }>>([]);
  const [selectedDishIds, setSelectedDishIds] = useState<string[]>([]);
  const [uploadingServiceImage, setUploadingServiceImage] = useState(false);
  const [carryServiceImage, setCarryServiceImage] = useState(true);
  const [carryImageCustomerVisible, setCarryImageCustomerVisible] = useState(false);
  const [carryImageCaption, setCarryImageCaption] = useState('');

  // New reusable admin catalog item form
  const [newForm, setNewForm] = useState({
    name: '',
    category: 'CUSTOM_SERVICE' as EventServiceCatalogCategory,
    serviceKind: 'EVENT_SERVICE' as EventServiceCatalogKind,
    description: '',
    defaultUnit: 'setup',
    dimensions: '',
    materials: '',
    equipmentSummary: '',
    staffingSummary: '',
    counterType: '',
    preparationMethod: '',
    inclusionsText: '',
    exclusionsText: '',
  });
  const [newSpecs, setNewSpecs] = useState<Array<{ label: string; value: string }>>([]);
  const [newImageFile, setNewImageFile] = useState<File | null>(null);

  const hydrateConfig = useCallback((sel: UnifiedSelection) => {
    setSelected(sel);
    if (sel.kind === 'CATALOG') {
      const e = sel.entry;
      const isCounterOrExp = e.serviceKind === 'LIVE_COUNTER' || e.serviceKind === 'CUSTOM_EXPERIENCE';
      setHeadingMode(isCounterOrExp || !activeSectionId ? 'NEW' : 'ACTIVE');
      setHeadingTitle(
        e.code === 'proposal-old-kerala-thattukada'
          ? 'Old Kerala Style Thattukada'
          : e.name,
      );
      setHeadingDesc(e.description ?? '');
      setPricingMode('FIXED_SERVICE');
      setPackageGroupId(packages[0]?.pricingGroupId ?? '');
      setServiceName(e.name);
      setQuantity(1);
      setUnit(e.defaultUnit || 'setup');
      setRate(0); // Never impose mandatory default catalog rates
      setDimensions(e.dimensions ?? '');
      setMaterials(e.materials ?? '');
      setCounterType(e.counterType ?? '');
      setPrepMethod(e.preparationMethod ?? '');
      setEquipment(e.equipmentSummary ?? '');
      setStaffing(e.staffingSummary ?? '');
      setInclusionsText((e.defaultInclusions ?? []).join('\n'));
      setExclusionsText((e.defaultExclusions ?? []).join('\n'));
      setCustomSpecs(
        (e.defaultSpecifications ?? []).map((s) => ({ label: s.label, value: s.value })),
      );
      setCarryServiceImage(Boolean(e.referenceAssetId));
      setCarryImageCustomerVisible(false);
      setCarryImageCaption(e.name);
      // Live Appam Counter strictly never auto-includes curry or sides
      setSelectedDishIds(e.code === 'proposal-live-appam-counter' ? [] : [...(e.linkedFoodItemIds ?? [])]);
    } else {
      const l = sel.entry;
      setHeadingMode(activeSectionId ? 'ACTIVE' : 'NEW');
      setHeadingTitle(l.categoryPath.split(' > ').pop() || l.name);
      setHeadingDesc('');
      setPricingMode('FIXED_SERVICE');
      setPackageGroupId(packages[0]?.pricingGroupId ?? '');
      setServiceName(l.name);
      setQuantity(1);
      setUnit(l.defaultUnit || 'service');
      setRate(0);
      setDimensions('');
      setMaterials('');
      setCounterType('');
      setPrepMethod('');
      setEquipment('');
      setStaffing('');
      setInclusionsText('');
      setExclusionsText('');
      setCustomSpecs([]);
      setCarryServiceImage(false);
      setCarryImageCustomerVisible(false);
      setCarryImageCaption('');
      setSelectedDishIds([]);
    }
  }, [activeSectionId, packages]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await eventServicesService.list();
      setCategories(res.categories);
      setServices(res.services);
      setLegacyItems(res.legacyNonFoodItems);
      const initialEntry = initialCode
        ? res.services.find((s) => s.code === initialCode)
        : res.services[0];
      if (initialEntry) hydrateConfig({ kind: 'CATALOG', entry: initialEntry });
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Could not load event services catalog');
    } finally {
      setLoading(false);
    }
  }, [hydrateConfig, initialCode]);

  useEffect(() => {
    if (!open) return;
    setCategoryFilter(initialFilterCategory);
    setCreateOpen(false);
    void load();
    // Only reset/reload when drawer opens or requested preset changes, not on parent background re-renders
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFilterCategory, initialCode]);

  const visibleEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchCat = (cat: EventServiceCatalogCategory) =>
      categoryFilter === 'ALL' || cat === categoryFilter;
    const matchText = (name: string, desc?: string | null) =>
      !q || name.toLowerCase().includes(q) || (desc ?? '').toLowerCase().includes(q);

    return {
      services: services.filter((s) => matchCat(s.category) && matchText(s.name, s.description)),
      legacy: legacyItems.filter((l) => matchCat(l.category) && matchText(l.name, l.categoryPath)),
    };
  }, [services, legacyItems, categoryFilter, search]);

  if (!open) return null;

  const isCounterOrExp =
    selected?.kind === 'CATALOG' &&
    (selected.entry.serviceKind === 'LIVE_COUNTER' || selected.entry.serviceKind === 'CUSTOM_EXPERIENCE');

  const handleCreateService = async () => {
    if (!newForm.name.trim()) {
      toast.error('Enter a service name');
      return;
    }
    setSavingNew(true);
    try {
      const normalizedSpecs = newSpecs
        .map((s) => ({ label: s.label.trim(), value: s.value.trim() }))
        .filter((s) => s.label && s.value);
      let created = await eventServicesService.create({
        name: newForm.name.trim(),
        category: newForm.category,
        serviceKind: newForm.serviceKind,
        description: newForm.description.trim() || null,
        defaultUnit: newForm.defaultUnit.trim() || 'setup',
        dimensions: newForm.dimensions.trim() || null,
        materials: newForm.materials.trim() || null,
        equipmentSummary: newForm.equipmentSummary.trim() || null,
        staffingSummary: newForm.staffingSummary.trim() || null,
        counterType: newForm.counterType.trim() || null,
        preparationMethod: newForm.preparationMethod.trim() || null,
        defaultSpecifications: normalizedSpecs,
        defaultInclusions: newForm.inclusionsText.split('\n').map((s) => s.trim()).filter(Boolean),
        defaultExclusions: newForm.exclusionsText.split('\n').map((s) => s.trim()).filter(Boolean),
      });
      if (newImageFile) {
        created = await eventServicesService.attachReferenceImage(created.id, newImageFile);
      }
      toast.success(`Saved "${created.name}" to reusable Event Service Catalog`);
      setCreateOpen(false);
      setNewSpecs([]);
      setNewImageFile(null);
      await load();
      hydrateConfig({ kind: 'CATALOG', entry: { ...created, source: 'DATABASE' } });
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Could not save event service');
    } finally {
      setSavingNew(false);
    }
  };

  const handleUploadSelectedServiceImage = async (file: File | null) => {
    if (!file || !selected || selected.kind !== 'CATALOG' || selected.entry.source !== 'DATABASE') return;
    setUploadingServiceImage(true);
    try {
      const updated = await eventServicesService.attachReferenceImage(selected.entry.id, file);
      setServices((prev) => prev.map((s) => (s.id === updated.id ? { ...updated, source: 'DATABASE' as const } : s)));
      setSelected({ kind: 'CATALOG', entry: { ...updated, source: 'DATABASE' } });
      setCarryServiceImage(true);
      if (!carryImageCaption.trim()) setCarryImageCaption(updated.name);
      toast.success(`Attached verified reference image to "${updated.name}"`);
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Could not attach reference image');
    } finally {
      setUploadingServiceImage(false);
    }
  };

  const handleApplyToQuotation = () => {
    if (!selected) return;
    if (headingMode === 'NEW' && !headingTitle.trim()) {
      toast.error('Enter a heading title for this experience or service section');
      return;
    }
    if (
      (pricingMode === 'INCLUDED_IN_PACKAGE' || (pricingMode === 'COMBINED_FOOD_AND_SERVICE' && packageGroupId)) &&
      !packageGroupId &&
      pricingMode === 'INCLUDED_IN_PACKAGE'
    ) {
      toast.error('Choose an existing catering package to include dishes inside');
      return;
    }
    if (!Number.isFinite(rate) || rate < 0 || !Number.isFinite(quantity) || quantity < 0) {
      toast.error('Enter valid non-negative quantity and rate');
      return;
    }

    const specs: Array<{ key: string; label: string; value: string }> = [];
    const seenLabels = new Set<string>();
    const pushSpec = (lbl: string, val: string) => {
      const cl = lbl.trim();
      const cv = val.trim();
      if (!cl || !cv) return;
      const norm = cl.toLowerCase();
      if (seenLabels.has(norm)) return;
      seenLabels.add(norm);
      specs.push({ key: newId(), label: cl, value: cv });
    };
    pushSpec('Counter Type', counterType);
    pushSpec('Preparation', prepMethod);
    pushSpec('Dimensions', dimensions);
    pushSpec('Materials', materials);
    pushSpec('Equipment', equipment);
    pushSpec('Staffing', staffing);
    for (const sp of customSpecs) {
      pushSpec(sp.label, sp.value);
    }

    const serviceDetails: ServiceDetails = {
      schemaVersion: 1,
      description: headingDesc.trim() || (selected.kind === 'CATALOG' ? selected.entry.description ?? null : selected.entry.description ?? null),
      specifications: specs,
      components: [],
      inclusions: inclusionsText
        .split('\n')
        .map((t) => t.trim())
        .filter(Boolean)
        .map((text) => ({ key: newId(), text })),
      exclusions: exclusionsText
        .split('\n')
        .map((t) => t.trim())
        .filter(Boolean)
        .map((text) => ({ key: newId(), text })),
      customerNotes: null,
    };

    const newSection: Section | undefined =
      headingMode === 'NEW'
        ? {
            key: newId(),
            saved: false,
            parentId: null,
            title: headingTitle.trim(),
            description: headingDesc.trim(),
            sortOrder: 999,
          }
        : undefined;
    const sectionId = newSection ? newSection.key : activeSectionId;

    const chosenDishes = foodCatalog.filter((d) => selectedDishIds.includes(d.id));
    const lines: Line[] = [];

    if (isCounterOrExp && pricingMode === 'PER_PERSON_GROUP') {
      const grpId = newId();
      lines.push({
        key: newId(),
        saved: false,
        itemId: null,
        name: serviceName.trim() || headingTitle.trim(),
        pricingKind: 'GROUP',
        pricingGroupId: grpId,
        groupPricingMode: 'PER_PERSON',
        quantity: Math.max(1, guestCount),
        unit: 'person',
        unitPrice: rate,
        sectionId,
        presentationSortOrder: 0,
        serviceDetails,
      });
      chosenDishes.forEach((dish, i) => {
        lines.push({
          key: newId(),
          saved: false,
          itemId: dish.id,
          name: dish.name,
          pricingKind: 'GROUP_DISH',
          pricingGroupId: grpId,
          groupPricingMode: null,
          quantity: 0,
          unit: dish.unit || 'dish',
          unitPrice: 0,
          sectionId,
          presentationSortOrder: i + 1,
        });
      });
    } else if (isCounterOrExp && pricingMode === 'INCLUDED_IN_PACKAGE') {
      lines.push({
        key: newId(),
        saved: false,
        itemId: null,
        name: `${serviceName.trim()} (Included Counter)`,
        pricingKind: 'SERVICE',
        pricingGroupId: null,
        groupPricingMode: null,
        quantity,
        unit: unit.trim() || 'setup',
        unitPrice: 0,
        sectionId,
        presentationSortOrder: 0,
        serviceDetails,
      });
      chosenDishes.forEach((dish, i) => {
        lines.push({
          key: newId(),
          saved: false,
          itemId: dish.id,
          name: dish.name,
          pricingKind: 'GROUP_DISH',
          pricingGroupId: packageGroupId,
          groupPricingMode: null,
          quantity: 0,
          unit: dish.unit || 'dish',
          unitPrice: 0,
          sectionId,
          presentationSortOrder: i + 1,
        });
      });
    } else if (isCounterOrExp && pricingMode === 'INDIVIDUAL_ITEMS') {
      if (chosenDishes.length === 0) {
        toast.error('Select at least one canonical dish for individual item pricing');
        return;
      }
      chosenDishes.forEach((dish, i) => {
        lines.push({
          key: newId(),
          saved: false,
          itemId: dish.id,
          name: dish.name,
          pricingKind: 'ITEM',
          pricingGroupId: null,
          groupPricingMode: null,
          quantity: Math.max(1, guestCount),
          unit: dish.unit || 'plate',
          unitPrice: 0,
          sectionId,
          presentationSortOrder: i,
          serviceDetails: i === 0 ? serviceDetails : null,
        });
      });
    } else {
      // FIXED_SERVICE or COMBINED_FOOD_AND_SERVICE
      lines.push({
        key: newId(),
        saved: false,
        itemId: selected.kind === 'LEGACY' ? selected.entry.id : null,
        name: serviceName.trim(),
        pricingKind: 'SERVICE',
        pricingGroupId: null,
        groupPricingMode: null,
        quantity: pricingMode === 'COMBINED_FOOD_AND_SERVICE' ? quantity : quantity,
        unit: unit.trim() || 'setup',
        unitPrice: rate,
        sectionId,
        presentationSortOrder: 0,
        serviceDetails,
      });
      if (isCounterOrExp) {
        chosenDishes.forEach((dish, i) => {
          lines.push({
            key: newId(),
            saved: false,
            itemId: dish.id,
            name: dish.name,
            pricingKind: packageGroupId && pricingMode === 'COMBINED_FOOD_AND_SERVICE' ? 'GROUP_DISH' : 'ITEM',
            pricingGroupId: packageGroupId && pricingMode === 'COMBINED_FOOD_AND_SERVICE' ? packageGroupId : null,
            groupPricingMode: null,
            quantity: packageGroupId && pricingMode === 'COMBINED_FOOD_AND_SERVICE' ? 0 : Math.max(1, guestCount),
            unit: dish.unit || 'plate',
            unitPrice: 0,
            sectionId,
            presentationSortOrder: i + 1,
          });
        });
      }
    }

    const serviceReferenceImage: PendingServiceReferenceImage | undefined =
      selected.kind === 'CATALOG' &&
      selected.entry.source === 'DATABASE' &&
      selected.entry.referenceAssetId &&
      carryServiceImage &&
      lines[0]
        ? {
            eventServiceId: selected.entry.id,
            serviceName: serviceName.trim() || selected.entry.name,
            targetType: 'ITEM',
            targetKey: lines[0].key,
            caption: carryImageCaption.trim() || serviceName.trim() || selected.entry.name,
            isCustomerVisible: carryImageCustomerVisible,
          }
        : undefined;

    onInsertIntoDraft({
      newSection,
      targetSectionId: sectionId,
      lines,
      serviceReferenceImage,
    });
    toast.success(`Added "${serviceName}" (${lines.length} line${lines.length === 1 ? '' : 's'}) as independent quotation content`);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Event Services, Live Counters & Thattukada Catalog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Event Services, Live Counters &amp; Experiences Catalog
            </h2>
            <p className="text-xs text-slate-500">
              Pricing-free reusable service definitions &amp; experiences — sets specifications independently; rates remain administrator-defined per quotation.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen((v) => !v)}
              className="rounded-lg border border-amber-500 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
            >
              {createOpen ? '← Back to Catalog' : '+ Define New Service'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold hover:bg-slate-50"
            >
              Close
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b bg-slate-50 px-5 py-2.5">
          {CATEGORY_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setCategoryFilter(t.key)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                categoryFilter === t.key
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {createOpen ? (
          <div className="overflow-y-auto p-5">
            <h3 className="mb-3 text-base font-bold text-slate-900">
              Define Reusable Administrator Event Service or Live Counter
            </h3>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-xs font-semibold">
                Service Name *
                <input
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={newForm.name}
                  onChange={(e) => setNewForm((s) => ({ ...s, name: e.target.value }))}
                  placeholder="e.g. Custom Chenda Melam Ensemble"
                />
              </label>
              <label className="text-xs font-semibold">
                Category
                <select
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={newForm.category}
                  onChange={(e) =>
                    setNewForm((s) => ({ ...s, category: e.target.value as EventServiceCatalogCategory }))
                  }
                >
                  {(categories.length > 0 ? categories : FALLBACK_CREATE_CATEGORIES).map((c) => (
                    <option key={c.key} value={c.key}>{c.label}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-semibold">
                Entry Kind
                <select
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={newForm.serviceKind}
                  onChange={(e) =>
                    setNewForm((s) => ({ ...s, serviceKind: e.target.value as EventServiceCatalogKind }))
                  }
                >
                  <option value="EVENT_SERVICE">Standard Event Service</option>
                  <option value="LIVE_COUNTER">Live Food Counter</option>
                  <option value="CUSTOM_EXPERIENCE">Customizable Catering Experience</option>
                </select>
              </label>
              <label className="text-xs font-semibold">
                Default Unit (no catalog rate stored)
                <input
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={newForm.defaultUnit}
                  onChange={(e) => setNewForm((s) => ({ ...s, defaultUnit: e.target.value }))}
                />
              </label>
              <label className="text-xs font-semibold md:col-span-2">
                Description
                <textarea
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  rows={2}
                  value={newForm.description}
                  onChange={(e) => setNewForm((s) => ({ ...s, description: e.target.value }))}
                />
              </label>
              <label className="text-xs font-semibold">
                Dimensions
                <input
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={newForm.dimensions}
                  onChange={(e) => setNewForm((s) => ({ ...s, dimensions: e.target.value }))}
                />
              </label>
              <label className="text-xs font-semibold">
                Materials
                <input
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={newForm.materials}
                  onChange={(e) => setNewForm((s) => ({ ...s, materials: e.target.value }))}
                />
              </label>
              <label className="text-xs font-semibold">
                Equipment
                <input
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={newForm.equipmentSummary}
                  onChange={(e) => setNewForm((s) => ({ ...s, equipmentSummary: e.target.value }))}
                />
              </label>
              <label className="text-xs font-semibold">
                Staffing
                <input
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={newForm.staffingSummary}
                  onChange={(e) => setNewForm((s) => ({ ...s, staffingSummary: e.target.value }))}
                />
              </label>
              <label className="text-xs font-semibold">
                Inclusions (one per line)
                <textarea
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  rows={2}
                  value={newForm.inclusionsText}
                  onChange={(e) => setNewForm((s) => ({ ...s, inclusionsText: e.target.value }))}
                />
              </label>
              <label className="text-xs font-semibold">
                Exclusions (one per line)
                <textarea
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  rows={2}
                  value={newForm.exclusionsText}
                  onChange={(e) => setNewForm((s) => ({ ...s, exclusionsText: e.target.value }))}
                />
              </label>
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 md:col-span-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">Custom Default Specifications</span>
                  <button
                    type="button"
                    onClick={() => setNewSpecs((s) => [...s, { label: '', value: '' }])}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold hover:bg-slate-100"
                  >
                    + Add Specification Row
                  </button>
                </div>
                {newSpecs.map((sp, idx) => (
                  <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
                    <input
                      placeholder="Label (e.g. Power Backup)"
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                      value={sp.label}
                      onChange={(e) =>
                        setNewSpecs((rows) => rows.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r)))
                      }
                    />
                    <input
                      placeholder="Details (e.g. Dual fuel burner & grease tray)"
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                      value={sp.value}
                      onChange={(e) =>
                        setNewSpecs((rows) => rows.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
                      }
                    />
                    <button
                      type="button"
                      onClick={() => setNewSpecs((rows) => rows.filter((_, i) => i !== idx))}
                      className="rounded border border-rose-200 px-2 py-1 text-xs text-rose-700 hover:bg-rose-50"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
              <label className="text-xs font-semibold md:col-span-2">
                Reference Image (PNG/JPG, optional)
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  className="mt-1 block w-full text-xs text-slate-600"
                  onChange={(e) => setNewImageFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={savingNew}
                onClick={() => void handleCreateService()}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {savingNew ? 'Saving…' : 'Save Reusable Service'}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 overflow-hidden md:grid-cols-[310px_minmax(0,1fr)]">
            <aside className="space-y-3 overflow-y-auto border-r bg-slate-50 p-4">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Appam, Thattukada, stage, lights…"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              {loading ? (
                <p className="text-xs text-slate-500">Loading catalog…</p>
              ) : (
                <div className="space-y-2">
                  {visibleEntries.services.map((svc) => {
                    const isActiveSel =
                      selected?.kind === 'CATALOG' && selected.entry.id === svc.id;
                    return (
                      <button
                        key={svc.id}
                        type="button"
                        onClick={() => hydrateConfig({ kind: 'CATALOG', entry: svc })}
                        className={`w-full rounded-lg border p-2.5 text-left text-xs transition ${
                          isActiveSel
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100'
                        }`}
                      >
                        <div className="font-bold">{svc.name}</div>
                        <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-semibold">
                            {svc.serviceKind === 'CUSTOM_EXPERIENCE'
                              ? 'Experience'
                              : svc.serviceKind === 'LIVE_COUNTER'
                                ? 'Live Counter'
                                : 'Service'}
                          </span>
                          <span className="rounded bg-slate-500/20 px-1.5 py-0.5">
                            {svc.isProposalOnly ? 'Proposal Blueprint' : 'Admin Catalog'}
                          </span>
                        </div>
                      </button>
                    );
                  })}

                  {visibleEntries.legacy.length > 0 && (
                    <div className="pt-2">
                      <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Existing Catalog Items ({visibleEntries.legacy.length})
                      </p>
                      <div className="space-y-1.5">
                        {visibleEntries.legacy.map((l) => {
                          const isActiveSel =
                            selected?.kind === 'LEGACY' && selected.entry.id === l.id;
                          return (
                            <button
                              key={l.id}
                              type="button"
                              onClick={() => hydrateConfig({ kind: 'LEGACY', entry: l })}
                              className={`w-full rounded-lg border p-2 text-left text-xs transition ${
                                isActiveSel
                                  ? 'border-slate-900 bg-slate-900 text-white'
                                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100'
                              }`}
                            >
                              <div className="font-semibold">{l.name}</div>
                              <div className="text-[10px] opacity-75">{l.categoryPath}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </aside>

            <main className="overflow-y-auto p-5">
              {!selected ? (
                <p className="text-sm text-slate-500">Select an event service, live counter, or experience from the list.</p>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                    <strong>
                      {selected.kind === 'CATALOG' ? selected.entry.name : selected.entry.name}
                    </strong>
                    {selected.kind === 'CATALOG' && selected.entry.code === 'proposal-live-appam-counter' && (
                      <p className="mt-1 font-semibold text-amber-800">
                        Note: Live Appam Counter covers appam preparation only. Curry, stew, kadala, or sides are NEVER bundled automatically — pick dishes explicitly below only if included.
                      </p>
                    )}
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="text-xs font-semibold">
                      Quotation Section Placement
                      <select
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        value={headingMode}
                        onChange={(e) => setHeadingMode(e.target.value as 'ACTIVE' | 'NEW')}
                      >
                        <option value="NEW">Create New Presentation Heading</option>
                        {activeSectionId && <option value="ACTIVE">Add Under Active Heading</option>}
                      </select>
                    </label>
                    {headingMode === 'NEW' && (
                      <label className="text-xs font-semibold">
                        Heading Title
                        <input
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                          value={headingTitle}
                          onChange={(e) => setHeadingTitle(e.target.value)}
                        />
                      </label>
                    )}
                  </div>

                  <div className="grid gap-3 md:grid-cols-3">
                    <label className="text-xs font-semibold">
                      Line Display Name
                      <input
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        value={serviceName}
                        onChange={(e) => setServiceName(e.target.value)}
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      Quantity
                      <input
                        type="number"
                        min="0"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        value={quantity}
                        onChange={(e) => setQuantity(Number(e.target.value))}
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      Unit
                      <input
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        value={unit}
                        onChange={(e) => setUnit(e.target.value)}
                      />
                    </label>
                  </div>

                  {isCounterOrExp ? (
                    <div className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3 md:grid-cols-2">
                      <label className="text-xs font-semibold">
                        Live Counter / Experience Pricing Model
                        <select
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                          value={pricingMode}
                          onChange={(e) => setPricingMode(e.target.value as LiveCounterPricingChoice)}
                        >
                          <option value="FIXED_SERVICE">Independent Fixed Service Charge</option>
                          <option value="PER_PERSON_GROUP">Per-Person Package Group (Dishes Included)</option>
                          <option value="INCLUDED_IN_PACKAGE">Included Within an Existing Package</option>
                          <option value="INDIVIDUAL_ITEMS">Individual Dish Pricing</option>
                          <option value="COMBINED_FOOD_AND_SERVICE">Combined Food &amp; Counter Service Pricing</option>
                        </select>
                      </label>

                      {(pricingMode === 'INCLUDED_IN_PACKAGE' || pricingMode === 'COMBINED_FOOD_AND_SERVICE') && (
                        <label className="text-xs font-semibold">
                          Existing Package Group {pricingMode === 'INCLUDED_IN_PACKAGE' ? '*' : '(Optional for Dishes)'}
                          <select
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                            value={packageGroupId}
                            onChange={(e) => setPackageGroupId(e.target.value)}
                          >
                            <option value="">
                              {pricingMode === 'INCLUDED_IN_PACKAGE' ? 'Select package…' : 'Price dishes individually'}
                            </option>
                            {packages.map((p) => (
                              <option key={p.pricingGroupId} value={p.pricingGroupId}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {pricingMode !== 'INCLUDED_IN_PACKAGE' && pricingMode !== 'INDIVIDUAL_ITEMS' && (
                        <label className="text-xs font-semibold">
                          Rate ₹ (Administrator-set per quote; default 0)
                          <input
                            type="number"
                            min="0"
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                            value={rate}
                            onChange={(e) => setRate(Number(e.target.value))}
                          />
                        </label>
                      )}
                    </div>
                  ) : (
                    <label className="block text-xs font-semibold">
                      Rate ₹ (Administrator-set per quote; default 0)
                      <input
                        type="number"
                        min="0"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm md:w-64"
                        value={rate}
                        onChange={(e) => setRate(Number(e.target.value))}
                      />
                    </label>
                  )}

                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="text-xs font-semibold">
                      Dimensions
                      <input
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                        value={dimensions}
                        onChange={(e) => setDimensions(e.target.value)}
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      Materials
                      <input
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                        value={materials}
                        onChange={(e) => setMaterials(e.target.value)}
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      Equipment
                      <input
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                        value={equipment}
                        onChange={(e) => setEquipment(e.target.value)}
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      Staffing
                      <input
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                        value={staffing}
                        onChange={(e) => setStaffing(e.target.value)}
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      Inclusions (one per line)
                      <textarea
                        rows={2}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                        value={inclusionsText}
                        onChange={(e) => setInclusionsText(e.target.value)}
                      />
                    </label>
                    <label className="text-xs font-semibold">
                      Exclusions (one per line)
                      <textarea
                        rows={2}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                        value={exclusionsText}
                        onChange={(e) => setExclusionsText(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800">
                        Additional Specifications ({customSpecs.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setCustomSpecs((s) => [...s, { label: '', value: '' }])}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold hover:bg-slate-100"
                      >
                        + Add Specification
                      </button>
                    </div>
                    {customSpecs.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Optional custom specification rows saved on the service or added for this quotation.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {customSpecs.map((sp, idx) => (
                          <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
                            <input
                              placeholder="Specification label"
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                              value={sp.label}
                              onChange={(e) =>
                                setCustomSpecs((rows) =>
                                  rows.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r)),
                                )
                              }
                            />
                            <input
                              placeholder="Specification details"
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                              value={sp.value}
                              onChange={(e) =>
                                setCustomSpecs((rows) =>
                                  rows.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                                )
                              }
                            />
                            <button
                              type="button"
                              onClick={() => setCustomSpecs((rows) => rows.filter((_, i) => i !== idx))}
                              className="rounded border border-rose-200 bg-white px-2 py-1 text-xs text-rose-700 hover:bg-rose-50"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {selected.kind === 'CATALOG' && selected.entry.source === 'DATABASE' && (
                    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">Service Reference Image</span>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                          <span>
                            {uploadingServiceImage
                              ? 'Uploading…'
                              : selected.entry.referenceAssetId
                                ? 'Replace Service Image'
                                : 'Upload Service Image'}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg"
                            disabled={uploadingServiceImage}
                            className="sr-only"
                            onChange={(e) => {
                              void handleUploadSelectedServiceImage(e.target.files?.[0] ?? null);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                      {selected.entry.referenceAssetId ? (
                        <div className="grid gap-3 sm:grid-cols-[128px_minmax(0,1fr)] items-center">
                          <div className="flex h-24 w-32 items-center justify-center overflow-hidden rounded border border-slate-200 bg-white">
                            <AuthorizedImage
                              apiPath={`/event-services/${selected.entry.id}/reference-image/content?v=${selected.entry.referenceAsset?.sha256 ?? ''}`}
                              alt={selected.entry.name}
                              className="max-h-24 w-auto object-contain"
                            />
                          </div>
                          <div className="space-y-1.5 text-xs">
                            <label className="flex items-center gap-2 font-semibold text-slate-800">
                              <input
                                type="checkbox"
                                checked={carryServiceImage}
                                onChange={(e) => setCarryServiceImage(e.target.checked)}
                              />
                              Carry this reference image into the new quotation
                            </label>
                            {carryServiceImage && (
                              <>
                                <label className="flex items-center gap-2 text-slate-700">
                                  <input
                                    type="checkbox"
                                    checked={carryImageCustomerVisible}
                                    onChange={(e) => setCarryImageCustomerVisible(e.target.checked)}
                                  />
                                  Visible to customer on quotation &amp; agreement PDF
                                </label>
                                <input
                                  type="text"
                                  maxLength={300}
                                  placeholder="Optional caption on quotation…"
                                  value={carryImageCaption}
                                  onChange={(e) => setCarryImageCaption(e.target.value)}
                                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                                />
                              </>
                            )}
                          </div>
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500">
                          No image uploaded for this reusable service yet. Upload PNG or JPG above to preview and carry it into quotations.
                        </p>
                      )}
                    </div>
                  )}

                  {isCounterOrExp && (
                    <div className="space-y-2">
                      <QuotationCatalogPicker
                        title={`Explicit Canonical Food & Beverage Selection (${selectedDishIds.length} selected)`}
                        catalog={foodCatalog}
                        foodOnly
                        selectedIds={selectedDishIds}
                        onToggle={(dish, checked) =>
                          setSelectedDishIds((ids) =>
                            checked ? [...new Set([...ids, dish.id])] : ids.filter((id) => id !== dish.id),
                          )
                        }
                      />
                    </div>
                  )}

                  <div className="flex justify-end gap-2 border-t pt-3">
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyToQuotation}
                      className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700"
                    >
                      Add to Quotation Draft
                    </button>
                  </div>
                </div>
              )}
            </main>
          </div>
        )}
      </div>
    </div>
  );
}
