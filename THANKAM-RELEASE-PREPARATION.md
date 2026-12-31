# THANKAM EVENTS — RELEASE PREPARATION REPORT
**Security, Infrastructure, Recovery & Staging Deployment Readiness**

- **Repository:** `E:\Thankam-Events\thankam_events`
- **Execution Mode:** Strictly local release preparation (zero staging/production deployments, zero live database/catalog/company-row mutations, `QUOTATION_PRESENTATION_FOUNDATION=false` by default)
- **Readiness Determination:** **CONDITIONAL HOLD / BLOCKED FOR UNATTENDED CLEAN-SLATE STAGING** pending an authorized additive Prisma migration for `"Quotation"."customerEmail"` and external staging environment provisioning (see Section 7 & Section 10).

---

## 1. Security Hardening Summary & Verification Results

### A. SMTP TLS Certificate Verification ([email.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/notifications/email.service.ts))
- Replaced `rejectUnauthorized: false` with `buildSmtpTransportConfig()`, enforcing `tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', servername: host }`.
- Uses `secure: true` for port `465` and `requireTLS: true` (`secure: false`) for STARTTLS ports (e.g. `587`), preventing silent plaintext downgrade.
- Explicitly throws and records `smtpConfigError` (and returns `{ success: false, method: 'NONE' }`) if `SMTP_TLS_REJECT_UNAUTHORIZED=false` is configured.
- Sanitizes outbound error strings via `sanitizeNotificationError()` to prevent credential/secret leakage in logs.
- **Verification Scope:** Covered by `release-preparation-security.test.ts` (tests 1 and 5: strict config enforcement, refusal when insecure override is set, secret non-leakage, and `nodemailer.createTransport(...).verify()` rejecting an unverified/closed TLS peer). **External CA-signed staging/production SMTP handshake was not executed locally** because live SMTP credentials are not configured.

### B. Strict Origin Allowlists for HTTP, WebSockets & Static `/uploads/` ([cors-config.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/common/utils/cors-config.ts), [main.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/main.ts), [quotations-workflow.gateway.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations-workflow.gateway.ts))
- Introduced shared origin validation (`parseAllowedCorsOrigins`, `isAllowedCorsOrigin`, `createCorsOriginCallback`, `isLocalOrPrivateHost`, `isStrictDeploymentMode`).
- When `NODE_ENV=production`, `NODE_ENV=staging`, or `STRICT_CORS_ORIGINS=true`, startup fails closed on missing `FRONTEND_URLS`/`FRONTEND_URL`, `*`, trailing slashes, paths/queries, non-`https://` schemes, `localhost`/`127.0.0.1`, or RFC1918 LAN IPs.
- Replaced Socket.IO `cors: { origin: true, credentials: true }` on `QuotationsWorkflowGateway` with `createCorsOriginCallback()`.
- Replaced `Access-Control-Allow-Origin: *` on Express static `/uploads/` in `main.ts` with exact allowed `Origin` reflection, `Vary: Origin`, and `X-Content-Type-Options: nosniff`.
- **Verification:** Covered by `release-preparation-security.test.ts` (tests 2 and 5) plus live HTTP verification against the disposable QA server on port `4011` (`http://localhost:5180` -> `200`, `Access-Control-Allow-Origin: http://localhost:5180`; disallowed `https://evil-attacker.test` -> `500`, `Access-Control-Allow-Origin: null`).

### C. OTP Fallback Hardening ([quotations.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts))
- When `NODE_ENV === 'production'`, `requestCustomerOtp()` unconditionally throws `BadGatewayException` if MSG91 fails, ignoring `ALLOW_OTP_DEV_FALLBACK` and storing zero fallback OTP rows (`createdOtpRows === 0` verified in `release-preparation-security.test.ts`).
- `staging` / other strict modes also fail closed unless explicitly opted in.
- **Verification Scope:** Unit-verified with mocked offline MSG91 provider (`release-preparation-security.test.ts` test 3). Live MSG91 SMS/email OTP delivery was not run (`[MSG91 OTP] Failed to initialize: Error: AuthenticationFailure` observed cleanly on unconfigured local QA browser run).

### D. Sanitized Environment & Deployment Templates
- Added [apps/api/.env.example](file:///E:/Thankam-Events/thankam_events/apps/api/.env.example), [apps/api/.env.staging.example](file:///E:/Thankam-Events/thankam_events/apps/api/.env.staging.example), [apps/api/.env.production.example](file:///E:/Thankam-Events/thankam_events/apps/api/.env.production.example), [deploy/nginx-thankam.conf.example](file:///E:/Thankam-Events/thankam_events/deploy/nginx-thankam.conf.example), and [deploy/thankam-api.service.example](file:///E:/Thankam-Events/thankam_events/deploy/thankam-api.service.example) containing placeholder values only (zero real secrets).

---

## 2. Branding URL Normalization & Targeted Browser Verification

- **Database State Left Untouched:** Local `Setting('company')` still holds `logoUrl: "http://localhost:4000/uploads/1779547917732-656358063.png"` and `faviconUrl: "http://localhost:4000/uploads/1779547938392-731351778.png"`.
- **API Normalization ([quotations.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts), [settings.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/settings/settings.service.ts), [quotation-document-tokens.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotation-document-tokens.ts)):**
  - `resolveCompanyAssetUrl()` rewrites stale `http://localhost` / `127.0.0.1` `/uploads/...` or `/assets/...` URLs onto `PUBLIC_ASSET_ORIGIN` (or non-local `APP_URL`, else relative path) without mutating stored database records, while preserving rejection of unsafe `javascript:` URIs.
  - `SettingsService.upsert()` rejects saving `localhost` / private IP `logoUrl`, `faviconUrl`, `app`, or `website` when `isStrictDeploymentMode()` is active.
  - `prepareLocalLogoDataUri()` supports explicit `THANKAM_BRANDING_DIR` via `loadApprovedLogoFromRoot` and embeds clean PNG data URIs into structured Quotation and Agreement HTML/PDFs; legacy PDFs (`quotation-pdf.service.ts`) load `Thankam_Logo.png` from local disk with zero HTTP fetch.
- **Frontend Normalization ([media-url.ts](file:///E:/Thankam-Events/thankam_events/apps/web/src/utils/media-url.ts), [customer-layout.tsx](file:///E:/Thankam-Events/thankam_events/apps/web/src/pages/customer/customer-layout.tsx), [track.tsx](file:///E:/Thankam-Events/thankam_events/apps/web/src/pages/customer/track.tsx)):**
  - `toMediaUrl()` extracts `/uploads/...` and `/assets/...` from any stale `http://localhost:<port>` or `127.0.0.1:<port>` URL and resolves `/uploads/...` via active `VITE_API_URL` origin while keeping `/assets/...` local; `CustomerHeader` adds an `onError` fallback to `/assets/img/Thankam_Logo.png`.
- **Targeted Disposable Browser QA (API port `4011` against cloned `thankam_events_rp_qa`, Vite port `5180`, `QUOTATION_PRESENTATION_FOUNDATION=false`):**
  - `/customer/portal` Desktop (`1280x800`): Header logo normalized from DB's `http://localhost:4000/uploads/1779547917732-656358063.png` to `http://localhost:4011/uploads/1779547917732-656358063.png` (`HTTP 200`, `1917x1919`, `complete: true`); zero `localhost:4000` requests, zero `ERR_CONNECTION_REFUSED`, and all 9 above-the-fold images loaded cleanly ([rp-browser-desktop-branding.png](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-browser-desktop-branding.png)).
  - `/customer/portal` Mobile (`390x844`): Clean responsive layout, `innerWidth: 390`, `scrollWidth: 390`, zero horizontal overflow, header logo `34x34` loaded cleanly ([rp-browser-mobile-branding.png](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-browser-mobile-branding.png)).
  - `/customer/track` redirected to `/customer/login?next=quotation` with logo loaded from `http://localhost:4011/uploads/1779547917732-656358063.png` and zero `localhost:4000` requests (note: bare `/track` renders `Page Not Found` as expected).

---

## 3. Persistent Storage & Startup Isolation Verification

- Added `assertStorageDirectoriesIsolated(publicUploadDir, privateReferenceDir)` in [upload-path.util.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/common/utils/upload-path.util.ts) and invoked it unconditionally during `bootstrap()` in [main.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/main.ts).
- Fails fast if `UPLOAD_LOCAL_DIR` and `REFERENCE_IMAGE_DIR` are identical or nested inside one another (case-insensitive check on Windows).
- Live disposable HTTP test confirmed private sentinel file `rp-private-sentinel.png` placed in `REFERENCE_IMAGE_DIR` returned HTTP `404` on `/uploads/rp-private-sentinel.png` while public upload assets returned `200` with `X-Content-Type-Options: nosniff`.
- Nginx template ([nginx-thankam.conf.example](file:///E:/Thankam-Events/thankam_events/deploy/nginx-thankam.conf.example)) aliases `/uploads/` only to `<PUBLIC_UPLOADS_DIR>/`, sets `client_max_body_size 60m` (above `UPLOAD_MAX_FILE_SIZE_MB=50`), proxies `/api/` and `/socket.io/`, and never exposes `REFERENCE_IMAGE_DIR`.

---

## 4. Coordinated Backup & Recovery Rehearsal Evidence

Evidence file: [rp-coordinated-recovery.json](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-coordinated-recovery.json)

1. Provisioned disposable clean-slate database `thankam_events_rp_src`, applied all 13 migrations (`prisma migrate deploy`), and applied the schema-parity SQL fix for `"Quotation"."customerEmail"` (`ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "customerEmail" TEXT;`) discovered during drift inspection.
2. Populated `thankam_events_rp_src` + isolated storage (`public-uploads`, `private-reference-images`) with a fictional structured `FINALIZED` quotation, private PNG reference image (`sha256: f2aecb4545b06d0688ee411735d33fb04a310e92737c0d5ac7dfaca3a41c8c71`), public upload banner, and issued Agreement V2 (`ede196ab-1f36-43fd-a2e0-c87599b82db5`).
3. Captured custom PostgreSQL dump (`pg_dump -Fc`, `3,904,933` bytes, SHA-256 `4c78d1fc57d7faf812036ddb623473ba24bf10ac4e877ecd4f09e279adfa91f5`) alongside public uploads, private reference images, and checksum manifest.
4. Restored (`pg_restore --clean --if-exists --no-owner --no-privileges`) into clean database `thankam_events_rp_dst` and restored target upload/private storage directories.
5. Verified after restore:
   - `agreementSnapshotStatus: "SNAPSHOT_CHECKSUM_VERIFIED"` and `agreementContextVerified: true`
   - `restoredHtmlSha256Matched: true` (`c9975576092c7e7afa67ce465acbdc960e438fd2513a7abc9c649c40f6c5725f`)
   - `restoredPdfSha256Matched: true` (`660e8a751516f503b1de8d78ba9b020e6a4c3b5d1897c65ab8f711d5e0d4f2e9`)
   - `restoredImageBytesMatched: true` (`f2aecb4545b06d0688ee411735d33fb04a310e92737c0d5ac7dfaca3a41c8c71`) via `getPortalReferenceImageContent()`
   - `privateAssetIsolatedFromPublicUploads: true`
6. Exported fictional representative documents under `release-prep-logs/samples/`:
   - [sample-quotation.html](file:///E:/Thankam-Events/thankam_events/release-prep-logs/samples/sample-quotation.html) (`1,731,370` bytes, SHA-256 `7fb1bad2452a926530ef56439968b9cde6777e9b0514123a186e330393b630a3`)
   - [sample-quotation.pdf](file:///E:/Thankam-Events/thankam_events/release-prep-logs/samples/sample-quotation.pdf) (`1,127,569` bytes, SHA-256 `add0f48d0acc96d59a8532959ecfc0fe0a53265f9655d860caf82ae569e9adb8`)
   - [sample-agreement.html](file:///E:/Thankam-Events/thankam_events/release-prep-logs/samples/sample-agreement.html) (`1,733,674` bytes, SHA-256 `c9975576092c7e7afa67ce465acbdc960e438fd2513a7abc9c649c40f6c5725f`)
   - [sample-agreement.pdf](file:///E:/Thankam-Events/thankam_events/release-prep-logs/samples/sample-agreement.pdf) (`1,130,183` bytes, SHA-256 `660e8a751516f503b1de8d78ba9b020e6a4c3b5d1897c65ab8f711d5e0d4f2e9`)
7. Dropped both disposable databases (`thankam_events_rp_src`, `thankam_events_rp_dst`) and `thankam_events_rp_qa`, verified `pg_database` contains only `["postgres", "thankam_events"]`, and removed temporary recovery workspaces.

---

## 5. Clean-Slate Migration Audit, Builds, Regressions & Test Matrices

- **Clean-Slate Migration Drift Audit ([rp-migration-drift-check.txt](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-migration-drift-check.txt)):**
  - `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma` and `--to-url localhost/thankam_events` proved **`"Quotation"."customerEmail" TEXT` exists in `prisma/schema.prisma` and `localhost/thankam_events`, but is MISSING from all 13 migrations in `apps/api/prisma/migrations/`**.
  - Running `prisma migrate deploy` on an empty staging/production PostgreSQL database fails at runtime (`P2022: The column Quotation.customerEmail does not exist`) unless resolved by an authorized additive migration before deployment.
  - `schema.prisma` vs migrations also shows FK constraint naming differences (`QuotationItem_same_quotation_section_fkey`, `QuotationSection_same_quotation_parent_fkey`, `QuotationItemPrivateNote_item_fkey` -> `QuotationItemPrivateNote_quotationItemId_fkey`).
- **Builds & Typechecks ([rp-builds-and-web-tests.txt](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-builds-and-web-tests.txt)):**
  - API `npx tsc -p tsconfig.build.json --noEmit`: `exit 0`
  - API `npm run build` (`prisma generate && nest build`): `exit 0`
  - API full `npx tsc --noEmit`: `exit 1` solely on four legacy standalone scripts under `apps/api/scripts/` (`normalize-sadya-common-names.ts`, `seed-category-missing-items.ts`, `seed-missing-items.ts`, `seed-sadya-thodukari.ts`) referencing dropped `Item.basePrice` (excluded by `tsconfig.build.json`).
  - Web `npx tsc --noEmit` & `npm run build`: `exit 0` (`vite v6.4.2`, built in `22.82s` / `23.57s`).
- **Automated Regression Suites:**
  - Backend ([rp-backend-regression-summary.json](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-backend-regression-summary.json), [rp-backend-regression.txt](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-backend-regression.txt)): **33 / 33 files passed, 152 / 152 tests passed, 0 failed, 0 skipped.**
    - Includes `agreement-revision-integrity.test.ts` (`8/8`, covering the **300-case** systematic operation/lifecycle/snapshot/artifact integrity matrix via `assert.equal(matrixRows.length, 300)`).
    - Includes `quotation-pricing.test.ts` (`7/7`) and `quotation-customer-presentation.test.ts` (`14/14`) and `quotation-persistence.test.ts` (`1/1`, `₹56,000` subtotal / `₹55,500.00` taxable / `₹2,775` GST / `₹58,275` total) verifying commercial calculations.
    - Includes `release-preparation-security.test.ts` (`5/5`).
  - Frontend ([rp-builds-and-web-tests.txt](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-builds-and-web-tests.txt)): **3 / 3 files passed, 16 / 16 tests passed, 0 failed, 0 skipped.**

---

## 6. Fresh Preservation Comparison (Starting vs. Final Inventory)

Comparison of [rp-starting-inventory.json](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-starting-inventory.json) (`2026-12-29T12:02:15.746Z`) and [rp-final-inventory.json](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rp-final-inventory.json) (`2026-12-29T12:33:50.656Z`) against `localhost/thankam_events`:

| Verification Check | Result |
|---|---|
| 15 business tables row counts & raw SQL SHA-256 fingerprints | **15 / 15 Byte-Identical** (`User: 3`, `Category: 75`, `Item: 660`, `ItemAlias: 22`, `Menu: 1`, `MenuItem: 4`, `Quotation: 4`, `QuotationItem: 14`, `QuotationSection: 0`, `AgreementRevision: 0`, `Setting: 2`, `EventQuotationTemplate: 0`, `ReferenceImageAsset: 0`, `ItemCategoryVisibility: 15`, `EventServiceCatalogItem: 0`) |
| Applied Prisma migrations | **13 / 13 Identical** |
| Accepted `phase-2d5-3c` + `phase-2d5-3d` artifacts | **152 / 152 Identical** (`0504f19dd1d0a513af7ca9bcfa69143051349e92bf8d7656dbfa9aded7947bd7`) |
| Broader `artifacts/` file count | **796 / 796 Identical** |
| `apps/api/uploads` file count | **13 / 13 Identical** |
| Orphaned private reference image files | **0 Maintained** |
| Active PostgreSQL databases at end | **`["postgres", "thankam_events"]`** (zero residual test/QA DBs) |

---

## 7. Remaining Staging Prerequisites & Known Blockers

1. **MATERIAL CLEAN-SLATE SCHEMA BLOCKER — Missing Migration for `"Quotation"."customerEmail"`:** Must be resolved with an authorized additive migration (e.g., `ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "customerEmail" TEXT;` — and reconciled with legacy `thankam_events` via `prisma migrate resolve` if already applied locally) before clean-slate `prisma migrate deploy` in staging/production.
2. **External Infrastructure & Secret Provisioning:** Staging host/VPS, PostgreSQL instance, DNS records, CA-signed TLS certificates, independent >=32-byte JWT secrets, SMTP credentials, and MSG91 OTP/Email credentials + approved sender IDs/templates.
3. **Production/Staging Branding Data Setup:** Upload or update `Setting('company').logoUrl` and `faviconUrl` using the real HTTPS domain in staging/production (enforced by `SettingsService.upsert` strict validation), and copy `Thankam_Logo.png` to `THANKAM_BRANDING_DIR` if externalizing from `apps/web/public/assets/img/`.
4. **Retained Deferred Catalog & Validation Items:** M4 Step 3's three unconditionally blocked live-counter service conversions (`Beeda / Paan Counter`, `Live Noodles Counter`, `Live Pasta Counter`) and held duplicate groups remain deferred; real external MSG91/SMTP provider delivery remains unexecuted offline.

---

## 8. Executable Staging Deployment & Rollback Runbook (Not Executed)

> [!CAUTION]
> **DO NOT RUN `npm run deploy` in `apps/api`.** `apps/api/package.json` maps `"deploy"` to `npm run prisma:deploy && npm run fix-units && npm run start`, where `fix-units` (`apps/api/scripts/fix-units.ts`) bulk-overwrites `Item.unit` across catalog rows! Always invoke explicit deployment steps individually.

### Staging Deployment Sequence
1. **Resolve Migration Blocker First:** Obtain owner authorization for additive migration adding `"Quotation"."customerEmail" TEXT` cleanly in `apps/api/prisma/migrations/` (matching `schema.prisma`), keeping `QUOTATION_PRESENTATION_FOUNDATION=false` by default.
2. **Provision Server, DB & Isolated Volumes:**
   - Create separate directories owned by `thankam:thankam` (`chmod 750`): `/var/lib/thankam-events-staging/public-uploads`, `/var/lib/thankam-events-staging/private-reference-images`, `/var/lib/thankam-events-staging/branding` (copy `Thankam_Logo.png` here).
   - Create PostgreSQL database and user; install `apps/api/.env.staging` from `.env.staging.example` with real HTTPS origins, DB URI, fresh JWT secrets, and provider keys.
3. **Build & Migrate:**
   - `npm ci` at repo root
   - `cd apps/api && npx prisma generate && npx prisma migrate deploy && npm run build`
   - `cd ../web && VITE_API_URL=https://staging.<domain>/api npm run build`
4. **Configure Proxy & Service:**
   - Install `deploy/nginx-thankam.conf.example` pointing `/uploads/` strictly to `/var/lib/thankam-events-staging/public-uploads/` and root to `apps/web/dist`. Test with `nginx -t && systemctl reload nginx`.
   - Install `deploy/thankam-api.service.example`, `systemctl daemon-reload && systemctl enable --now thankam-api`.
5. **Post-Deploy Smoke Verification (`QUOTATION_PRESENTATION_FOUNDATION=false`):**
   - Confirm API health/startup logs (CORS allowlist + storage isolation pass), verify `/uploads/` serves public logo without `*` ACAO header, verify WebSocket rejects unauthorized Origin, confirm `/customer/portal` renders cleanly, test OTP/Email delivery on approved staging test phone/email.
6. **Controlled Feature Activation (Only when separately authorized):**
   - Flip `QUOTATION_PRESENTATION_FOUNDATION=true` in `.env.staging`, restart `thankam-api`, run end-to-end structured quotation -> agreement V2 issuance -> reference image upload -> customer acceptance smoke check.

### Rollback Sequence
1. Immediately revert `QUOTATION_PRESENTATION_FOUNDATION=false` in staging env and `systemctl restart thankam-api` if only structured features are affected.
2. For full application/schema rollback: `systemctl stop thankam-api`, restore the pre-deploy coordinated PostgreSQL custom dump (`pg_restore --clean --if-exists`), restore `public-uploads` and `private-reference-images` snapshots from the pre-deploy backup bundle, deploy previous release commit/build, `systemctl start thankam-api`, and re-verify agreement artifact SHA-256 checksums.

---

## 9. Required Owner Decisions

1. **Authorize Additive `"Quotation"."customerEmail"` Migration & Optional Constraint Reconciliation:** Approve adding an additive Prisma migration for `customerEmail` (plus `prisma migrate resolve` for existing local DBs) before any clean-slate staging DB migration.
2. **Staging Provisioning Inputs:** Supply staging domain, TLS cert/key paths, PostgreSQL host/credentials, MSG91 sandbox/approved credentials, and optional verified-TLS SMTP credentials.
3. **Company Default Terms & Branding Approval:** Confirm initial staging `Setting('company')` values (public HTTPS `logoUrl`, `faviconUrl`, contact details, and default `50% / 40% / 10%` payment terms).
4. **Authorized Timing of `QUOTATION_PRESENTATION_FOUNDATION=true`:** Confirm when to enable structured quotations on staging after initial legacy-mode smoke validation succeeds.

---

## 10. File SHA-256 Manifest & Final Recommendation

| File | Bytes | SHA-256 |
|---|---|---|
| `apps/api/src/common/utils/cors-config.ts` | 4819 | `d2b6beb12bb0df9d054b10a7fd80cab04da8edd86127f36375ee05744e3be137` |
| `apps/api/src/common/utils/upload-path.util.ts` | 3508 | `afb66a26ff8a67e05aab85f9d843a0d22767aad9c201ab45ba3bb3c5d99ff0f9` |
| `apps/api/src/modules/notifications/email.service.ts` | 8233 | `9c118effa9f458e48c7a0439ce9b3a02c4306e1751dab90b88954f901dcf7dca` |
| `apps/api/src/modules/quotations/quotations-workflow.gateway.ts` | 9996 | `0064332740d195a1e71f9ca73e2fd36b7b4abbf6c2732b5922bf0faa1b59b19f` |
| `apps/api/src/main.ts` | 2532 | `7bf0665bced5aee2668806cbcd0120c672602ba918b5710cb39e214cfe32bdd2` |
| `apps/api/src/modules/quotations/quotations.service.ts` | 135505 | `fb17cac5926a7039ba7c93b97cebde3bc44f81e6a03f543ccee5f1ee3f734423` |
| `apps/api/src/modules/quotations/quotation-document-tokens.ts` | 11095 | `218597dfd22784fad0e4ee15a3413cd8135175f4c80bb7734605380c539833c1` |
| `apps/api/src/modules/settings/settings.service.ts` | 4158 | `4af5719e854cd053551ab7834aa320db65ff5cb9797c222e622650474693076e` |
| `apps/api/src/modules/quotations/release-preparation-security.test.ts` | 18451 | `0f905c6155baa88212673065d19ac518dcd89b363ade764e0fdc87ee93995b87` |
| `apps/web/src/utils/media-url.ts` | 776 | `3521ec485864b0a0a8489d5401e20bd22457d3896d2f964e8037589ba527d90e` |
| `apps/web/src/pages/customer/customer-layout.tsx` | 6661 | `abccfedafd8dc54d9b6b09444f344fb7718eec80c70e791ac43ea238e457a53a` |
| `apps/web/src/pages/customer/track.tsx` | 50095 | `1343a4dbfd93e5ae8a26cde2fa4b4f91e4cf39c905696cf772ee2dd4f1a0ba68` |

**Final Recommendation:** Application security hardening, branding URL normalization, storage isolation, coordinated recovery logic, builds, and all `152` backend + `16` frontend automated tests are verified locally without mutating the development database. However, **unattended clean-slate staging deployment is BLOCKED** until the missing `"Quotation"."customerEmail"` Prisma migration is added cleanly (plus staging infrastructure/provider secrets are provisioned). Proceed to staging deployment only after resolving those two prerequisites.
