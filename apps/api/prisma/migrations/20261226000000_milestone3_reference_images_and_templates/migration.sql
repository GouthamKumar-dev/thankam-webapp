-- Additive Milestone 3 migration: payment policy mode, immutable reference image assets,
-- quotation reference images, agreement asset locks, and reusable event quotation templates.
-- Preserves all existing constraints, tables, and historical agreement revisions.

-- AlterTable
ALTER TABLE "Quotation" ADD COLUMN "paymentPolicyMode" TEXT;

-- CreateTable
CREATE TABLE "ReferenceImageAsset" (
    "id" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "originalFilename" TEXT,
    "sourceMediaId" TEXT,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferenceImageAsset_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ReferenceImageAsset_dimensions_check" CHECK ("width" > 0 AND "height" > 0 AND "byteSize" > 0)
);

-- CreateTable
CREATE TABLE "QuotationReferenceImage" (
    "id" TEXT NOT NULL,
    "quotationId" TEXT NOT NULL,
    "sectionId" TEXT,
    "quotationItemId" TEXT,
    "assetId" TEXT NOT NULL,
    "caption" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isCustomerVisible" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuotationReferenceImage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "QuotationReferenceImage_target_xor_check" CHECK (
        ("sectionId" IS NOT NULL AND "quotationItemId" IS NULL) OR
        ("sectionId" IS NULL AND "quotationItemId" IS NOT NULL)
    ),
    CONSTRAINT "QuotationReferenceImage_sort_check" CHECK ("sortOrder" >= 0)
);

-- CreateTable
CREATE TABLE "AgreementRevisionAsset" (
    "id" TEXT NOT NULL,
    "agreementRevisionId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgreementRevisionAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventQuotationTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "eventType" TEXT,
    "templateStyle" "TemplateStyle" NOT NULL DEFAULT 'MODERN_MINIMAL',
    "defaultGuestCount" INTEGER,
    "suggestedDiscountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "suggestedExtraChargesAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "suggestedGstPercent" DECIMAL(5,2) NOT NULL DEFAULT 5,
    "paymentPolicyMode" TEXT,
    "paymentTerms" TEXT,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventQuotationTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventQuotationTemplateSection" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "parentId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "EventQuotationTemplateSection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EventQuotationTemplateSection_not_own_parent" CHECK ("parentId" IS NULL OR "parentId" <> "id")
);

-- CreateTable
CREATE TABLE "EventQuotationTemplateItem" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "sectionId" TEXT,
    "itemId" TEXT,
    "name" TEXT NOT NULL,
    "pricingKind" TEXT,
    "pricingGroupId" TEXT,
    "groupPricingMode" TEXT,
    "quantity" DECIMAL(10,2) NOT NULL DEFAULT 1,
    "unit" TEXT,
    "unitPrice" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "presentationSortOrder" INTEGER,
    "serviceDetails" JSONB,

    CONSTRAINT "EventQuotationTemplateItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventQuotationTemplateImage" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "sectionId" TEXT,
    "templateItemId" TEXT,
    "assetId" TEXT NOT NULL,
    "caption" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isCustomerVisible" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventQuotationTemplateImage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EventQuotationTemplateImage_target_xor_check" CHECK (
        ("sectionId" IS NOT NULL AND "templateItemId" IS NULL) OR
        ("sectionId" IS NULL AND "templateItemId" IS NOT NULL)
    ),
    CONSTRAINT "EventQuotationTemplateImage_sort_check" CHECK ("sortOrder" >= 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "ReferenceImageAsset_sha256_key" ON "ReferenceImageAsset"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "ReferenceImageAsset_storageKey_key" ON "ReferenceImageAsset"("storageKey");

-- CreateIndex
CREATE INDEX "ReferenceImageAsset_sourceMediaId_idx" ON "ReferenceImageAsset"("sourceMediaId");

-- CreateIndex
CREATE INDEX "QuotationReferenceImage_quotationId_sortOrder_idx" ON "QuotationReferenceImage"("quotationId", "sortOrder");

-- CreateIndex
CREATE INDEX "QuotationReferenceImage_sectionId_sortOrder_idx" ON "QuotationReferenceImage"("sectionId", "sortOrder");

-- CreateIndex
CREATE INDEX "QuotationReferenceImage_quotationItemId_sortOrder_idx" ON "QuotationReferenceImage"("quotationItemId", "sortOrder");

-- CreateIndex
CREATE INDEX "QuotationReferenceImage_assetId_idx" ON "QuotationReferenceImage"("assetId");

-- CreateIndex
CREATE INDEX "AgreementRevisionAsset_assetId_idx" ON "AgreementRevisionAsset"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "AgreementRevisionAsset_agreementRevisionId_assetId_key" ON "AgreementRevisionAsset"("agreementRevisionId", "assetId");

-- CreateIndex
CREATE INDEX "EventQuotationTemplate_isArchived_updatedAt_idx" ON "EventQuotationTemplate"("isArchived", "updatedAt");

-- CreateIndex
CREATE INDEX "EventQuotationTemplateSection_templateId_parentId_sortOrder_idx" ON "EventQuotationTemplateSection"("templateId", "parentId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "EventQuotationTemplateSection_templateId_id_key" ON "EventQuotationTemplateSection"("templateId", "id");

-- CreateIndex
CREATE INDEX "EventQuotationTemplateItem_templateId_idx" ON "EventQuotationTemplateItem"("templateId");

-- CreateIndex
CREATE INDEX "EventQuotationTemplateItem_itemId_idx" ON "EventQuotationTemplateItem"("itemId");

-- CreateIndex
CREATE INDEX "EventQuotationTemplateItem_sectionId_idx" ON "EventQuotationTemplateItem"("sectionId");

-- CreateIndex
CREATE UNIQUE INDEX "EventQuotationTemplateItem_templateId_id_key" ON "EventQuotationTemplateItem"("templateId", "id");

-- CreateIndex
CREATE INDEX "EventQuotationTemplateImage_templateId_sortOrder_idx" ON "EventQuotationTemplateImage"("templateId", "sortOrder");

-- CreateIndex
CREATE INDEX "EventQuotationTemplateImage_sectionId_sortOrder_idx" ON "EventQuotationTemplateImage"("sectionId", "sortOrder");

-- CreateIndex
CREATE INDEX "EventQuotationTemplateImage_templateItemId_sortOrder_idx" ON "EventQuotationTemplateImage"("templateItemId", "sortOrder");

-- CreateIndex
CREATE INDEX "EventQuotationTemplateImage_assetId_idx" ON "EventQuotationTemplateImage"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "QuotationItem_quotationId_id_key" ON "QuotationItem"("quotationId", "id");

-- AddForeignKey
ALTER TABLE "ReferenceImageAsset" ADD CONSTRAINT "ReferenceImageAsset_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationReferenceImage" ADD CONSTRAINT "QuotationReferenceImage_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationReferenceImage" ADD CONSTRAINT "QuotationReferenceImage_quotationId_sectionId_fkey" FOREIGN KEY ("quotationId", "sectionId") REFERENCES "QuotationSection"("quotationId", "id") ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "QuotationReferenceImage" ADD CONSTRAINT "QuotationReferenceImage_quotationId_quotationItemId_fkey" FOREIGN KEY ("quotationId", "quotationItemId") REFERENCES "QuotationItem"("quotationId", "id") ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "QuotationReferenceImage" ADD CONSTRAINT "QuotationReferenceImage_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "ReferenceImageAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgreementRevisionAsset" ADD CONSTRAINT "AgreementRevisionAsset_agreementRevisionId_fkey" FOREIGN KEY ("agreementRevisionId") REFERENCES "AgreementRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgreementRevisionAsset" ADD CONSTRAINT "AgreementRevisionAsset_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "ReferenceImageAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplate" ADD CONSTRAINT "EventQuotationTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplateSection" ADD CONSTRAINT "EventQuotationTemplateSection_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "EventQuotationTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplateSection" ADD CONSTRAINT "EventQuotationTemplateSection_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "EventQuotationTemplateSection"("id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplateItem" ADD CONSTRAINT "EventQuotationTemplateItem_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "EventQuotationTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplateItem" ADD CONSTRAINT "EventQuotationTemplateItem_templateId_sectionId_fkey" FOREIGN KEY ("templateId", "sectionId") REFERENCES "EventQuotationTemplateSection"("templateId", "id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplateItem" ADD CONSTRAINT "EventQuotationTemplateItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplateImage" ADD CONSTRAINT "EventQuotationTemplateImage_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "EventQuotationTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplateImage" ADD CONSTRAINT "EventQuotationTemplateImage_templateId_sectionId_fkey" FOREIGN KEY ("templateId", "sectionId") REFERENCES "EventQuotationTemplateSection"("templateId", "id") ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplateImage" ADD CONSTRAINT "EventQuotationTemplateImage_templateId_templateItemId_fkey" FOREIGN KEY ("templateId", "templateItemId") REFERENCES "EventQuotationTemplateItem"("templateId", "id") ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "EventQuotationTemplateImage" ADD CONSTRAINT "EventQuotationTemplateImage_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "ReferenceImageAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
