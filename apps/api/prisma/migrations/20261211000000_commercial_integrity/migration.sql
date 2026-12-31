ALTER TABLE "Quotation" ADD COLUMN "commercialVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "reviewVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "activeAgreementId" TEXT,
ADD COLUMN "acceptedAgreementId" TEXT,
ADD COLUMN "acceptedCommercialVersion" INTEGER,
ADD COLUMN "acceptedByPhone" TEXT,
ADD COLUMN "acceptedDocumentSha256" TEXT;

CREATE TABLE "AgreementRevision" (
  "id" TEXT NOT NULL,
  "quotationId" TEXT NOT NULL,
  "commercialVersion" INTEGER NOT NULL,
  "snapshot" JSONB NOT NULL,
  "html" TEXT NOT NULL,
  "htmlSha256" TEXT NOT NULL,
  "pdf" BYTEA NOT NULL,
  "pdfSha256" TEXT NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AgreementRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AgreementRevision_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AgreementRevision_quotationId_idx" ON "AgreementRevision"("quotationId");
