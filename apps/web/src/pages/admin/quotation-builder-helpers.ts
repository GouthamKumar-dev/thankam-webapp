import { normalizeItemSearch } from '../../utils/item-search.ts';
export type SearchableDish = {
  id: string;
  name: string;
  categoryName: string;
  secondaryCategoryNames?: string[];
  isActive?: boolean;
  isFood?: boolean;
  aliases?: Array<{ alias: string; normalizedAlias: string }>;
};

/**
 * Searches the in-memory catalog while enforcing canonical active item identity deduplication
 * across primary and secondary category visibility paths (and Food-only restriction when requested).
 */
export function filterQuotationCatalog<T extends SearchableDish>(
  catalog: T[],
  search: string,
  category: string,
  foodOnly = false,
): T[] {
  const query = normalizeItemSearch(search);
  const matched = catalog.filter((dish) => {
    if (dish.isActive === false) return false;
    if (foodOnly && dish.isFood === false) return false;
    const categoryNames = [dish.categoryName, ...(dish.secondaryCategoryNames ?? [])].filter(Boolean);
    const matchesCategory = !category || categoryNames.includes(category);
    if (!matchesCategory) return false;
    if (!query) return true;
    const categoryText = categoryNames.join(' ');
    return (
      normalizeItemSearch(`${dish.name} ${categoryText}`).includes(query) ||
      (dish.aliases ?? []).some((alias) => alias.normalizedAlias.includes(query))
    );
  });
  const seen = new Set<string>();
  return matched.filter((dish) => {
    if (seen.has(dish.id)) return false;
    seen.add(dish.id);
    return true;
  });
}

export function duplicateQuotationGroup<T extends { id: string; name: string; order: number; dishes: Array<object> }>(group: T, id: string, order: number): T {
  return { ...group, id, name: `${group.name} (copy)`, order, dishes: group.dishes.map(dish => ({ ...dish })) };
}

export const hundredths = (value: number): bigint => {
  if (!Number.isFinite(value) || value < 0 || value >= 1e12) return 0n;
  const [whole, fraction] = value.toFixed(2).split('.');
  return BigInt(whole) * 100n + BigInt(fraction);
};
export const roundRatio = (value: bigint, divisor: bigint) => (value + divisor / 2n) / divisor;
