import { apiClient } from '@/services/api-client';
import { PaginatedResponse } from '@/types/api';

export type ItemRow = {
  id: string;
  name: string;
  description?: string;
  unit?: string;
  isActive?: boolean;
  categoryPath?: string;
  isFoodBranch?: boolean;
  category: { id: string; name: string };
  aliases?: Array<{ id: string; alias: string; normalizedAlias: string }>;
  secondaryCategories?: Array<{ id: string; categoryId: string; category: { id: string; name: string; parentId?: string | null } }>;
};

export type ItemPayload = {
  name: string;
  description?: string;
  unit?: string;
  categoryId?: string;
  imageUrl?: string;
  isActive?: boolean;
};

export const itemsService = {
  async addAlias(id: string, alias: string) { const { data } = await apiClient.post(`/items/${id}/aliases`, { alias }); return data; },
  async removeAlias(id: string, aliasId: string) { const { data } = await apiClient.delete(`/items/${id}/aliases/${aliasId}`); return data; },
  async addSecondaryCategory(id: string, categoryId: string) {
    const { data } = await apiClient.post(`/items/${id}/secondary-categories`, { categoryId });
    return data;
  },
  async removeSecondaryCategory(id: string, categoryId: string) {
    const { data } = await apiClient.delete(`/items/${id}/secondary-categories/${categoryId}`);
    return data;
  },
  async list(page = 1, limit = 50, search?: string, category?: string) {
    const { data } = await apiClient.get<PaginatedResponse<ItemRow>>('/items', {
      params: { page, limit, search: search || undefined, category: category || undefined },
    });
    return data;
  },

  async search(query: string, category?: string, limit = 50) {
    const { data } = await apiClient.get<PaginatedResponse<ItemRow>>('/items', {
      params: { search: query, category: category || undefined, limit },
    });
    return data.data;
  },

  async create(payload: ItemPayload) {
    const { data } = await apiClient.post('/items', payload);
    return data;
  },

  async update(id: string, payload: Partial<ItemPayload>) {
    const { data } = await apiClient.patch(`/items/${id}`, payload);
    return data;
  },

  async remove(id: string) {
    const { data } = await apiClient.delete(`/items/${id}`);
    return data;
  },
};
