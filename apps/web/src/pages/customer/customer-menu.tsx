import * as Dialog from '@radix-ui/react-dialog';
import { ArrowRight, Check, ChevronDown, Plus, Search, ShoppingBag, SlidersHorizontal, Trash2, UtensilsCrossed, X } from 'lucide-react';
import { useState } from 'react';
import { Skeleton } from '@/components/common/skeleton';
import { toMediaUrl } from '@/utils/media-url';
import { CustomerEmpty } from './customer-layout';

export type CatalogItem = {
  id: string;
  name: string;
  aliases?: Array<{ alias: string; normalizedAlias: string }>;
  unit?: string;
  imageUrl?: string;
  topCategory: string;
  subCategory: string;
  leafCategory: string;
  categoryPath: string;
};

export type DietaryFilter = 'ALL' | 'VEG' | 'NON_VEG';

const dietFilters: { value: DietaryFilter; label: string; accessibleLabel: string }[] = [
  { value: 'ALL', label: 'All diets', accessibleLabel: 'All diets' },
  { value: 'VEG', label: 'Veg', accessibleLabel: 'Vegetarian' },
  { value: 'NON_VEG', label: 'Non-veg', accessibleLabel: 'Non-vegetarian' },
];

const menuLabels: Record<string, string> = {
  GENERAL: 'General feast',
  SADYA: 'Traditional Sadya',
};

export function VegNonVegIcon({ isVeg, size = 14 }: { isVeg: boolean; size?: number }) {
  return (
    <span
      className={`customer-diet-marker ${isVeg ? 'customer-diet-veg' : 'customer-diet-nonveg'}`}
      role="img"
      aria-label={isVeg ? 'Vegetarian' : 'Non-vegetarian'}
      style={{ width: size, height: size }}
    />
  );
}

type CustomerMenuProps = {
  dishes: CatalogItem[];
  selectedQty: Record<string, number>;
  loading: boolean;
  menuTypes: string[];
  activeMenu: string;
  onMenuChange: (menu: string) => void;
  courses: string[];
  activeCourse: string;
  onCourseChange: (course: string) => void;
  diet: DietaryFilter;
  onDietChange: (diet: DietaryFilter) => void;
  search: string;
  onSearchChange: (search: string) => void;
  onToggleDish: (dish: CatalogItem) => void;
  describeDish: (dish: CatalogItem) => string | undefined;
  isVegetarian: (dish: CatalogItem) => boolean;
};

export function CustomerMenu({
  dishes, selectedQty, loading, menuTypes, activeMenu, onMenuChange, courses, activeCourse, onCourseChange,
  diet, onDietChange, search, onSearchChange, onToggleDish, describeDish, isVegetarian,
}: CustomerMenuProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draftDiet, setDraftDiet] = useState<DietaryFilter>(diet);
  const [draftCourse, setDraftCourse] = useState(activeCourse);
  const activeFilterCount = Number(diet !== 'ALL') + Number(Boolean(activeCourse));
  const activeDietLabel = dietFilters.find((filter) => filter.value === diet)?.accessibleLabel;
  const activeCourseLabel = activeCourse === 'SADYA' ? 'Sadya' : activeCourse;

  return (
    <section id="customer-menu" className="customer-menu" aria-labelledby="customer-menu-heading">
      <div className="customer-menu-heading">
        <h1 id="customer-menu-heading">Explore the menu</h1>
        <p>Select dishes to build your catering request.</p>
      </div>
      <Dialog.Root
        open={filtersOpen}
        onOpenChange={(open) => {
          if (open) {
            setDraftDiet(diet);
            setDraftCourse(activeCourse);
          }
          setFiltersOpen(open);
        }}
      >
        <div className="customer-menu-search">
          <div className="customer-dish-search" role="search">
            <Search size={16} aria-hidden="true" />
            <input type="search" aria-label="Search dishes" placeholder="Search dishes" value={search} onChange={(event) => onSearchChange(event.target.value)} />
          </div>
          <Dialog.Trigger asChild>
            <button
              type="button"
              className="customer-button customer-button-secondary customer-filter-trigger"
              data-active={activeFilterCount > 0}
              aria-label={activeFilterCount > 0 ? `Filters, ${activeFilterCount} active` : 'Filters'}
            >
              <SlidersHorizontal size={15} aria-hidden="true" />
              Filters
              {activeFilterCount > 0 && <span className="customer-filter-badge" aria-hidden="true">{activeFilterCount}</span>}
            </button>
          </Dialog.Trigger>
        </div>

        <Dialog.Portal>
          <Dialog.Overlay className="customer-filter-overlay" />
          <Dialog.Content className="customer-filter-dialog" aria-describedby={undefined}>
            <div className="customer-filter-dialog-header">
              <Dialog.Title>Filter dishes</Dialog.Title>
              <Dialog.Close asChild>
                <button type="button" className="customer-icon-button" aria-label="Close filters">
                  <X size={17} aria-hidden="true" />
                </button>
              </Dialog.Close>
            </div>

            <div className="customer-filter-dialog-body">
              <div className="customer-menu-filter-group" role="group" aria-labelledby="customer-menu-diet-label">
                <span id="customer-menu-diet-label" className="customer-menu-filter-label">Diet</span>
                <div className="customer-filter-segments">
                  {dietFilters.map(({ value, label, accessibleLabel }) => (
                    <button
                      key={value}
                      type="button"
                      className="customer-filter-option"
                      aria-label={accessibleLabel}
                      aria-pressed={draftDiet === value}
                      onClick={() => setDraftDiet(value)}
                    >
                      {value !== 'ALL' && <span aria-hidden="true"><VegNonVegIcon isVeg={value === 'VEG'} size={12} /></span>}
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {courses.length > 0 && (
                <div className="customer-menu-filter-group">
                  <label htmlFor="customer-menu-course" className="customer-menu-filter-label">Course</label>
                  <div className="customer-course-select">
                    <select id="customer-menu-course" value={draftCourse} onChange={(event) => setDraftCourse(event.target.value)}>
                      <option value="">All courses</option>
                      {courses.map((course) => (
                        <option key={course} value={course}>{course === 'SADYA' ? 'Sadya' : course}</option>
                      ))}
                    </select>
                    <ChevronDown size={16} aria-hidden="true" />
                  </div>
                </div>
              )}
            </div>

            <div className="customer-filter-dialog-footer">
              <button
                type="button"
                className="customer-button customer-button-secondary"
                disabled={draftDiet === 'ALL' && !draftCourse}
                onClick={() => {
                  setDraftDiet('ALL');
                  setDraftCourse('');
                }}
              >
                Reset
              </button>
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="customer-button customer-button-primary"
                  onClick={() => {
                    onDietChange(draftDiet);
                    onCourseChange(draftCourse);
                  }}
                >
                  Apply filters
                </button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="customer-menu-content">
        {menuTypes.length > 0 && (
          <div className="customer-menu-filter-group customer-menu-type-selector" role="group" aria-labelledby="customer-menu-type-label">
            <span id="customer-menu-type-label" className="customer-menu-filter-label">Menu type</span>
            <div className="customer-filter-segments">
              {menuTypes.map((menu) => (
                <button key={menu} type="button" className="customer-filter-option" aria-pressed={activeMenu === menu} onClick={() => onMenuChange(menu)}>
                  {menuLabels[menu.toUpperCase()] ?? menu}
                </button>
              ))}
            </div>
          </div>
        )}
        {activeFilterCount > 0 && (
          <ul className="customer-active-filters" aria-label="Active filters">
            {diet !== 'ALL' && (
              <li>
                <button type="button" className="customer-filter" aria-label={`Remove ${activeDietLabel} filter`} onClick={() => onDietChange('ALL')}>
                  {activeDietLabel} <X size={13} aria-hidden="true" />
                </button>
              </li>
            )}
            {activeCourse && (
              <li>
                <button type="button" className="customer-filter" aria-label={`Remove ${activeCourseLabel} course filter`} onClick={() => onCourseChange('')}>
                  {activeCourseLabel} <X size={13} aria-hidden="true" />
                </button>
              </li>
            )}
          </ul>
        )}

        {loading ? (
          <div className="customer-dishes" aria-label="Loading menu" aria-busy="true">
            {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-32 rounded-2xl" />)}
          </div>
        ) : dishes.length === 0 ? (
          <CustomerEmpty icon={UtensilsCrossed} title="No matching dishes" description="Try a different search or clear your menu filters.">
            <button
              type="button"
              className="customer-button customer-button-secondary"
              onClick={() => {
                onSearchChange('');
                onDietChange('ALL');
                onCourseChange('');
              }}
            >
              Clear filters
            </button>
          </CustomerEmpty>
        ) : (
          <>
            <p className="customer-menu-results" role="status">{dishes.length} {dishes.length === 1 ? 'dish' : 'dishes'}</p>
            <div className="customer-dishes">
              {dishes.map((dish) => {
                const selected = Boolean(selectedQty[dish.id]);
                const description = describeDish(dish);
                return (
                  <article key={dish.id} className="customer-dish" data-selected={selected}>
                    <div className="customer-dish-info">
                      <div className="customer-dish-category">
                        <VegNonVegIcon isVeg={isVegetarian(dish)} size={12} />
                        <span>{dish.leafCategory}</span>
                      </div>
                      <h3>{dish.name}</h3>
                      {description && <p className="line-clamp-3">{description}</p>}
                    </div>
                    <div className="customer-dish-media">
                      <div className="customer-dish-image">
                        <UtensilsCrossed size={21} aria-hidden="true" />
                        {dish.imageUrl && (
                          <img src={toMediaUrl(dish.imageUrl)} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />
                        )}
                      </div>
                      <button
                        type="button"
                        className={`customer-button customer-dish-toggle ${selected ? 'customer-button-primary' : 'customer-button-secondary'}`}
                        aria-pressed={selected}
                        aria-label={dish.name + ' in your menu'}
                        onClick={() => onToggleDish(dish)}
                      >
                        {selected ? <Check size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
                        {selected ? 'Added' : 'Add'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

type CustomerMenuSummaryProps = {
  dishes: CatalogItem[];
  onRemove: (id: string) => void;
  onClear: () => void;
  onReview: () => void;
  showMobile: boolean;
};

export function CustomerMenuSummary({ dishes, onRemove, onClear, onReview, showMobile }: CustomerMenuSummaryProps) {
  const selection = dishes.length + (dishes.length === 1 ? ' dish selected' : ' dishes selected');
  return (
    <>
      <aside className="customer-cart" aria-labelledby="customer-cart-title">
        <div className="customer-cart-heading">
          <ShoppingBag size={22} aria-hidden="true" className="text-[#f1d18a]" />
          <div>
            <h2 id="customer-cart-title">Your menu</h2>
            <p aria-live="polite">{selection}</p>
          </div>
        </div>
        <div className="customer-cart-body">
          {dishes.length === 0 ? (
            <div className="customer-cart-empty">
              <strong>Your menu is empty</strong>
              <p>Add dishes to start. You’ll provide the event date, venue, and guest count when you request a quote.</p>
            </div>
          ) : (
            <>
              <ul className="customer-cart-list">
                {dishes.map((dish) => (
                  <li key={dish.id}>
                    <span>{dish.name}</span>
                    <button type="button" aria-label={'Remove ' + dish.name} onClick={() => onRemove(dish.id)}>
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="customer-button customer-button-primary w-full" onClick={onReview}>
                Review menu <ArrowRight size={15} aria-hidden="true" />
              </button>
              <button type="button" className="customer-cart-clear mt-3" onClick={onClear}>Clear menu</button>
            </>
          )}
        </div>
      </aside>
      {dishes.length > 0 && (
        <aside className="customer-cart-mobile" aria-label="Selected dishes" hidden={!showMobile}>
          <div className="customer-cart-mobile-inner">
            <div className="customer-cart-mobile-summary">
              <span className="customer-cart-mobile-icon"><ShoppingBag size={19} aria-hidden="true" /></span>
              <div>
                <p className="customer-cart-mobile-title">Your menu</p>
                <p className="customer-cart-mobile-count" aria-live="polite">{selection}</p>
              </div>
            </div>
            <button type="button" className="customer-button customer-button-primary" aria-haspopup="dialog" onClick={onReview}>
              Review menu <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
