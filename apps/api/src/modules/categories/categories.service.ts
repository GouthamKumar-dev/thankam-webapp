import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { deleteUploadedFile } from '../../common/utils/upload-path.util';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateCategoryDto) {
    if (dto.parentId) {
      const parent = await this.prisma.category.findUnique({
        where: { id: dto.parentId },
        include: {
          items: { select: { id: true } },
          secondaryItems: { select: { id: true } },
        },
      });

      if (!parent) {
        throw new NotFoundException('Parent category not found');
      }

      if (parent.items.length > 0 || parent.secondaryItems.length > 0) {
        throw new BadRequestException(
          'Cannot add subcategory. Parent category already contains items.',
        );
      }
    }

    return this.prisma.category.create({
      data: {
        name: dto.name,
        description: dto.description,
        imageUrl: dto.imageUrl,
        parentId: dto.parentId,
      },
    });
  }

  async findTree(includeInactive = false) {
    const categories = await this.prisma.category.findMany({
      include: {
        items: {
          ...(includeInactive ? {} : { where: { isActive: true } }),
          include: {
            aliases: { select: { alias: true, normalizedAlias: true } },
            secondaryCategories: {
              include: { category: { select: { id: true, name: true } } },
            },
          },
        },
        secondaryItems: {
          ...(includeInactive ? {} : { where: { item: { isActive: true } } }),
          include: {
            item: {
              include: {
                category: { select: { id: true, name: true } },
                aliases: { select: { alias: true, normalizedAlias: true } },
                secondaryCategories: {
                  include: { category: { select: { id: true, name: true } } },
                },
              },
            },
          },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const byParent = new Map<string | null, typeof categories>();
    for (const category of categories) {
      const key = category.parentId ?? null;
      if (!byParent.has(key)) {
        byParent.set(key, []);
      }
      byParent.get(key)?.push(category);
    }

    const build = (parentId: string | null): any[] => {
      const nodes = byParent.get(parentId) ?? [];
      return nodes.map((node) => {
        const mergedItems: any[] = [];
        const seen = new Set<string>();
        for (const it of node.items ?? []) {
          if (!includeInactive && it.isActive === false) continue;
          seen.add(it.id);
          mergedItems.push({
            ...it,
            primaryCategoryId: it.categoryId,
            isSecondaryVisibility: false,
          });
        }
        for (const link of node.secondaryItems ?? []) {
          if (link.item && (includeInactive || link.item.isActive !== false) && !seen.has(link.item.id)) {
            seen.add(link.item.id);
            mergedItems.push({
              ...link.item,
              primaryCategoryId: link.item.categoryId,
              primaryCategoryName: link.item.category?.name ?? '',
              isSecondaryVisibility: true,
            });
          }
        }
        const { secondaryItems: _sec, ...rest } = node as any;
        return {
          ...rest,
          items: mergedItems,
          children: build(node.id),
        };
      });
    };

    return build(null);
  }

  async findPublicTree() {
    const EXCLUDED_NON_FOOD_CATEGORIES = [
      'Stage Decoration',
      'Seating & Furniture',
      'Audio & Visual',
      'Hospitality & Service',
      'Photography & Media',
    ];

    const categories = await this.prisma.category.findMany({
      where: {
        name: { notIn: EXCLUDED_NON_FOOD_CATEGORIES },
      },
      include: {
        items: {
          where: { isActive: true },
          include: {
            aliases: { select: { alias: true, normalizedAlias: true } },
            secondaryCategories: {
              include: { category: { select: { id: true, name: true } } },
            },
          },
          orderBy: [{ createdAt: 'asc' }],
        },
        secondaryItems: {
          where: { item: { isActive: true } },
          include: {
            item: {
              include: {
                category: { select: { id: true, name: true } },
                aliases: { select: { alias: true, normalizedAlias: true } },
                secondaryCategories: {
                  include: { category: { select: { id: true, name: true } } },
                },
              },
            },
          },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const catById = new Map(categories.map((c) => [c.id, c]));
    const isUnderFoodRoot = (catId: string): boolean => {
      let cur = catById.get(catId);
      while (cur) {
        if (cur.name === 'Food') return true;
        if (EXCLUDED_NON_FOOD_CATEGORIES.includes(cur.name)) return false;
        cur = cur.parentId ? catById.get(cur.parentId) : undefined;
      }
      return false;
    };

    const byParent = new Map<string | null, typeof categories>();
    for (const category of categories) {
      if (EXCLUDED_NON_FOOD_CATEGORIES.includes(category.name)) continue;
      const key = category.parentId ?? null;
      if (!byParent.has(key)) {
        byParent.set(key, []);
      }
      byParent.get(key)?.push(category);
    }

    const build = (parentId: string | null): any[] => {
      const nodes = byParent.get(parentId) ?? [];
      return nodes
        .filter((node) => !EXCLUDED_NON_FOOD_CATEGORIES.includes(node.name))
        .map((node) => {
          const mergedItems: any[] = [];
          const seen = new Set<string>();
          for (const it of node.items ?? []) {
            seen.add(it.id);
            mergedItems.push({
              ...it,
              primaryCategoryId: it.categoryId,
              isSecondaryVisibility: false,
            });
          }
          for (const link of node.secondaryItems ?? []) {
            if (
              link.item &&
              link.item.isActive &&
              isUnderFoodRoot(link.item.categoryId) &&
              !seen.has(link.item.id)
            ) {
              seen.add(link.item.id);
              mergedItems.push({
                ...link.item,
                primaryCategoryId: link.item.categoryId,
                primaryCategoryName: link.item.category?.name ?? '',
                isSecondaryVisibility: true,
              });
            }
          }
          const children = build(node.id);
          const { secondaryItems: _sec, ...rest } = node as any;
          return {
            ...rest,
            items: mergedItems,
            children,
          };
        })
        .filter((node) => node.items.length > 0 || node.children.length > 0);
    };

    return build(null);
  }

  async findOne(id: string) {
    const category = await this.prisma.category.findUnique({
      where: { id },
      include: {
        children: true,
        items: true,
      },
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    return category;
  }

  async update(id: string, dto: UpdateCategoryDto) {
    const existing = await this.prisma.category.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Category not found');
    }

    const dataToUpdate: Prisma.CategoryUpdateInput = {
      ...dto,
      imageUrl: dto.imageUrl === '' ? null : dto.imageUrl,
    };

    const updated = await this.prisma.category.update({
      where: { id },
      data: dataToUpdate,
    });

    if (
      existing.imageUrl &&
      dto.imageUrl !== undefined &&
      dto.imageUrl !== existing.imageUrl
    ) {
      const inUse = await this.prisma.category.count({
        where: { id: { not: id }, imageUrl: existing.imageUrl },
      });
      if (inUse === 0) {
        await deleteUploadedFile(existing.imageUrl);
      }
    }

    return updated;
  }

  async remove(id: string) {
    const category = await this.prisma.category.findUnique({
      where: { id },
      include: {
        children: { select: { id: true } },
        items: { select: { id: true } },
        secondaryItems: { select: { id: true } },
      },
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    if (category.children.length > 0 || category.items.length > 0 || category.secondaryItems.length > 0) {
      throw new BadRequestException(
        'Cannot delete category with subcategories, items, or secondary-visible items',
      );
    }

    await this.prisma.category.delete({ where: { id } });

    if (category.imageUrl) {
      const inUse = await this.prisma.category.count({
        where: { id: { not: id }, imageUrl: category.imageUrl },
      });
      if (inUse === 0) {
        await deleteUploadedFile(category.imageUrl);
      }
    }

    return { message: 'Category deleted' };
  }

  private async ensureExists(id: string) {
    const exists = await this.prisma.category.findUnique({ where: { id } });
    if (!exists) {
      throw new NotFoundException('Category not found');
    }
  }
}
