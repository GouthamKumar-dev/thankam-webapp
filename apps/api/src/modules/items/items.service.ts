import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { toSkipTake } from '../../common/dto/pagination.util';
import { deleteUploadedFile } from '../../common/utils/upload-path.util';
import { ItemQueryDto } from './dto/item-query.dto';
import { CreateItemDto } from './dto/create-item.dto';
import { UpdateItemDto } from './dto/update-item.dto';
import { normalizeItemSearch } from './item-name-normalization';

@Injectable()
export class ItemsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateItemDto) {
    const category = await this.prisma.category.findUnique({
      where: { id: dto.categoryId },
      include: { children: { select: { id: true } } },
    });

    if (!category) {
      throw new NotFoundException('Category not found');
    }

    if (category.children.length > 0) {
      throw new BadRequestException(
        'Cannot add item to category containing subcategories',
      );
    }

    return this.prisma.item.create({
      data: {
        name: dto.name,
        description: dto.description,
        unit: dto.unit,
        imageUrl: dto.imageUrl,
        categoryId: dto.categoryId,
      },
      include: {
        category: true,
      },
    });
  }

  async findAll(query: ItemQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const { skip, take } = toSkipTake(page, limit);

    const term = (query.search ?? query.q ?? '').trim();
    const category = (query.category ?? '').trim();
    const categoryId = query.categoryId?.trim();

    const where: Prisma.ItemWhereInput = {
      isActive: true,
    };
    const andClauses: Prisma.ItemWhereInput[] = [];

    if (term) {
      const normalized = normalizeItemSearch(term);
      const nameMatches = normalized ? await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT "id" FROM "Item" WHERE trim(regexp_replace(lower(normalize("name", NFKC)), '[^[:alnum:]]+', ' ', 'g')) LIKE ${'%' + normalized + '%'}`) : [];
      andClauses.push({
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { description: { contains: term, mode: 'insensitive' } },
          { category: { name: { contains: term, mode: 'insensitive' } } },
          { secondaryCategories: { some: { category: { name: { contains: term, mode: 'insensitive' } } } } },
          ...(normalized ? [{ id: { in: nameMatches.map(row => row.id) } }, { aliases: { some: { normalizedAlias: { contains: normalized } } } }] : []),
        ],
      });
    }

    if (categoryId) {
      andClauses.push({
        OR: [
          { categoryId },
          { secondaryCategories: { some: { categoryId } } },
        ],
      });
    } else if (category && category !== 'All Categories') {
      andClauses.push({
        OR: [
          { category: { name: { equals: category, mode: 'insensitive' } } },
          { secondaryCategories: { some: { category: { name: { equals: category, mode: 'insensitive' } } } } },
        ],
      });
    }

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const hasCategoryFindMany = typeof (this.prisma as any)?.category?.findMany === 'function';
    const [rows, total, allCats] = await this.prisma.$transaction([
      this.prisma.item.findMany({
        where,
        skip,
        take,
        include: {
          category: true,
          aliases: { orderBy: { alias: 'asc' } },
          secondaryCategories: {
            include: { category: { select: { id: true, name: true, parentId: true } } },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          },
        },
        orderBy: [{ name: 'asc' }, { createdAt: 'desc' }],
      }),
      this.prisma.item.count({ where }),
      ...(hasCategoryFindMany
        ? [
            this.prisma.category.findMany({
              select: { id: true, name: true, parentId: true },
            }),
          ]
        : []),
    ]);

    const catById = new Map((allCats ?? []).map((c: any) => [c.id, c]));
    const resolveAncestry = (rowCategoryId: string, fallbackCat?: { name: string } | null) => {
      const names: string[] = [];
      const visited = new Set<string>();
      let cur: any = catById.get(rowCategoryId);
      while (cur && !visited.has(cur.id)) {
        visited.add(cur.id);
        names.unshift(cur.name);
        cur = cur.parentId ? catById.get(cur.parentId) : undefined;
      }
      if (names.length === 0 && fallbackCat?.name) {
        names.push(fallbackCat.name);
      }
      return {
        categoryPath: names.join(' > '),
        isFoodBranch: names[0] === 'Food',
      };
    };

    return {
      data: rows.map((row) => ({
        ...row,
        ...resolveAncestry(row.categoryId, row.category),
      })),
      meta: { page, limit, total },
    };
  }

  async findOne(id: string) {
    const item = await this.prisma.item.findUnique({
      where: { id },
      include: {
        category: true,
        aliases: { orderBy: { alias: 'asc' } },
        secondaryCategories: {
          include: { category: { select: { id: true, name: true, parentId: true } } },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });

    if (!item) {
      throw new NotFoundException('Item not found');
    }

    return item;
  }

  async update(id: string, dto: UpdateItemDto) {
    const existing = await this.prisma.item.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Item not found');
    }

    if (dto.name !== undefined && (!normalizeItemSearch(dto.name) || dto.name.trim().length > 160)) throw new BadRequestException('Item name must contain letters or numbers and be at most 160 characters');
    const dataToUpdate: Prisma.ItemUpdateInput = {
      ...dto,
      name: dto.name?.trim(),
      imageUrl: dto.imageUrl === '' ? null : dto.imageUrl,
    };

    const updated = await this.prisma.$transaction(async tx => {
      const current = await tx.item.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Item not found');
      const nextName = dto.name?.trim();
      if (nextName && nextName !== current.name) {
        const oldNormalized = normalizeItemSearch(current.name), nextNormalized = normalizeItemSearch(nextName);
        const siblings = await tx.item.findMany({ where: { categoryId: current.categoryId, id: { not: id } }, select: { name: true } });
        if (siblings.some(item => normalizeItemSearch(item.name) === nextNormalized)) throw new ConflictException('A similar item name already exists in this category; review the conflict before renaming');
        await tx.itemAlias.deleteMany({ where: { itemId: id, normalizedAlias: nextNormalized } });
        if (oldNormalized && oldNormalized !== nextNormalized) await tx.itemAlias.createMany({ data: [{ itemId: id, alias: current.name, normalizedAlias: oldNormalized }], skipDuplicates: true });
      }
      return tx.item.update({ where: { id, name: current.name }, data: dataToUpdate, include: { category: true, aliases: { orderBy: { alias: 'asc' } } } });
    }).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('An item with that name already exists in this category');
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new ConflictException('Item changed; reload before saving');
      throw error;
    });

    if (
      existing.imageUrl &&
      dto.imageUrl !== undefined &&
      dto.imageUrl !== existing.imageUrl
    ) {
      const inUse = await this.prisma.item.count({
        where: { id: { not: id }, imageUrl: existing.imageUrl },
      });
      if (inUse === 0) {
        await deleteUploadedFile(existing.imageUrl);
      }
    }

    return updated;
  }

  async addAlias(id: string, alias: string) {
    const clean = alias.trim(); const normalizedAlias = normalizeItemSearch(clean);
    if (!normalizedAlias || clean.length > 160) throw new BadRequestException('Alias must contain letters or numbers and be at most 160 characters');
    return this.prisma.$transaction(async tx => {
      const item = await tx.item.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      if (normalizeItemSearch(item.name) === normalizedAlias) throw new BadRequestException('Alias matches the current item name');
      if (await tx.itemAlias.findUnique({ where: { itemId_normalizedAlias: { itemId: id, normalizedAlias } } })) throw new ConflictException('This alias already exists for this item');
      return tx.itemAlias.create({ data: { itemId: id, alias: clean, normalizedAlias } });
    }).catch(error => { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('This alias already exists for this item'); throw error; });
  }

  async removeAlias(id: string, aliasId: string) {
    const result = await this.prisma.itemAlias.deleteMany({ where: { id: aliasId, itemId: id } });
    if (!result.count) throw new NotFoundException('Alias not found');
    return { message: 'Alias removed' };
  }

  async addSecondaryCategory(id: string, categoryId: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.item.findUnique({
        where: { id },
        select: { id: true, categoryId: true, isActive: true },
      });
      if (!item) throw new NotFoundException('Item not found');
      if (item.categoryId === categoryId) {
        throw new BadRequestException('Secondary category cannot be the same as primary category');
      }

      const categories = await tx.category.findMany({
        select: { id: true, name: true, parentId: true, _count: { select: { children: true } } },
      });
      const catById = new Map(categories.map((c) => [c.id, c]));
      const target = catById.get(categoryId);
      if (!target) throw new NotFoundException('Secondary category not found');
      if (target._count.children > 0) {
        throw new BadRequestException('Cannot assign secondary visibility to a category containing subcategories');
      }

      const isFoodCat = (cid: string): boolean => {
        let cur = catById.get(cid);
        while (cur) {
          if (cur.name === 'Food') return true;
          cur = cur.parentId ? catById.get(cur.parentId) : undefined;
        }
        return false;
      };
      if (isFoodCat(item.categoryId) !== isFoodCat(categoryId)) {
        throw new BadRequestException('Secondary category visibility cannot cross between Food and non-Food branches');
      }

      const existing = await tx.itemCategoryVisibility.findUnique({
        where: { itemId_categoryId: { itemId: id, categoryId } },
      });
      if (existing) {
        throw new ConflictException('Secondary category visibility already exists for this item');
      }

      return tx.itemCategoryVisibility.create({
        data: { itemId: id, categoryId },
        include: { category: { select: { id: true, name: true, parentId: true } } },
      });
    });
  }

  async removeSecondaryCategory(id: string, categoryId: string) {
    const result = await this.prisma.itemCategoryVisibility.deleteMany({
      where: { itemId: id, categoryId },
    });
    if (!result.count) throw new NotFoundException('Secondary category assignment not found');
    return { message: 'Secondary category visibility removed' };
  }

  async remove(id: string) {
    const existing = await this.prisma.item.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Item not found');
    }

    await this.prisma.item.delete({ where: { id } });

    if (existing.imageUrl) {
      const inUse = await this.prisma.item.count({
        where: { id: { not: id }, imageUrl: existing.imageUrl },
      });
      if (inUse === 0) {
        await deleteUploadedFile(existing.imageUrl);
      }
    }

    return { message: 'Item deleted' };
  }
}
