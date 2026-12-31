CREATE TABLE "ItemAlias" (
  "id" TEXT NOT NULL,
  "itemId" TEXT NOT NULL,
  "alias" TEXT NOT NULL,
  "normalizedAlias" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ItemAlias_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ItemAlias_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ItemAlias_itemId_normalizedAlias_key" ON "ItemAlias"("itemId", "normalizedAlias");
CREATE INDEX "ItemAlias_normalizedAlias_idx" ON "ItemAlias"("normalizedAlias");
