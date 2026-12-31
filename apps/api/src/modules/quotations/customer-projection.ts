/** Explicit customer-visible quotation fields. Private operational notes are stored separately. */
const quotationFields = ['id','quotationNumber','status','source','requestStatus','requestStatusUpdatedAt','agreementStatus','agreementRejectReason','agreementUpdatedAt','agreementAcceptedAt','commercialVersion','reviewVersion','activeAgreementId','acceptedAgreementId','acceptedCommercialVersion','acceptedDocumentSha256','templateStyle','customerName','customerPhone','customerEmail','customerAddress','eventDate','eventType','venue','guestCount','menuId','notes','terms','discountAmount','extraChargesAmount','gstPercent','subTotal','gstAmount','grandTotal','createdAt','updatedAt'] as const;
const lineFields = ['id','quotationId','itemId','name','pricingGroupId','pricingKind','groupPricingMode','quantity','unit','unitPrice','amount','sortOrder','createdAt','sectionId','presentationSortOrder'] as const;
const pick = (source: any, keys: readonly string[]) => Object.fromEntries(keys.filter(key => source?.[key] !== undefined).map(key => [key, source[key]]));
function customerServiceDetails(value: any) {
  if (!value || value.schemaVersion !== 1) return null;
  return { ...pick(value, ['schemaVersion','description','customerNotes']), specifications: Array.isArray(value.specifications) ? value.specifications.map((row: any) => pick(row, ['label','value'])) : [], components: Array.isArray(value.components) ? value.components.map((row: any) => pick(row, ['name','description','quantity','unit','notes'])) : [], inclusions: Array.isArray(value.inclusions) ? value.inclusions.filter((row: any) => typeof row === 'string') : [], exclusions: Array.isArray(value.exclusions) ? value.exclusions.filter((row: any) => typeof row === 'string') : [] };
}

export function customerQuotation(quotation: any) {
  const safeImages = Array.isArray(quotation.referenceImages)
    ? quotation.referenceImages
        .filter((img: any) => img?.isCustomerVisible === true)
        .map((img: any) => ({
          id: img.id,
          sectionId: img.sectionId ?? null,
          quotationItemId: img.quotationItemId ?? null,
          caption: img.caption ?? null,
          sortOrder: img.sortOrder ?? 0,
          mimeType: img.asset?.mimeType ?? null,
          width: img.asset?.width ?? null,
          height: img.asset?.height ?? null,
        }))
    : undefined;
  return { ...pick(quotation, quotationFields), ...(safeImages && safeImages.length > 0 ? { referenceImages: safeImages } : {}), items: (quotation.items ?? []).map((row: any) => ({
    ...pick(row, lineFields),
    ...(row.serviceDetails !== undefined ? { serviceDetails: customerServiceDetails(row.serviceDetails) } : {}),
    ...(row.item ? { item: { ...pick(row.item, ['id','name','description','unit','imageUrl','isActive','categoryId']), ...(row.item.category ? { category: pick(row.item.category, ['id','name','description','parentId']) } : {}) } } : {}),
  })) };
}
