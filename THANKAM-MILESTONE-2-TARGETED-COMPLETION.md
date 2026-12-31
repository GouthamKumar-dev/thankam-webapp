# THANKAM EVENTS — MILESTONE 2 TARGETED COMPLETION REPORT

**Repository:** `E:\Thankam-Events\thankam_events`  
**Scope:** Milestone 2 Targeted Completion (M2-F01 through M2-F08 closures)  
**Feature Gate Status:** `QUOTATION_PRESENTATION_FOUNDATION` remains default-off outside explicit local QA/test execution. Production activation is NOT authorized and Milestone 3 has NOT started.

---

## 1. Summary of Targeted Implementations

### 1.1 Approved Configurable Payment Policy & Fail-Closed Issuance (M2-F01, M2-F02)
Reused `resolveApplicableAgreementTerms()` in `apps/api/src/modules/quotations/agreement-snapshot-v2.ts` with explicit payment-obligation detection (`hasApplicablePaymentTerms`):
1. **Quotation-Specific Override (`SAVED_QUOTATION_TERMS`):** Explicit payment terms on the quotation take precedence without appending conflicting default payment obligations.
2. **Company Default + Preserved General Conditions (`EXPLICIT_APPROVED_TERMS`):** When quotation terms omit a payment schedule (empty or general non-payment conditions only), `Setting('company').defaultTerms` (`50% advance on confirmation, 40% on event date morning, 10% upon event completion.`) supplies the authoritative payment schedule while preserving any general non-payment conditions on the quotation.
3. **Fail-Closed Enforcement Across Legacy V1 and Structured V2 (`EXPLICIT_NONE`):** Both legacy V1 and structured V2 paths in `apps/api/src/modules/quotations/quotations.service.ts` (`initiateAgreement`, `getAgreementHtml`, and `generatePdfStream` draft agreement preview) call `resolveApplicableAgreementTerms(..., { failClosedOnMissing: true })` and throw `BadRequestException` (HTTP 400) if neither the quotation nor company settings establishes applicable payment obligations.
4. **No Invented Obligations & Historical Immutability:** `apps/api/src/modules/quotations/quotation-pdf.service.ts` and `renderAgreementHtml` do not invent payment schedules from guest counts or amounts, and previously issued V1/V2 agreements remain byte-for-byte immutable when company settings change.
5. **Admin Terms Preview (`apps/web/src/pages/admin/structured-quotation-builder.tsx`):** Stage 3 and Stage 4 fetch `settingsService.list()` (`defaultTerms`) and display a live **Applicable Agreement Terms Preview** indicating `Quotation Payment Override`, `Configured Company Default Payment Terms`, or a blocking `Missing Applicable Payment Terms` warning.

### 1.2 Protected Issued Agreement Email Compatibility (M2-F03)
Updated `manuallySendQuotationEmail` in `apps/api/src/modules/quotations/quotations.service.ts`:
- Separated delivery of already-issued/accepted agreements from generation of un-issued quotation documents (`assertDocumentCompatible` now runs only for un-issued quotation emails).
- Authorized `ADMIN` callers sending `AGREEMENT` on issued/accepted quotations route through `retrieveProtectedAgreementEmailPdf` (`EMAIL_PDF` integrity verification) regardless of whether `QUOTATION_PRESENTATION_FOUNDATION` is enabled or disabled.
- Alternate recipient addresses are validated and delivered without mutating `Quotation.customerEmail`; corrupted originals fail closed (`409 Conflict`), unauthenticated/non-admin callers receive `401`/`403`, and client-generated agreement PDFs remain rejected.

---

## 2. Targeted Modified & Added Files

- `apps/api/src/modules/quotations/agreement-snapshot-v2.ts`
- `apps/api/src/modules/quotations/quotations.service.ts`
- `apps/api/src/modules/quotations/quotation-pdf.service.ts`
- `apps/api/src/modules/quotations/agreement-protected-initiation.test.ts` (`TXB-07` company default terms fixture alignment)
- `apps/api/src/modules/quotations/agreement-milestone2-integration.test.ts` (Sections **4A**, **4B**, and **4C**)
- `apps/web/src/pages/admin/structured-quotation-builder.tsx`

---

## 3. Verification Evidence (Executed After Final Edits)

### 3.1 Complete Backend Test Suite (`node -r ts-node/register --test`)
Executed sequentially across all **30** active `.test.ts` files in `apps/api/src`:
- **Result:** `30 / 30` files exited `0`, **`132 / 132` tests passed**, **`0` failed**, **`0` skipped**.
- Includes **`agreement-milestone2-integration.test.ts`** (`6 / 6` passed in `33,526 ms`), covering:
  - **Workflows A–D & 5 Commercial Regression Fixtures** (`₹58,275`, `₹56,175`, `₹2,44,125`, `₹61,000`, `₹4,31,550`).
  - **Section 4A:** Approved payment policy across legacy V1 & structured V2, override precedence, general-conditions preservation, fail-closed blocking on missing payment terms, HTML/PDF consistency, and historical snapshot immutability.
  - **Section 4B:** Protected agreement email delivery (`EMAIL_PDF`) under on-gate and off-gate settings, alternate destination isolation, corrupted PDF `409` rejection, HTTP `401`/`403`/`201` enforcement, and un-issued off-gate quotation blocking (`400`).
  - **Section 4C (M2-F08):** Committed PostgreSQL structured V2 lifecycle (`db1`/`db2` `PrismaClient`, no `asTxProxy`), independent 2-connection competing acceptance concurrency (`200` winner vs `409` loser), committed acceptance evidence, accepted-state lock checks, off-gate verified resend, historical coexistence, and identity-scoped cleanup.
- Includes **`agreement-revision-integrity.test.ts`** (`8 / 8` passed in `27,373 ms`), covering the **300-case operation/status integrity matrix** (`matrixRows.length === 300`), E2-REV candidate rules, and E4.2 pure inventory checks.
- Note on test runner & flakiness observation: Running NestJS HTTP DI tests under `tsx` (esbuild) fails decorator metadata injection (`emitDecoratorMetadata`); running via the project's `ts-node/register` runner (`apps/api/package.json`) verified all 30 files cleanly. An intermittent 30 ms async notification timing race in `agreement-lifecycle-milestone1.test.ts` on an earlier run passed (`4 / 4`) on standalone re-check and in the final clean 30/30 run.

### 3.2 Frontend Unit Tests (`npx tsx --test`)
Executed in `apps/web` across `approved-naming-search.test.ts`, `quotation-builder-helpers.test.ts`, and `structured-builder-model.test.ts`:
- **Result:** **`14 / 14` tests passed**, **`0` failed**, **`0` skipped** (`401.04 ms`).

### 3.3 Typechecks & Production Builds
- `apps/api`: `npx tsc -p tsconfig.build.json --noEmit` exit `0`; `npm run build` (`prisma generate && nest build`) exit `0`.
- `apps/web`: `npx tsc -p tsconfig.app.json --noEmit` exit `0`; `npm run build` (`tsc -b && vite build`) exit `0`.

### 3.4 Practical Desktop (`1440x900`) & Mobile (`390x844`) Browser QA & Sample Documents (M2-F05)
Executed against live local API (`QUOTATION_PRESENTATION_FOUNDATION=true`) + Vite (`localhost:5173`) + PostgreSQL on controlled fixture **`Q-2026-0005`** (`e07c4017-86ea-4272-a01a-d2d2eb92b77d`, grand total `₹2,44,125.00`, private operational marker `QA_SECRET_KITCHEN_MARGIN_DO_NOT_LEAK`, empty `terms` exercising company default):
- **Stages Verified:**
  1. Admin login (`/login`), builder inspection (Stage 3/4 Applicable Payment Terms Preview showing `Configured Company Default Payment Terms` + `50% advance on confirmation, 40% on event date morning, 10% upon event completion.`), Quotation HTML preview, and finalize (`FINALIZED`).
  2. Customer `/customer/track` desktop & mobile (`390x844`) verification (`₹2,44,125.00`, no private note leak), followed by quote acceptance (`CONVERTED`).
  3. Admin draft agreement preview (`DRAFT PREVIEW` + 50/40/10 terms) and Revision 1 V2 initiation (`INITIATED`).
  4. Customer `/customer/agreement` desktop & mobile (`390x844`) V2 agreement review and Revision 1 revision request (`Please confirm stage power backup timing` → `REJECTED`).
  5. Admin Revision 2 re-issuance (`5e7a37e9-8965-4e8d-a810-fc4790d9613f`), customer `Review document` + `Sign agreement` → `Sign & Confirm` (`ACCEPTED`). Verified zero horizontal overflow on desktop (`innerWidth: 1440`, `scrollWidth: 1425`) and mobile (`innerWidth: 390`, `scrollWidth: 390`).
  6. Admin accepted view (`Agreement: ACCEPTED`, `Move to Draft` absent/locked, `Save draft` disabled) and `Email Agreement Copy` confirmation (`Verified agreement copy emailed`). *(In the browser script, the alternate-email input placeholder displayed the customer email rather than `/recipient email/i`, so alternate-email routing was additionally confirmed in automated HTTP Section 4B/4C tests; console had only expected external MSG91 OTP widget init errors offline and initial unauthenticated `/api/auth/refresh` 401 prior to login; zero 5xx HTTP responses.)*
- **Matching Quotation & V2 Agreement Samples Inspected (HTML + PDF, 3 A4 pages each):**
  - `sample_structured_quotation.html` (`1,732,110` bytes, SHA-256 `4bacff6b5eb91142ffa1ba51a4549276de1e02943a3fd557a70cfc565484b940`)
  - `sample_structured_quotation.pdf` (`1,129,497` bytes, SHA-256 `513fd0ad4218a9e66f4e4942f0bdd544be981e30fa51e1529a6cc35539c915af`)
  - `sample_structured_agreement_v2.html` (`1,734,635` bytes, SHA-256 `1c62554d0d2c62c8363feae3c14d6f707f8c255ee710dee21dc1a52c123ea8ec`)
  - `sample_structured_agreement_v2.pdf` (`1,132,327` bytes, SHA-256 `5faf07aa7173862b0af8d6353fef5e730ff9c940ae0ba26fca886a53cfca79a6`)
  - Both formats match `₹2,44,125.00`, repeated multi-page table headers, preserved service specifications/components/inclusions/exclusions, `50% advance on confirmation, 40% on event date morning, 10% upon event completion.` on the V2 Agreement, zero private-note leakage, and byte-identical SHA-256 hashes with stored PostgreSQL `AgreementRevision` columns.
- **Post-QA Database Cleanup:** Deleted QA fixture quotation `e07c4017-86ea-4272-a01a-d2d2eb92b77d`, sections (`3`), items (`6`), and revisions (`2`); confirmed `remainingQ === 0` and `remainingRev === 0`.

### 3.5 Database & Historical Artifact Preservation (M2-F04)
- **Start Baseline:** `2026-12-24T12:09:22.479Z` (`localhost/thankam_events`, `11` migrations, `152` artifacts)
- **End Baseline:** `2026-12-24T13:35:18.320Z` (`localhost/thankam_events`, `11` migrations, `152` artifacts)
- **Diff Check:** Distinct timestamps (`true`), **`0` row-count differences** (`User: 3, Category: 50, Item: 660, Menu: 1, Quotation: 4, QuotationItem: 14, QuotationSection: 0, AgreementRevision: 0, Setting: 1`), **`0` table fingerprint differences** across all 9 tables, and identical `152`-file C/D artifact inventory SHA-256 (`58333103176ed70345db5fd538c59f194dc5761099bb6bd70f1bc18087301031`).
