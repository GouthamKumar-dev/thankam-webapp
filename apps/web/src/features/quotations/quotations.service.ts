import { apiClient } from '@/services/api-client';
import { PaginatedResponse } from '@/types/api';

export type QuotationRow = {
  id: string;
  quotationNumber: string;
  createdAt?: string;
  updatedAt?: string;
  presentationSchemaVersion?: number | null;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string | null;
  eventDate: string;
  eventType?: string;
  venue?: string;
  guestCount?: number;
  status: 'DRAFT' | 'FINALIZED';
  agreementStatus?: 'NOT_INITIATED' | 'INITIATED' | 'REJECTED' | 'ACCEPTED';
  agreementRejectReason?: string | null;
  agreementUpdatedAt?: string | null;
  agreementAcceptedAt?: string | null;
  source?: 'ADMIN' | 'CUSTOMER_PORTAL';
  requestStatus?:
    | 'NEW'
    | 'OTP_VERIFIED'
    | 'CONTACTED'
    | 'QUOTED'
    | 'CONVERTED'
    | 'CLOSED_REJECTED'
    | null;
  requestStatusUpdatedAt?: string | null;
  grandTotal: string;
};

export type QuotationPayload = {
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  eventDate: string;
  eventType: string;
  venue: string;
  guestCount: number;
  items?: Array<{
    itemId?: string;
    pricingGroupId?: string;
    pricingKind?: string;
    groupPricingMode?: 'PER_PERSON' | 'FIXED';
    name: string;
    quantity: number;
    unit?: string;
    unitPrice: number;
  }>;
  templateStyle?: string;
  discountAmount?: number;
  extraChargesAmount?: number;
  gstPercent?: number;
  menuId?: string;
  customerAddress?: string;
  notes?: string;
  terms?: string;
  paymentPolicyMode?: 'COMPANY_DEFAULT' | 'CUSTOM';
};

export type QuotationReferenceImageRow = {
  id: string;
  quotationId: string;
  sectionId: string | null;
  quotationItemId: string | null;
  targetType: 'SECTION' | 'ITEM';
  targetId: string;
  assetId: string;
  caption: string | null;
  sortOrder: number;
  isCustomerVisible: boolean;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  byteSize: number | null;
  sha256: string | null;
  originalFilename?: string | null;
};

export type EventQuotationTemplateRow = {
  id: string;
  name: string;
  description: string | null;
  eventType: string | null;
  templateStyle: string;
  defaultGuestCount: number | null;
  suggestedDiscountAmount: number;
  suggestedExtraChargesAmount: number;
  suggestedGstPercent: number;
  paymentPolicyMode: 'COMPANY_DEFAULT' | 'CUSTOM' | null;
  paymentTerms: string | null;
  isArchived: boolean;
  sections: Array<{ id: string; parentId: string | null; title: string; description: string | null; sortOrder: number }>;
  items: Array<{
    id: string;
    sectionId: string | null;
    itemId: string | null;
    name: string;
    pricingKind: 'GROUP' | 'GROUP_DISH' | 'ITEM' | 'SERVICE';
    pricingGroupId: string | null;
    groupPricingMode: 'PER_PERSON' | 'FIXED' | null;
    quantity: number;
    unit: string | null;
    unitPrice: number;
    catalogItemActive: boolean | null;
  }>;
  images: Array<{
    id: string;
    sectionId: string | null;
    templateItemId: string | null;
    caption: string | null;
    sortOrder: number;
    isCustomerVisible: boolean;
  }>;
  catalogWarnings: Array<{ templateItemId: string; itemId: string; itemName: string; status: 'ARCHIVED' | 'DELETED'; message: string }>;
};

export type QuotationDetail = QuotationRow & {
  customerAddress?: string;
  menuId?: string | null;
  templateStyle?: string;
  discountAmount?: string;
  extraChargesAmount?: string;
  gstPercent?: string;
  notes?: string;
  terms?: string;
  paymentPolicyMode?: 'COMPANY_DEFAULT' | 'CUSTOM' | null;
  referenceImages?: QuotationReferenceImageRow[];
  items: Array<{
    id: string;
    itemId?: string | null;
    pricingGroupId?: string | null;
    pricingKind?: string | null;
    groupPricingMode?: 'PER_PERSON' | 'FIXED' | null;
    name: string;
    quantity: string;
    unit?: string | null;
    unitPrice: string;
    amount: string;
    item?: {
      category?: {
        id?: string;
        name?: string;
      } | null;
    } | null;
  }>;
};

export const quotationsService = {
  async presentationCapability() {
    const { data } = await apiClient.get<{ structuredDrafts: boolean; schemaVersion: number }>('/quotations/presentation-capability');
    return data;
  },
  async list(page = 1, limit = 20) {
    const { data } = await apiClient.get<PaginatedResponse<QuotationRow>>('/quotations', {
      params: { page, limit },
    });
    return data;
  },

  async templates() {
    const { data } = await apiClient.get<Array<{ style: string; name: string }>>('/quotations/templates/all');
    return data;
  },

  async create(payload: Record<string, unknown>) {
    const { data } = await apiClient.post('/quotations', payload);
    return data;
  },

  async update(id: string, payload: Partial<QuotationPayload>, expectedUpdatedAt?: string) {
    const { data } = await apiClient.patch(`/quotations/${id}`, { ...payload, expectedUpdatedAt });
    return data;
  },

  async getOne(id: string) {
    const { data } = await apiClient.get<QuotationDetail>(`/quotations/${id}`);
    return data;
  },

  async duplicate(id: string) {
    const { data } = await apiClient.post(`/quotations/${id}/duplicate`);
    return data;
  },

  async finalize(id: string) {
    const { data } = await apiClient.post(`/quotations/${id}/finalize`);
    return data;
  },

  async draft(id: string) {
    const { data } = await apiClient.post(`/quotations/${id}/draft`);
    return data;
  },

  async remove(id: string) {
    const { data } = await apiClient.delete(`/quotations/${id}`);
    return data;
  },

  async getAgreementHtml(id: string) {
    const { data } = await apiClient.get<{ html: string }>(
      `/quotations/${id}/agreement-html`,
    );
    return data;
  },

  async getPrintHtml(id: string) {
    const { data } = await apiClient.get<{ html: string }>(
      `/quotations/${id}/print-html`,
    );
    return data;
  },

  async initiateAgreement(id: string) {
    const { data } = await apiClient.post(`/quotations/${id}/agreement/initiate`);
    return data;
  },

  async customerRequests(page = 1, limit = 20, status?: string, search?: string) {
    const { data } = await apiClient.get<PaginatedResponse<QuotationRow>>(
      '/quotations/customer-requests',
      {
        params: { page, limit, status, search },
      },
    );
    return data;
  },

  async updateRequestStatus(id: string, requestStatus: string) {
    const { data } = await apiClient.patch(`/quotations/${id}/request-status`, {
      requestStatus,
    });
    return data;
  },

  async downloadPdf(id: string, filename = 'Quotation.pdf') {
    const response = await apiClient.get(`/quotations/${id}/pdf`, {
      responseType: 'blob',
    });
    const blob = new Blob([response.data], { type: 'application/pdf' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },

  async sendEmail(id: string, email?: string, pdfBase64?: string, pdfFilename?: string) {
    const { data } = await apiClient.post<{ success: boolean; method: string; error?: string }>(
      `/quotations/${id}/send-email`,
      { email, pdfBase64, pdfFilename },
    );
    return data;
  },

  async downloadAgreementPdf(id: string, filename = 'Agreement.pdf') {
    const response = await apiClient.get(`/quotations/${id}/agreement-pdf`, {
      responseType: 'blob',
    });
    const blob = new Blob([response.data], { type: 'application/pdf' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },

  async downloadPortalPdf(id: string, filename = 'Quotation.pdf') {
    const response = await apiClient.get(`/quotations/my/${id}/pdf`, {
      responseType: 'blob',
    });
    const blob = new Blob([response.data], { type: 'application/pdf' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },

  async validatePaymentTerms(terms?: string | null, paymentPolicyMode?: string | null, quotationTotal?: number | null) {
    const { data } = await apiClient.post<{
      valid: boolean;
      source: 'SAVED_QUOTATION_TERMS' | 'EXPLICIT_APPROVED_TERMS' | 'EXPLICIT_NONE';
      applicableContent: string;
      blockingReason: string | null;
      quotationTermsEvaluation: { status: string; reason: string | null };
      companyDefaultEvaluation: { status: string; reason: string | null };
    }>('/quotations/payment-terms/validate', { terms, paymentPolicyMode, quotationTotal });
    return data;
  },

  async uploadReferenceImages(
    quotationId: string,
    targetType: 'SECTION' | 'ITEM',
    targetId: string,
    files: File[],
    caption?: string,
    isCustomerVisible = false,
  ) {
    const fd = new FormData();
    fd.append('targetType', targetType);
    fd.append('targetId', targetId);
    if (caption) fd.append('caption', caption);
    fd.append('isCustomerVisible', String(isCustomerVisible));
    for (const file of files) fd.append('files', file);
    const { data } = await apiClient.post<QuotationReferenceImageRow[]>(
      `/quotations/${quotationId}/reference-images/upload`,
      fd,
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
    return data;
  },

  async attachReferenceFromMedia(
    quotationId: string,
    mediaId: string,
    targetType: 'SECTION' | 'ITEM',
    targetId: string,
    caption?: string,
    isCustomerVisible = false,
  ) {
    const { data } = await apiClient.post<QuotationReferenceImageRow>(
      `/quotations/${quotationId}/reference-images/from-media`,
      { mediaId, targetType, targetId, caption, isCustomerVisible },
    );
    return data;
  },

  async attachReferenceFromEventService(
    quotationId: string,
    eventServiceId: string,
    targetType: 'SECTION' | 'ITEM',
    targetId: string,
    caption?: string,
    isCustomerVisible = false,
  ) {
    const { data } = await apiClient.post<QuotationReferenceImageRow>(
      `/quotations/${quotationId}/reference-images/from-event-service`,
      { eventServiceId, targetType, targetId, caption, isCustomerVisible },
    );
    return data;
  },

  async updateReferenceImage(
    quotationId: string,
    imageId: string,
    payload: { caption?: string | null; isCustomerVisible?: boolean; sortOrder?: number },
  ) {
    const { data } = await apiClient.patch<QuotationReferenceImageRow>(
      `/quotations/${quotationId}/reference-images/${imageId}`,
      payload,
    );
    return data;
  },

  async reorderReferenceImages(
    quotationId: string,
    targetType: 'SECTION' | 'ITEM',
    targetId: string,
    orderedImageIds: string[],
  ) {
    const { data } = await apiClient.patch<QuotationReferenceImageRow[]>(
      `/quotations/${quotationId}/reference-images/reorder`,
      { targetType, targetId, orderedImageIds },
    );
    return data;
  },

  async replaceReferenceImage(
    quotationId: string,
    imageId: string,
    file: File,
    caption?: string,
    isCustomerVisible?: boolean,
  ) {
    const fd = new FormData();
    fd.append('file', file);
    if (caption !== undefined) fd.append('caption', caption);
    if (isCustomerVisible !== undefined) fd.append('isCustomerVisible', String(isCustomerVisible));
    const { data } = await apiClient.put<QuotationReferenceImageRow>(
      `/quotations/${quotationId}/reference-images/${imageId}/replace`,
      fd,
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
    return data;
  },

  async deleteReferenceImage(quotationId: string, imageId: string) {
    const { data } = await apiClient.delete<{ deleted: boolean; id: string }>(
      `/quotations/${quotationId}/reference-images/${imageId}`,
    );
    return data;
  },

  async listEventTemplates(search?: string, includeArchived = false) {
    const { data } = await apiClient.get<EventQuotationTemplateRow[]>('/quotations/event-templates', {
      params: { ...(search ? { search } : {}), ...(includeArchived ? { includeArchived: 'true' } : {}) },
    });
    return data;
  },

  async saveQuotationAsTemplate(
    quotationId: string,
    payload: { name: string; description?: string | null; includeInternalImages?: boolean },
  ) {
    const { data } = await apiClient.post<EventQuotationTemplateRow>(
      `/quotations/${quotationId}/save-as-template`,
      payload,
    );
    return data;
  },

  async updateEventTemplate(templateId: string, payload: Record<string, unknown>) {
    const { data } = await apiClient.patch<EventQuotationTemplateRow>(
      `/quotations/event-templates/${templateId}`,
      payload,
    );
    return data;
  },

  async duplicateEventTemplate(templateId: string, name?: string) {
    const { data } = await apiClient.post<EventQuotationTemplateRow>(
      `/quotations/event-templates/${templateId}/duplicate`,
      { name },
    );
    return data;
  },

  async deleteEventTemplate(templateId: string) {
    const { data } = await apiClient.delete<{ deleted: boolean; id: string }>(
      `/quotations/event-templates/${templateId}`,
    );
    return data;
  },

  async applyEventTemplate(
    templateId: string,
    payload: {
      customerName: string;
      customerPhone: string;
      customerEmail?: string;
      customerAddress?: string;
      eventDate: string;
      eventType?: string;
      venue: string;
      guestCount?: number;
      scalePerPersonToGuestCount?: boolean;
    },
  ) {
    const { data } = await apiClient.post<{
      quotation: any;
      templateId: string;
      templateName: string;
      catalogWarnings: Array<{ templateItemId: string; itemId: string; itemName: string; status: 'ARCHIVED' | 'DELETED'; message: string }>;
      pricingReviewRequired: boolean;
    }>(`/quotations/event-templates/${templateId}/apply`, payload);
    return data;
  },
};
