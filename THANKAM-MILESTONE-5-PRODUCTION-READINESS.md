# THANKAM EVENTS — MILESTONE 5: FINAL PRODUCTION READINESS REPORT

**Repository:** `E:\Thankam-Events\thankam_events`  
**Mode:** Local completion, verification, isolated QA, and deployment-readiness packaging ONLY  
**Production Changes Made:** None (zero production server, database, DNS, credentials, config, or customer notification changes)  
**Feature Gate Default:** `QUOTATION_PRESENTATION_FOUNDATION` remains **disabled (`false`) by default** (`apps/api/.env` omits it; enabled temporarily ONLY in isolated QA port `4010`)  

---

## 1. Executive Recommendation: **CONDITIONAL GO FOR STAGING CUTOVER / NO-GO FOR IMMEDIATE PRODUCTION ACTIVATION**

- **Core Application, Catalog & Agreement Lifecycle Readiness:** **VERIFIED LOCALLY.** All `147/147` backend tests (`32` files), `16/16` frontend tests, clean API/Web builds, isolated clean-slate migration (`13/13`), full `pg_dump`/`pg_restore` parity (`15/15` byte-identical tables), HTTP/RBAC integration QA, and real-browser desktop/mobile walkthrough passed cleanly.
- **Why Immediate Unsupervised Production Deployment / Flag Activation Is NO-GO Today:**
  1. **Production Environment & Asset Prerequisites Not Authorized/Verified:** Real MSG91 OTP/email, Fast2SMS, and SMTP credentials/DNS/TLS cannot be exercised locally; fallback SMTP in [`email.service.ts`](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/notifications/email.service.ts#L54-L56) uses `rejectUnauthorized: false`; and `Setting ('company').value.logoUrl` currently stores `http://localhost:4000/uploads/1779547917732-656358063.png` (refused outside port `4000` in browser QA).
  2. **Future Live-Counter Conversion Gate (`BLOCKED` / Deferred):** `Beeda / Paan Counter`, `Live Noodles Counter`, and `Live Pasta Counter` remain active Food placeholders under an unconditional backend block until public customer-portal `EventServiceCatalogItem` discovery/request support is built.
- **Separately Authorized Staging Release:** Once the pre-cutover items in Sections 4 and 6 are satisfied in an authorized staging environment, the codebase is ready for controlled staging sign-off followed by phased production cutover.

---

## 2. Locked Baseline & Final Preservation Verification (`15/15` Byte-Identical)

Captured before Milestone 5 edits in [`m5-locked-and-final-baseline.json`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-locked-and-final-baseline.json) (`sha256: dd70f2c9fe4e5db77e537b703f769a98a6fb3757cf8cdd5794be99863f45963a`) and re-verified **after** all Milestone 5 edits, full regression runs, builds, and browser QA cleanup:

- **Target DB Verified:** `localhost/thankam_events` (`matchedStep3PostFingerprintsExact: true`, `finalBaseline15of15ByteIdentical: true`).
- **Catalog Inventory:** `75` categories, `660` catalog IDs (**`602` active Food = `543` `GENERAL` / `59` `SADYA`**, `25` inactive duplicate Food, `33` active non-Food), `22` `ItemAlias`, `15` `ItemCategoryVisibility`, `0` `EventServiceCatalogItem`.
- **Business & Integrity Inventory:** `4` historical quotations, `14` quotation lines, `1` menu (`4` items), `2` settings (`company` + `25`-key `catalog_reconciliation_merge_ledger`), `13` migrations, `152` `phase-2d5-3c`/`3d` historical artifacts (`sha256: 0504f19dd1d0a513af7ca9bcfa69143051349e92bf8d7656dbfa9aded7947bd7`, `796` broader files in `artifacts/`), `0` residual test records, and `0` orphan private reference images.
- **Held Records Unchanged:** All `5` held duplicate groups (`D004`, `D011`, `D015`, `D018`, `D019`), `Chocolate Fountain`, category exceptions, and all `3` live-counter Food items remain active and untouched.

| Table | Locked & Final Count | Locked & Final Raw SQL SHA-256 |
|---|---|---|
| `User` | `3` | `1ec55f3b3a33c08e3fb508ff5e260795a21532f6d84999538bf4fe1e48921ac0` |
| `Category` | `75` | `5be967342f3f3d3529098d398d960d16230d766a6216acec719cb48ea60750e0` |
| `Item` | `660` | `f57225ec0952d8d27f42e1a9044ecfd93d5d071ac61ebd42eeb554b0d571d3e8` |
| `ItemAlias` | `22` | `f69e2907748ef426f009f7934f7d9462b61f0f8d3952944f691a51332902ed0b` |
| `Menu` | `1` | `1f1e381168bf84685abb1c5f4b822caf842b6e1506abe79cadbf68701a798fcf` |
| `MenuItem` | `4` | `06bdf6a0a3dc10173e0a73e04688afcd83681c8398889091b597fa4756a17e1f` |
| `Quotation` | `4` | `c064efe7de4646e192f899df3abb3121c19809509efab702b8eaff66034f380c` |
| `QuotationItem` | `14` | `c31d4922e6356dd8ebe3cd98e83d5c3fa502775ad6f08fb94ece3694cbd48cf0` |
| `QuotationSection` | `0` | `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945` |
| `AgreementRevision` | `0` | `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945` |
| `Setting` | `2` | `e05e25c418c24210a9877114f6e54df2230623aff1484c1a89d18cbfc8ace699` |
| `EventQuotationTemplate` | `0` | `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945` |
| `ReferenceImageAsset` | `0` | `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945` |
| `ItemCategoryVisibility` | `15` | `4ae0f1e2905c09c5e03a65fe3cdbf9a6ec1e5d8328b7ecfaf20c35b8e2eef253` |
| `EventServiceCatalogItem` | `0` | `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945` |

---

## 3. Release Blocker Corrections & Consolidated M1–M4 Finding Review

### 3.1 Blocker #1 — M3 Custom Payment Negation & Contradiction Hardening (**FIXED**)
- **Root Cause:** Previously, `"50% advance on confirmation, 50% not payable on event completion."` matched payment intent + timing + percentages (`50% + 50% = 100%`) in `evaluatePaymentTerms()` and returned `VALID`.
- **Fix Applied:** Added `PAYMENT_NEGATION_OR_CONTRADICTION_PATTERN`, `PAYMENT_APPROX_OR_RANGE_PATTERN`, and `PAYMENT_DISJUNCTIVE_OR_PATTERN` in [`agreement-snapshot-v2.ts`](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-snapshot-v2.ts#L98-L115), checked across both sentence and split sub-clause evaluation while preserving non-payment clauses (`non-refundable`, `10% early-bird discount`, `5% GST extra`, `25% cancellation fee`).
- **Verification:** Expanded [`agreement-milestone3.test.ts`](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-milestone3.test.ts#L1200-L1375) (`9/9` passed) to prove `"50% advance on confirmation, 50% not payable on event completion."` plus `&`/waiver/optional/disjunctive/approximate terms fail closed across **both legacy V1 and structured V2** preview/PDF/initiation paths without falling back to company defaults, while preserving `"50% non-refundable advance on confirmation, 50% on event completion."`, `50/40/10` default, INR, mixed, and remaining-balance schedules, and leaving historical revisions untouched.

### 3.2 Blocker #2 — M4 Unconditional Live-Counter Conversion Gate (**FIXED**)
- **Root Cause:** Previously, omitting `requireCustomerPortalDiscovery`, setting it `false`, or having sibling items remain in a category allowed `CONVERT_TO_LIVE_COUNTER` to evaluate `READY`, and active `CONVERT_TO_LIVE_COUNTER` did not require explicit non-negative `expected*RefCount` fields or check `quotationItems` references.
- **Fix Applied:** Added `CUSTOMER_PORTAL_EVENT_SERVICE_WORKFLOW_SUPPORTED = false` in [`catalog-reconciliation.ts`](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/items/catalog-reconciliation.ts#L10-L16) and hardened `CONVERT_TO_LIVE_COUNTER` (`catalog-reconciliation.ts#L842-L975`) to require explicit non-negative `expectedMenuRefCount`, `expectedQuotationRefCount`, `expectedTemplateRefCount`, and `expectedEventServiceRefCount`, block any stranded references (`menu`, `quotation`, `template`, `eventService`), match `preConversionRefs` on ledger retries, and unconditionally block active Food conversions regardless of `requireCustomerPortalDiscovery` or sibling items until public portal discovery → named request → staff identity exists.
- **Verification:** Updated [`catalog-milestone4.test.ts`](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/items/catalog-milestone4.test.ts#L168-L188) (`6/6` passed): verified Test 1 reflects canonical Step 3 `Filter Coffee`/`Puttu`/`Tea` + historical aliases + held active counters; fixed Test 3 cleanup (`$executeRaw` restoring exact `Setting.updatedAt` timestamp); verified single & batched conversions (`Beeda / Paan Counter`, `Live Noodles Counter`, `Live Pasta Counter`), omitted/`false` flags, non-empty category siblings, and stranded refs all return `BLOCKED` / `409 ConflictException`.

### 3.3 Additional UI Defect Fixed During QA — `LuxurySelect` Keyboard & Accessibility (**FIXED**)
- **Root Cause:** During live browser QA, [`luxury-select.tsx`](file:///E:/Thankam-Events/thankam_events/apps/web/src/components/ui/luxury-select.tsx#L236-L258) rendered dropdown `<div role="option">` items without `<button>`/`tabIndex`/keyboard activation, blocking keyboard and accessibility-tree selection on Customer Portal `Event Type *` & `Venue *`.
- **Fix Applied:** Switched option items to `<button type="button" role="option" aria-selected={isSelected}>`, verified live request `Q-2026-0025` submission in Chrome, and re-verified Web `tsc`, Vite build, and `16/16` frontend unit tests cleanly.

### 3.4 M1–M4 Consolidated Findings & Technical Debt Register

| ID / Area | Severity | Current Status | Evidence & Production Requirement |
|---|---|---|---|
| **M3-F01 Negation/Ambiguity** | Critical (Was Blocker) | **RESOLVED (Local)** | Fixed in `agreement-snapshot-v2.ts`; legacy & structured initiation reject negated/contradictory terms (`400`). |
| **M4 Step 3 Live Counters** | High (Conversion Gate) | **BLOCKED / HELD INTACT** | Unconditionally gated in `catalog-reconciliation.ts`; requires public `EventServiceCatalogItem` discovery/request UI before any future conversion. |
| **M1/M2 HTML Escaping & Payment Wording** | Closed | **VERIFIED PASS** | `<script>` XSS escaped as `&lt;script&gt;` in legacy HTML; M2/M3 payment wording verified in HTTP + browser QA. |
| **M3 PNG/JPEG & Asset Retention** | Closed | **VERIFIED PASS** | Polyglot PNG upload rejected (`400`); `agreement-milestone3.test.ts` (9/9) retains strict `tolerantDecoding: false` & fail-closed deletion guards. |
| **M1–M4 Version Conflict & Immutability** | Closed | **VERIFIED PASS** | Stale `expectedUpdatedAt` / `reviewVersion` rejected (`409`); post-accept mutation rejected (`409`). |
| **`company.logoUrl` Hardcoded Localhost** | High (Env Config) | **STAGING/PROD ACTION REQUIRED** | `Setting ('company').value.logoUrl` is `http://localhost:4000/uploads/...` (`ERR_CONNECTION_REFUSED` on other ports). Update to production URL or `/uploads/...` before cutover. |
| **SMTP `rejectUnauthorized: false` & CORS LAN Regex** | Medium (Security Debt) | **RECORDED DEBT** | `email.service.ts#L55` disables TLS cert verification on SMTP fallback; `main.ts#L29-L40` permits RFC1918 LAN regex in CORS regardless of `NODE_ENV`. Harden before external internet exposure. |
| **Root `.env` Duplicate & Client MSG91 Auth** | Medium (Ops Debt) | **STAGING/PROD ACTION REQUIRED** | Both root `.env` & `apps/api/.env` exist; client browser logged `[MSG91 OTP] Failed to initialize` with test/dev config. Configure valid prod MSG91 keys & verify live SMS/WhatsApp/SMTP in staging. |
| **Customer Portal `/portal` vs `/customer/portal` Alias** | Low (Non-critical UX) | **DEFERRED DEBT** | Active routes are `/customer/portal` and `/login`; `/portal` and `/admin/login` return 404. No broken app links internally, record for external marketing links. |

---

## 4. Final Integrated Local QA Summary (HTTP + Browser Desktop & Mobile)

### 4.1 Builds & Automated Regression Suites (Executed After Final Edits)
- **Builds & Typechecks ([`m5-builds-and-web-tests.txt`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-builds-and-web-tests.txt)):** `npm --workspace=@thankam/api run build` (`exit=0`), `npx --workspace=@thankam/web tsc --noEmit` (`exit=0`), `npm --workspace=@thankam/web run build` (`exit=0`).
- **Frontend Tests:** **`16/16` passed** (`approved-naming-search.test.ts`, `quotation-builder-helpers.test.ts`, `structured-builder-model.test.ts`; `0` failed, `0` skipped).
- **Backend Regression Suite ([`m5-backend-regression.txt`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-backend-regression.txt), [`m5-backend-regression-summary.json`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-backend-regression-summary.json)):** **`147/147` passed across `32/32` files (`0` failed, `0` skipped)** after all backend fixes, preserving `15/15` DB fingerprints byte-for-byte.

### 4.2 Isolated HTTP/RBAC/Feature-Gate Integration QA ([`m5-api-integration-qa.json`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-api-integration-qa.json))
Executed against disposable `thankam_events_m5_qa` on `http://127.0.0.1:4010` with external SMS/SMTP keys emptied:
- **Disabled Flag (`QUOTATION_PRESENTATION_FOUNDATION` unset):** `GET /api/quotations/presentation-capability` → `structuredDrafts: false`; structured draft `POST` & `GET /api/quotations/event-templates` both fail closed (`400`).
- **Role & Auth Separation:** `POST /api/auth/login` (real `ADMIN` + `STAFF` bcrypt auth) & `/api/portal/auth/request-otp` → dev-sink OTP → `verify-otp` (`CUSTOMER` JWT). `/api/event-services` returns `401` (unauth / customer token), `200` (`STAFF` read), `403` (`STAFF` write).
- **Enabled QA Lifecycle Pass:** Active alias search (`Filter Coffee (Live)` → 1 canonical `Filter Coffee`); customer request (`Puttu` + `Beeda / Paan Counter`); legacy HTML XSS escaped; structured quotation + `save-as-template` + PNG upload + polyglot PNG reject (`400`); negated payment terms blocked (`400`); stale `expectedUpdatedAt` & `reviewVersion` rejected (`409`); `privateOperationalNotes` excluded from customer view; cross-customer access denied (`404`); quotation PDF (`1,127,351` bytes, `%PDF`); agreement issued & accepted (`1,130,016` bytes PDF, `%PDF`); post-accept `PATCH` blocked (`409`).

### 4.3 Authenticated Browser QA (Desktop `1440x900` & Mobile `390x844`)
Executed against Vite `http://localhost:5179` + QA API `http://localhost:4010` (`thankam_events_m5_qa`), using real login forms (`/login` and `/customer/portal` OTP `4239` from dev sink):
- **Customer Flow (`9895111001`):** Search `"Filter Coffee"` / `"Filter Coffee (Live)"` returned `1` canonical dish (`Filter Coffee`); selected `"Puttu"` + `"Beeda / Paan Counter"`; submitted `Q-2026-0025`; verified `Q-2026-0025` & accepted structured `Q-2026-0024` (`Heritage Breakfast Package`, `Live Appam Counter Setup`, reference image, signed Agreement HTML `₹94,500.00`, `50/40/10` terms) on `/customer/track` & `/customer/agreement`. Mobile `390x844` rendered cleanly.
- **Admin Flow (`admin@thankamevents.in`):** Verified `Q-2026-0025` in `/admin/customer-requests` (both `Puttu` and `Beeda / Paan Counter` visible to staff); verified `Q-2026-0014` structured preview & alternate-email UI (`Recipient email address`, `Email Quotation`) on `/admin/quotations` (desktop & `390x844` mobile).
- **Saved Screenshots (in `m5-review-logs/` & review ZIP):** [`m5-qa-portal-desktop.png`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-qa-portal-desktop.png), [`m5-qa-portal-mobile.png`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-qa-portal-mobile.png), [`m5-qa-admin-requests-desktop.png`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-qa-admin-requests-desktop.png), [`m5-qa-admin-request-review-desktop.png`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-qa-admin-request-review-desktop.png), [`m5-qa-admin-quotations-desktop.png`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-qa-admin-quotations-desktop.png), [`m5-qa-admin-quotations-mobile.png`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-qa-admin-quotations-mobile.png).

---

## 5. Repository-Specific Deployment & Rollback Runbook (Redacted)

### 5.1 Environment Variables & Defaults (Secrets Redacted)
- **Required Runtime Secrets/URLs (`apps/api/.env`):** `NODE_ENV=production`, `API_PORT=4000`, `APP_URL`, `FRONTEND_URL`, `FRONTEND_URLS` (comma-separated HTTPS origins), `DATABASE_URL` (PostgreSQL 16+), `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES=15m`, `JWT_REFRESH_EXPIRES=7d`, `CUSTOMER_PORTAL_JWT_SECRET`, `CUSTOMER_PORTAL_JWT_EXPIRES=7d`, `BCRYPT_ROUNDS=12`, `GST_PERCENT_DEFAULT=5`.
- **Feature Gate Default:** Omit `QUOTATION_PRESENTATION_FOUNDATION` or set `QUOTATION_PRESENTATION_FOUNDATION=false` during initial cutover; enable (`true`) only after dedicated staging validation of structured workflow.
- **Persistent Storage & Proxy Limits:** `UPLOAD_LOCAL_DIR=uploads` (persistent volume mounted at `/uploads/` static route), `REFERENCE_IMAGE_DIR` (private volume **outside** public static `/uploads/`, default `../private-storage/reference-images`), `UPLOAD_MAX_FILE_SIZE_MB=50` (API `main.ts` accepts `50mb`; reverse proxy `client_max_body_size` must exceed `50m`).
- **Notifications / OTP (Staging/Prod Approval Required):** `MSG91_AUTH_KEY`, `MSG91_WIDGET_ID`, `MSG91_TOKEN_AUTH`, `MSG91_SMS_OTP_TEMPLATE_ID` (or `MSG91_SMS_SENDER_ID`), `MSG91_FROM_EMAIL`, `MSG91_FROM_NAME`, `MSG91_EMAIL_TEMPLATE_ID`, `FAST2SMS_API_KEY`, optional SMTP fallback (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME`). **Never** set `ALLOW_OTP_DEV_FALLBACK` in production.
- **Web Build Env (`apps/web`):** `VITE_API_URL` (public HTTPS `/api` URL baked at `vite build`), `VITE_UPLOAD_MAX_FILE_SIZE_MB`, `VITE_THANKAM_FACEBOOK_URL`.

### 5.2 Build, Migration Ordering & Release Sequence
1. **Preflight Backup (Mandatory before any migration):**
   `pg_dump -Fc -d "<TARGET_DB>" -f thankam_events_pre_release.dump` (verify non-zero size & SHA-256).
2. **Build Artifacts:**
   - Root: `npm run build` (`npm --workspace @thankam/api run build` → `prisma generate && nest build`; `npm --workspace @thankam/web run build` → `tsc -b && vite build`).
   - Serve `apps/web/dist` behind HTTPS reverse proxy (Nginx/Caddy) routing `/api/*` and `/socket.io/*` (WebSocket upgrade) and `/uploads/*` to Node (`127.0.0.1:4000`, `app.setGlobalPrefix('api')`).
3. **Database Migrations (Strict Rule):**
   - Run `npm --workspace=@thankam/api run prisma:deploy` (`prisma migrate deploy` across all `13` migrations).
   - **DO NOT run `npm --workspace=@thankam/api run deploy` directly** because its script chains `fix-units.ts`, which mutates existing item unit labels; run `prisma:deploy` and `start:prod` (`node dist/main`) explicitly.
4. **Post-Deploy Verification & Health:**
   - Confirm `GET /api/health` → `200 { status: "ok" }`, `GET /api/quotations/presentation-capability` matches intended flag state, zero 5xx logs, and private `REFERENCE_IMAGE_DIR` is non-public (not under `/uploads/`).

### 5.3 Isolated Migration, Backup & Restore Rehearsal Proof ([`m5-migration-backup-restore-rehearsal.txt`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-migration-backup-restore-rehearsal.txt))
- **Clean-Slate Migration Rehearsal:** Applied all `13` migrations sequentially to empty `thankam_events_m5_qa` via `prisma migrate deploy` (`exit=0`) and verified `prisma migrate status` (`Database schema is up to date!`).
- **Backup & Restore Rehearsal:** Captured `pg_dump -Fc` (`198,432` bytes, `sha256: e1b44bf02ea0942bd45bb973d10e4f1e2283d63f858808d80477f51cf447981e`), restored into recreated `thankam_events_m5_qa` via `pg_restore --clean --if-exists --no-owner --no-privileges` (`exit=0`), verified `prisma migrate status` (`exit=0`), and proved **15/15 tables & 13 migrations matched real `thankam_events` byte-for-byte** without touching real DB.

### 5.4 Rollback Triggers & Tested Recovery Path
- **Triggers:** Any `prisma migrate deploy` failure, `GET /api/health` non-200, 5xx spike on `/api/quotations/*` or `/api/portal/*`, broken agreement HTML/PDF checksums, or unexpected leak of private notes/images.
- **Application Rollback:** Stop Node `dist/main`, keep `QUOTATION_PRESENTATION_FOUNDATION=false` (default safe legacy mode), restore prior build artifact (`apps/api/dist` & `apps/web/dist`), restart service, re-verify `/api/health`.
- **Database Restore Path (Non-Destructive):** Restore verified `pg_dump -Fc` snapshot to a verification/recovery target via `pg_restore` (or coordinated maintenance-window restore after stopping writers) — never run destructive `prisma migrate reset` or unverified down-migrations.

### 5.5 Locally Proven vs. Staging/Production-Required Matrix

| Readiness Check | Local Proof Status | Requires Authorized Staging / Prod Access |
|---|---|---|
| Schema migrations (`13`), `pg_dump`/`pg_restore`, 15-table hash parity | **PROVEN** | Target managed PG backup policy, PITR, disk capacity check |
| API & Web builds, `147/147` backend + `16/16` frontend tests | **PROVEN** | Reverse proxy TLS certs, HTTP->HTTPS, `client_max_body_size > 50m`, WebSocket proxy |
| Structured docs, PDFKit fonts/rupee, SHA-256 revision immutability | **PROVEN** | Update `Setting('company').logoUrl` away from `http://localhost:4000`, verify persistent volume mount for `REFERENCE_IMAGE_DIR` & `UPLOAD_LOCAL_DIR` |
| Auth/RBAC, cross-customer denial, XSS escaping, M3 negation block | **PROVEN** | Production secrets rotation, CORS strict HTTPS origin (`main.ts`), SMTP `rejectUnauthorized: true` |
| OTP / Email / SMS live provider delivery | **DEV SINK ONLY** | Real MSG91 DLT/widget token & SMTP relay end-to-end delivery test on staging |

---

## 6. Release Checklist & Review Archive Checksums

| Check Item | Classification | Evidence / Notes |
|---|---|---|
| Locked M4 baseline preserved (`15/15` tables, `13` migrations, `152` artifacts) | **PASS** | [`m5-locked-and-final-baseline.json`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-locked-and-final-baseline.json) |
| Full backend (`147/147`, `32` files) & frontend (`16/16`) regressions + clean builds | **PASS** | [`m5-backend-regression.txt`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-backend-regression.txt), [`m5-builds-and-web-tests.txt`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-builds-and-web-tests.txt) |
| M3 custom payment negation & ambiguity blocker (`50% not payable`, legacy + V2) | **PASS** | [`agreement-snapshot-v2.ts`](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-snapshot-v2.ts), [`agreement-milestone3.test.ts`](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-milestone3.test.ts) |
| M4 unconditional live-counter conversion protection | **PASS** | [`catalog-reconciliation.ts`](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/items/catalog-reconciliation.ts), [`catalog-milestone4.test.ts`](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/items/catalog-milestone4.test.ts) |
| Integrated HTTP + real desktop/mobile browser QA (customer OTP → request → admin → agreement) | **PASS (Dev Sink)** | [`m5-api-integration-qa.json`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-api-integration-qa.json) + `6` screenshots; `luxury-select.tsx` fixed |
| Clean-slate migration (`13`) + `pg_dump` / `pg_restore` rehearsal | **PASS** | [`m5-migration-backup-restore-rehearsal.txt`](file:///E:/Thankam-Events/thankam_events/m5-review-logs/m5-migration-backup-restore-rehearsal.txt) |
| Live-counter Food → EventService conversions (`Beeda`, `Noodles`, `Pasta`) | **BLOCKED** | Blocked unconditionally until public `EventServiceCatalogItem` discovery/request portal workflow exists |
| Live MSG91 SMS/WhatsApp & SMTP email external delivery + prod CORS/TLS/logoUrl update | **DEFERRED (Staging/Prod Gate)** | Requires authorized staging/prod credentials, `logoUrl` update, and SMTP/CORS hardening |
| `QUOTATION_PRESENTATION_FOUNDATION` live activation | **DEFERRED** | Remains `false` by default until explicitly authorized after staging verification |

### Milestone 5 Review Package (`THANKAM-MILESTONE-5-REVIEW.zip`)
Contents (`18` entries — modified source/tests, logs, QA JSON, locked/final baseline JSON, rehearsal log, `6` browser screenshots, and this readiness report):
- `apps/api/src/modules/quotations/agreement-snapshot-v2.ts` (`78,752` bytes, `sha256: 5a4cc28d10e0dd0dd8868b9d6cc83b15a28a052cb73d294908e4286f3c97e15a`)
- `apps/api/src/modules/quotations/agreement-milestone3.test.ts` (`95,655` bytes, `sha256: c17af39d2b589fc3fe33dfff4c396931b4608a184444723eb50633c73d544b8a`)
- `apps/api/src/modules/items/catalog-reconciliation.ts` (`60,140` bytes, `sha256: da605b3d26df22209ad5fbc6c7149e884686649dee6bdb07c8b61455ee894967`)
- `apps/api/src/modules/items/catalog-milestone4.test.ts` (`77,195` bytes, `sha256: ac892efaa4fcb12d3a9f24d40634da55e2195855f9181b46ea816d65ef03ce83`)
- `apps/web/src/components/ui/luxury-select.tsx` (`9,505` bytes, `sha256: bf73605e55a4ccd569b10cb13167242d72eea13afa5e0e554a99aaed7c6eaa3c`)
- `m5-review-logs/m5-builds-and-web-tests.txt` (`4,891` bytes, `sha256: c802002c5a3bdeffe11db245057ed7816a7128489cc8501b850bbd376d4ffcef`)
- `m5-review-logs/m5-backend-regression.txt` (`34,700` bytes, `sha256: bf05e3529722b0c1931ca18585899863d94b141b62f3a391a7ac2a828608e655`)
- `m5-review-logs/m5-backend-regression-summary.json` (`6,715` bytes, `sha256: f42ec4ea45d9c1b728156e354e39e3ed85161d98a1bdd661bf46f54371466216`)
- `m5-review-logs/m5-migration-backup-restore-rehearsal.txt` (`3,235` bytes, `sha256: e3b522d48d7a66ed59e95df037fa5101af2edd907b914baec942e62f1bd6bddf`)
- `m5-review-logs/m5-api-integration-qa.json` (`1,314` bytes, `sha256: 896be0b59baf545bbd0a1781a620b3e20f845f684da1dcb64106cd210c4001d7`)
- `m5-review-logs/m5-locked-and-final-baseline.json` (`2,429` bytes)
- `m5-review-logs/m5-qa-portal-desktop.png`, `m5-qa-portal-mobile.png`, `m5-qa-admin-requests-desktop.png`, `m5-qa-admin-request-review-desktop.png`, `m5-qa-admin-quotations-desktop.png`, `m5-qa-admin-quotations-mobile.png`
- `THANKAM-MILESTONE-5-PRODUCTION-READINESS.md`
