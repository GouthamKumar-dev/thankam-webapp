import { BadRequestException } from '@nestjs/common';

export type PresentationSection = { id: string; parentId: string | null; title: string; description: string | null; sortOrder: number };
export type PresentationPlacement = { id: string; sectionId: string | null; presentationSortOrder: number | null };

/** Validates a complete proposed presentation, independent of the pricing graph. */
export function validatePresentation(sections: PresentationSection[], items: PresentationPlacement[]) {
  if (!Array.isArray(sections) || sections.length > 500 || !Array.isArray(items) || items.length > 5000) throw new BadRequestException('Presentation exceeds supported limits');
  const byId = new Map<string, PresentationSection>();
  for (const section of sections) {
    if (typeof section.id !== 'string' || !section.id.trim() || section.id.length > 128 || byId.has(section.id)) throw new BadRequestException('Invalid or duplicate section identifier');
    if (typeof section.title !== 'string' || !section.title.trim() || section.title.length > 200) throw new BadRequestException('Section title must contain 1–200 characters');
    if (section.description != null && (typeof section.description !== 'string' || section.description.length > 5000)) throw new BadRequestException('Section description exceeds supported length');
    if (!Number.isSafeInteger(section.sortOrder) || section.sortOrder < 0 || section.sortOrder > 2147483647) throw new BadRequestException('Invalid section order');
    byId.set(section.id, section);
  }
  for (const section of sections) if (section.parentId != null) {
    const parent = byId.get(section.parentId);
    if (!parent || parent.id === section.id || parent.parentId != null) throw new BadRequestException('Invalid section parent or nesting depth');
  }
  const itemIds = new Set<string>();
  for (const item of items) {
    if (typeof item.id !== 'string' || !item.id || itemIds.has(item.id)) throw new BadRequestException('Invalid or duplicate quotation line identifier');
    itemIds.add(item.id);
    if (item.sectionId != null && !byId.has(item.sectionId)) throw new BadRequestException('Quotation line references an unknown section');
    if (item.presentationSortOrder != null && (!Number.isSafeInteger(item.presentationSortOrder) || item.presentationSortOrder < 0 || item.presentationSortOrder > 2147483647)) throw new BadRequestException('Invalid presentation item order');
  }
  return { sections: [...sections].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)), items: [...items] };
}
