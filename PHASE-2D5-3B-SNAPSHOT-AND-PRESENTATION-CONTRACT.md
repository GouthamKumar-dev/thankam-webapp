# Phase 2D.5.3B — Snapshot and Presentation Contract

## 1. Version 1 Compatibility Contract
`makeAgreementSnapshot()` (`agreement-snapshot.ts`) remains unchanged (`schemaVersion: 1`). `readAgreementSnapshot()` classifies V1 as `LEGACY_SNAPSHOT_WITHOUT_CHECKSUM` and reports per-field `contextVerification` (`MATCHED`, `NOT_SUPPLIED`, or `UNAVAILABLE_HISTORICAL` when V1 `quotation.id` or `quotation.commercialVersion` is absent).

## 2. Version 2 Envelope, Payload & Validation (`agreement-snapshot-v2.ts`)
- **Envelope (`AgreementSnapshotEnvelopeV2`):** `{ schemaVersion: 2, payload: AgreementSnapshotPayloadV2, integrity: { algorithm: 'SHA-256', canonicalization: 'CANONICAL_JSON_V1', payloadSha256 } }`.
- **Payload (`AgreementSnapshotPayloadV2`):**
  - `identity` (`AgreementIdentityV1`): `{ agreementId, quotationId, quotationReference, commercialVersion, issuedAt }`.
  - `presentation`: detached allowlisted `CustomerQuotationPresentationV1` (`STRUCTURED`), validated via `assertStructuredProjection()` **and** `validateStructuredCommercialSemantics()` (`Prisma.Decimal` commercial consistency, 1-to-1 package/item row mapping, unique identities).
  - `branding` (`FrozenAgreementBrandingV1`): explicit allowlist (`name`, `legalName`, `tagline`, `website`, `contact`, `altContact`, `email`, `address`, `gstNumber`, `logoDataUri` validated by `assertValidLogoDataUri`).
  - `applicableTerms` (`AgreementApplicableTermsV1`): `{ schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS' | 'EXPLICIT_APPROVED_TERMS' | 'EXPLICIT_NONE', content }`, enforcing exact match with `presentation.terms.terms` when `source === 'SAVED_QUOTATION_TERMS'`.
- **Context Result (`RevisionContextVerificationResult`):** `{ status: 'NOT_CHECKED' | 'PARTIALLY_VERIFIED' | 'VERIFIED', fields: { agreementId, quotationId, commercialVersion, issuedAt } }`.
