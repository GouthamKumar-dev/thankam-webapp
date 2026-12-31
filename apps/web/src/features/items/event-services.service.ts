import { apiClient } from '@/services/api-client';

export type EventServiceCatalogCategory =
  | 'STAGE_AND_BACKDROP'
  | 'DECORATION_AND_FLORAL'
  | 'LIGHTING_AND_SOUND'
  | 'INFRASTRUCTURE_AND_VENUE'
  | 'LIVE_FOOD_COUNTER'
  | 'CUSTOM_SERVICE';

export type EventServiceCatalogKind =
  | 'EVENT_SERVICE'
  | 'LIVE_COUNTER'
  | 'CUSTOM_EXPERIENCE';

export type EventServiceCategoryMeta = {
  key: EventServiceCatalogCategory;
  label: string;
  description: string;
  sortOrder: number;
};

export type EventServiceCatalogEntry = {
  id: string;
  code?: string | null;
  source: 'DATABASE' | 'CURATED_PROPOSAL';
  name: string;
  category: EventServiceCatalogCategory;
  serviceKind: EventServiceCatalogKind;
  description?: string | null;
  defaultUnit?: string | null;
  counterType?: string | null;
  preparationMethod?: string | null;
  equipmentSummary?: string | null;
  staffingSummary?: string | null;
  dimensions?: string | null;
  materials?: string | null;
  defaultSpecifications: Array<{ label: string; value: string }>;
  defaultInclusions: string[];
  defaultExclusions: string[];
  linkedFoodItemIds: string[];
  recommendedFoodCategories?: string[];
  referenceAssetId?: string | null;
  referenceAsset?: {
    id: string;
    sha256: string;
    mimeType: string;
    width: number;
    height: number;
    byteSize: number;
  } | null;
  isProposalOnly: boolean;
  isActive: boolean;
};

export type LegacyNonFoodCatalogEntry = {
  id: string;
  source: 'LEGACY_NON_FOOD_ITEM';
  name: string;
  category: EventServiceCatalogCategory;
  categoryPath: string;
  defaultUnit: string;
  description?: string | null;
  imageUrl?: string | null;
  aliases?: Array<{ alias: string; normalizedAlias: string }>;
};

export type EventServiceCatalogResponse = {
  categories: EventServiceCategoryMeta[];
  services: EventServiceCatalogEntry[];
  legacyNonFoodItems: LegacyNonFoodCatalogEntry[];
};

export type CreateEventServicePayload = {
  name: string;
  category: EventServiceCatalogCategory;
  serviceKind: EventServiceCatalogKind;
  description?: string | null;
  defaultUnit?: string | null;
  counterType?: string | null;
  preparationMethod?: string | null;
  equipmentSummary?: string | null;
  staffingSummary?: string | null;
  dimensions?: string | null;
  materials?: string | null;
  defaultSpecifications?: Array<{ label: string; value: string }>;
  defaultInclusions?: string[];
  defaultExclusions?: string[];
  linkedFoodItemIds?: string[];
  isProposalOnly?: boolean;
};

export const eventServicesService = {
  async list(includeInactive = false) {
    const { data } = await apiClient.get<EventServiceCatalogResponse>('/event-services', {
      params: includeInactive ? { includeInactive: 'true' } : undefined,
    });
    return data;
  },

  async create(payload: CreateEventServicePayload) {
    const { data } = await apiClient.post('/event-services', payload);
    return data as EventServiceCatalogEntry;
  },

  async update(id: string, payload: Partial<CreateEventServicePayload>) {
    const { data } = await apiClient.patch(`/event-services/${id}`, payload);
    return data as EventServiceCatalogEntry;
  },

  async remove(id: string) {
    const { data } = await apiClient.delete(`/event-services/${id}`);
    return data;
  },

  async attachReferenceImage(id: string, file: File) {
    const formData = new FormData();
    formData.append('file', file);
    const { data } = await apiClient.post(`/event-services/${id}/reference-image`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data as EventServiceCatalogEntry;
  },
};
