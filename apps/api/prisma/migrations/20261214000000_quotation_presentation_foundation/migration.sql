-- Additive only: existing quotations retain NULL version and no sections.
ALTER TABLE "Quotation" ADD COLUMN "presentationSchemaVersion" INTEGER;
ALTER TABLE "QuotationItem" ADD COLUMN "sectionId" TEXT, ADD COLUMN "presentationSortOrder" INTEGER;
CREATE TABLE "QuotationSection" (
  "id" TEXT NOT NULL,
  "quotationId" TEXT NOT NULL,
  "parentId" TEXT,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "QuotationSection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QuotationSection_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "QuotationSection_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "QuotationSection"("id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT "QuotationSection_title_check" CHECK (length(trim("title")) BETWEEN 1 AND 200),
  CONSTRAINT "QuotationSection_order_check" CHECK ("sortOrder" >= 0),
  CONSTRAINT "QuotationSection_not_own_parent" CHECK ("parentId" IS NULL OR "parentId" <> "id")
);
CREATE UNIQUE INDEX "QuotationSection_quotationId_id_key" ON "QuotationSection"("quotationId", "id");
CREATE INDEX "QuotationSection_quotationId_parentId_sortOrder_idx" ON "QuotationSection"("quotationId", "parentId", "sortOrder");
CREATE INDEX "QuotationItem_sectionId_idx" ON "QuotationItem"("sectionId");
ALTER TABLE "QuotationItem" ADD CONSTRAINT "QuotationItem_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "QuotationSection"("id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "QuotationSection" ADD CONSTRAINT "QuotationSection_same_quotation_parent_fkey" FOREIGN KEY ("quotationId", "parentId") REFERENCES "QuotationSection"("quotationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "QuotationItem" ADD CONSTRAINT "QuotationItem_same_quotation_section_fkey" FOREIGN KEY ("quotationId", "sectionId") REFERENCES "QuotationSection"("quotationId", "id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
