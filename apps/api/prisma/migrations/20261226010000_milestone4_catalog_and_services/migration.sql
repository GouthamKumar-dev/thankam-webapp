-- Additive Milestone 4 migration:
-- 1. Minimal secondary category visibility (ItemCategoryVisibility) without duplicating canonical food Item records.
-- 2. Reusable Event Service & Live Counter Catalog (EventServiceCatalogItem) with zero catalog pricing fields.
-- Preserves all 660 existing catalog items, 50 categories, 10 aliases, quotation data, and historical agreements.

-- CreateEnum
CREATE TYPE "EventServiceCatalogCategory" AS ENUM (
    'STAGE_AND_BACKDROP',
    'DECORATION_AND_FLORAL',
    'LIGHTING_AND_SOUND',
    'INFRASTRUCTURE_AND_VENUE',
    'LIVE_FOOD_COUNTER',
    'CUSTOM_SERVICE'
);

-- CreateEnum
CREATE TYPE "EventServiceCatalogKind" AS ENUM (
    'EVENT_SERVICE',
    'LIVE_COUNTER',
    'CUSTOM_EXPERIENCE'
);

-- CreateTable
CREATE TABLE "ItemCategoryVisibility" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ItemCategoryVisibility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventServiceCatalogItem" (
    "id" TEXT NOT NULL,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "category" "EventServiceCatalogCategory" NOT NULL,
    "serviceKind" "EventServiceCatalogKind" NOT NULL DEFAULT 'EVENT_SERVICE',
    "description" TEXT,
    "defaultUnit" TEXT,
    "counterType" TEXT,
    "preparationMethod" TEXT,
    "equipmentSummary" TEXT,
    "staffingSummary" TEXT,
    "dimensions" TEXT,
    "materials" TEXT,
    "defaultSpecifications" JSONB,
    "defaultInclusions" JSONB,
    "defaultExclusions" JSONB,
    "linkedFoodItemIds" JSONB,
    "referenceAssetId" TEXT,
    "isProposalOnly" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventServiceCatalogItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ItemCategoryVisibility_itemId_categoryId_key" ON "ItemCategoryVisibility"("itemId", "categoryId");
CREATE INDEX "ItemCategoryVisibility_categoryId_idx" ON "ItemCategoryVisibility"("categoryId");
CREATE INDEX "ItemCategoryVisibility_itemId_idx" ON "ItemCategoryVisibility"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "EventServiceCatalogItem_code_key" ON "EventServiceCatalogItem"("code");
CREATE INDEX "EventServiceCatalogItem_category_isActive_sortOrder_idx" ON "EventServiceCatalogItem"("category", "isActive", "sortOrder");
CREATE INDEX "EventServiceCatalogItem_serviceKind_isActive_idx" ON "EventServiceCatalogItem"("serviceKind", "isActive");
CREATE INDEX "EventServiceCatalogItem_referenceAssetId_idx" ON "EventServiceCatalogItem"("referenceAssetId");

-- AddForeignKey
ALTER TABLE "ItemCategoryVisibility" ADD CONSTRAINT "ItemCategoryVisibility_itemId_fkey"
    FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ItemCategoryVisibility" ADD CONSTRAINT "ItemCategoryVisibility_categoryId_fkey"
    FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EventServiceCatalogItem" ADD CONSTRAINT "EventServiceCatalogItem_referenceAssetId_fkey"
    FOREIGN KEY ("referenceAssetId") REFERENCES "ReferenceImageAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EventServiceCatalogItem" ADD CONSTRAINT "EventServiceCatalogItem_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
