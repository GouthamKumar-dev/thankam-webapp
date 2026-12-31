-- Additive; no historical quotation rows are rewritten.
ALTER TABLE "QuotationItem" ADD COLUMN "serviceDetails" JSONB;
CREATE TABLE "QuotationItemPrivateNote" (
  "quotationItemId" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  CONSTRAINT "QuotationItemPrivateNote_pkey" PRIMARY KEY ("quotationItemId"),
  CONSTRAINT "QuotationItemPrivateNote_item_fkey" FOREIGN KEY ("quotationItemId") REFERENCES "QuotationItem"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
