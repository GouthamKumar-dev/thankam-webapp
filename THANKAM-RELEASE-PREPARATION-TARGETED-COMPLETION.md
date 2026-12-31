# THANKAM EVENTS MANAGEMENT
## Release Preparation — Targeted Completion Report

- **Repository:** `E:\Thankam-Events\thankam_events`
- **Authorization:** Local release preparation targeted completion (`RP-F01` through `RP-F10`) ONLY
- **Default Feature State:** `QUOTATION_PRESENTATION_FOUNDATION=false` (never enabled in persistent env)
- **Local Database Migration State:** `14 / 14` migrations applied (`localhost/thankam_events`)

---

## 1. Resolution Status of RP-F01 through RP-F10

| ID | Finding | Status | Summary of Resolution |
|---|---|---|---|
| **RP-F01** | Missing `Quotation.customerEmail` Migration | **Resolved** | Added 14th additive migration [20261229000000_add_quotation_customer_email/migration.sql](file:///E:/Thankam-Events/thankam_events/apps/api/prisma/migrations/20261229000000_add_quotation_customer_email/migration.sql); fails closed if an incompatible definition exists; preserves all 13 prior migration checksums and custom FKs (`QuotationItem_same_quotation_section_fkey`, `QuotationSection_same_quotation_parent_fkey`); verified against fresh DB, dev DB clone, and incompatible column test, then applied once to `localhost/thankam_events` after recoverable backup (`198,432` bytes). |
| **RP-F02** | Direct WebSocket Origin Enforcement | **Resolved** | Added `isAllowedSocketHandshakeOrigin()` and `createSocketAllowRequest()` in [cors-config.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/common/utils/cors-config.ts) and wired `allowRequest` + `afterInit` handshake middleware (`server.use`) in [quotations-workflow.gateway.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations-workflow.gateway.ts); rejects unauthorized, deceptive, wrong-port, non-HTTPS, and strict-mode missing `Origin` headers across both HTTP polling and direct WebSocket transports, plus rejects expired/missing JWTs prior to namespace connect. |
| **RP-F03** | Quotation Room Ownership Authorization | **Resolved** | Stored server-verified identity (`kind: 'customer' \| 'staff'`, `phone`/`userId`, `exp`) on `client.data.auth`; `workflow:subscribeQuotation` validates token expiry, input format, and queries Prisma authoritatively (`source: CUSTOMER_PORTAL`, `isDeleted: false`, `customerPhone` match for customers; `isDeleted: false` for `ADMIN`/`STAFF`), returning generic `{ ok: false, error: 'Quotation subscription unavailable' }` on unauthorized, deleted, or nonexistent IDs. |
| **RP-F04** | Consistent Strict-Mode OTP Policy | **Resolved** | Updated `requestCustomerOtp()` and `verifyCustomerOtp()` in [quotations.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts) to enforce `isStrictDeploymentMode()` uniformly across `production`, `staging`, and `STRICT_CORS_ORIGINS=true`, ignoring `ALLOW_OTP_DEV_FALLBACK=true` and blocking prior non-`msg91:` dev hashes in strict verification. |
| **RP-F05** | Applicable Payment Terms Visibility | **Resolved** | Propagated `resolveApplicableAgreementTerms()` consistently into structured quotation HTML ([quotation-structured-html-renderer.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotation-structured-html-renderer.ts)), structured quotation PDF ([quotation-structured-pdf-renderer.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotation-structured-pdf-renderer.ts)), legacy HTML/PDF ([quotations.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts), [quotation-pdf.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotation-pdf.service.ts)), customer portal API ([quotations-public.controller.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations-public.controller.ts)), client portal & fallback PDF ([track.tsx](file:///E:/Thankam-Events/thankam_events/apps/web/src/pages/customer/track.tsx), [quote-pdf.ts](file:///E:/Thankam-Events/thankam_events/apps/web/src/utils/quote-pdf.ts)); added `resolveQuotationTermsDisplay()` in [quotation-document-tokens.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotation-document-tokens.ts) distinguishing Payment Terms vs Contractual Terms and preventing unresolved/invalid draft terms from appearing as approved; bumped `reviewVersion` on open non-issued `COMPANY_DEFAULT`/unset quotations when [settings.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/settings/settings.service.ts) changes `defaultTerms`. |
| **RP-F06** | Physical Storage Path Isolation | **Resolved** | Upgraded [upload-path.util.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/common/utils/upload-path.util.ts) (`resolveCanonicalStoragePathFailClosed`, `assertStorageDirectoriesIsolated` with canonical `realpathSync.native` + broken-symlink detection + strict dir/read-write check, `resolveUploadStaticRequestPath` blocking symlinks/junctions), added pre-static `/uploads` containment middleware (`404` on symlink escape) and `dotfiles: 'deny'` + strict-mode loopback binding in [main.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/main.ts), and added `disable_symlinks on;` in [nginx-thankam.conf.example](file:///E:/Thankam-Events/thankam_events/deploy/nginx-thankam.conf.example). |
| **RP-F07** | Safe Rollback & Post-Deploy Data Protection | **Resolved** | Revised rollback runbook in Section 8 separating Feature Containment, Application Build Rollback, Forward Correction, and Coordinated Disaster Recovery with pre-recovery failed-state backup and post-deploy record preservation controls. |
| **RP-F08** | Backup Policy & Operational Commands | **Resolved** | Completed operational backup/restore/monitoring runbook in Section 8 with executable commands, SHA-256 manifests, encryption/off-server transfer guidance, disk/log/backup monitoring, and proposed owner-approval SLO/retention targets. |
| **RP-F09** | Controlled CORS Rejection | **Resolved** | Updated `createCorsOriginCallback()` in [cors-config.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/common/utils/cors-config.ts) to pass `(null, false)` cleanly instead of throwing `Error`, eliminating HTTP `500` responses on disallowed HTTP origins while failing closed cleanly with zero secret disclosure. |
| **RP-F10** | Sensitive Notification & Workflow Logging | **Resolved** | Added [log-redaction.util.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/common/utils/log-redaction.util.ts) (`maskPhoneForLog`, `maskEmailForLog`, `sanitizeNotificationError`, `summarizeProviderResponseForLog`) and updated [email.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/notifications/email.service.ts), [msg91.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/notifications/msg91.service.ts), [quotations.service.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts), and [quotations-workflow.gateway.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations-workflow.gateway.ts) so OTPs, tokens, credentials, phones, emails, subjects, and raw provider payloads do not appear in logs. |

---

## 2. Changed Files & Migration Inventory

| Artifact / Source Path | Bytes | SHA-256 |
|---|---|---|
| `apps/api/prisma/migrations/20261229000000_add_quotation_customer_email/migration.sql` | 721 | `1c16fe9782325a06f57956be9b372a40c6887b8c6b6d5f94c4500e6e9c096eac` |
| `apps/api/src/common/utils/cors-config.ts` | 5758 | `c64bdc54012c1e47d1d4807c01040826e1e15edd540e04178215bf7780f58083` |
| `apps/api/src/common/utils/log-redaction.util.ts` | 1951 | `10d1c87af825d563e971382637b638fe7b80bb9c7389643b23ced960e5bf994a` |
| `apps/api/src/common/utils/upload-path.util.ts` | 8501 | `3f73ce4318320d10dffa031c19801b7d9dd9d561a40223ca590183e153464129` |
| `apps/api/src/main.ts` | 3405 | `2721aeb0ec92401e2efa597dd013678621fde2c8c03eb48b985d3c4db375968b` |
| `apps/api/src/modules/notifications/email.service.ts` | 7935 | `dbc15afe3629967cefe903d105a5bd44dae1ed200a1afed4ede9aa4a9c3e3772` |
| `apps/api/src/modules/notifications/msg91.service.ts` | 12400 | `001c2fa552375766e0cdf125d4312e5d2624a340922b8679571639e9344d8722` |
| `apps/api/src/modules/quotations/quotations-workflow.gateway.ts` | 13243 | `fd7129ad86c658ba9c7a07d7aafbd0942fc997a6e9480c8ed9cc0568813a7bbf` |
| `apps/api/src/modules/quotations/quotations.service.ts` | 137000 | `2f2d712ab883dd1597786c0155f256d727d71bea250a5838075738bbe46eec56` |
| `apps/api/src/modules/quotations/quotations-public.controller.ts` | 8818 | `8b4dadc54a436f13158f636c511a83affc5702689010a6d885a473e41d4effb8` |
| `apps/api/src/modules/quotations/quotation-document-tokens.ts` | 13111 | `8e7f6fcf106ba9b3c25eac106e698bf583ff729b623f555147f589e52ad1b2a9` |
| `apps/api/src/modules/quotations/quotation-structured-html-renderer.ts` | 27033 | `482ef276fadc5554316bad8d4c452e430305db76269e6c346b9b56b76c2232ba` |
| `apps/api/src/modules/quotations/quotation-structured-pdf-renderer.ts` | 40872 | `6c240fa054c354dca3199aa2ad3c6cf5d6907a15b495a1d63a9e0f8664563e66` |
| `apps/api/src/modules/quotations/quotation-pdf.service.ts` | 48848 | `83c4331a6cc8dad8339214b57e541502b228f8cfb1e88f7ab0a879b34d17766a` |
| `apps/api/src/modules/settings/settings.service.ts` | 5802 | `4dd5e9ef324d677cff9ea8497c4f9557a95d69b9c70df6d9f649e8ae2daeff44` |
| `apps/api/src/modules/quotations/release-preparation-security.test.ts` | 43431 | `014c06eb0a31e41b09d1969e5fae5184a9aa4fc01c43e34cffda4e6b2772c91e` |
| `apps/web/src/pages/customer/track.tsx` | 51446 | `24beadf3cc5c06a85aa6ae2117dd7e5e6ab1334a902010cbf0a895ab74b9aa49` |
| `apps/web/src/utils/quote-pdf.ts` | 27919 | `c7c70752f75e1d5d360646c596fa4c1ececf30c972ef29f14bbeac40761596a3` |
| `deploy/nginx-thankam.conf.example` | 2305 | `976b69b533ff03830713e5044a5d419e6b942fb87c8c102a9c4fcdfb2db35312` |
| `deploy/thankam-api.service.example` | 604 | `c753d3d2fbeb31c1cb6ad43df24fac1e12542925426d850be9b9e0d8876315d7` |
| `apps/api/.env.example` / `.env.staging.example` / `.env.production.example` | 1726 / 2208 / 2140 | Preserved sanitized templates |

All 13 previous migration `migration.sql` files retained exact SHA-256 checksums (`rptc-final-inventory.json`).

---

## 3. Fresh & Existing Database Migration Verification (RP-F01)

Evidence: [rptc-f01-migration-rehearsal.json](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rptc-f01-migration-rehearsal.json), [rptc-migration-drift-check.txt](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rptc-migration-drift-check.txt), [rptc-coordinated-recovery.json](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rptc-coordinated-recovery.json).

- **Path A (Fresh empty database, zero manual schema repair):** `prisma migrate deploy` applied all `14` migrations cleanly; `"Quotation"."customerEmail"` created as `data_type: text`, `is_nullable: YES`, `column_default: null`; custom same-quotation FK constraints intact; quotation create/findOne/update + Agreement V2 issuance with `customerEmail` succeeded end-to-end.
- **Path B (Clone of local development database):** Rehearsal applied the 14th migration cleanly; all `15` business tables and existing `customerEmail` values remained byte-identical; both custom FKs (`QuotationItem_same_quotation_section_fkey`, `QuotationSection_same_quotation_parent_fkey`) remained identical.
- **Negative Incompatible Drift Test:** Existing `"Quotation"."customerEmail" INTEGER NOT NULL` raised `ERROR: Incompatible existing Quotation.customerEmail column definition (data_type=integer, is_nullable=NO)` and aborted cleanly.
- **Post-Rehearsal Local Application & Diff Parity:** Applied to verified `localhost/thankam_events` after recoverable dump backup (`198,432` bytes). `prisma migrate status` reports `Database schema is up to date` (`14 migrations`), and `prisma migrate diff --from-migrations prisma/migrations --to-url <localhost/thankam_events>` produces `-- This is an empty migration.` (only harmless FK naming differences remain vs `schema.prisma`, intentionally left untouched).
- **14-Migration Recovery Rehearsal:** Post-final-edit `rptc_coordinated_recovery.js` deployed `14` migrations onto `thankam_events_rptc_src` with `manualSchemaRepairUsed: false`, captured coordinated dump (`3,905,016` bytes, SHA-256 `fcef2962eb9f11869cfb6020398b78eb264c3d301bfd043175a147a33deb9b42`) + storage, restored into `thankam_events_rptc_dst`, and verified Agreement V2 snapshot (`SNAPSHOT_CHECKSUM_VERIFIED`, `contextVerified: true`), HTML, PDF, and private image bytes bit-for-bit.

---

## 4. Actual WebSocket Security Verification (RP-F02 & RP-F03)

Verified in [release-preparation-security.test.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/release-preparation-security.test.ts) using a live NestJS HTTP + Socket.IO `/workflow` gateway (`IoAdapter`) and real `socket.io-client` over both `polling` and `websocket` transports under `NODE_ENV=staging`, `FRONTEND_URLS=https://staging.thankamevents.in`:
- Rejected `https://staging.thankamevents.in.evil.com` on both `polling` and `websocket`.
- Rejected missing `Origin` header on both `polling` and `websocket` in strict deployment mode.
- Rejected expired JWT and unauthenticated socket handshakes before namespace connection (`afterInit` `server.use` middleware).
- Customer A (`9895111001`) subscribed to Customer A's quotation (`ok: true`) and received `workflow:quotation.status`.
- Customer B (`9895222002`) failed identically (`ok: false`, generic `'Quotation subscription unavailable'`) on Customer A's quotation, deleted quotation, and nonexistent ID, and received **zero** workflow events when Customer A's quotation updated.
- Staff socket (`Role.STAFF`) subscribed cleanly to non-deleted quotations and was refused cleanly on deleted quotations.

---

## 5. OTP, Payment Presentation, Storage, Logging & CORS Verification

- **Strict OTP (`RP-F04`):** Mocked MSG91 provider failures threw `BadGatewayException` cleanly in `staging`, `production`, and `STRICT_CORS_ORIGINS=true` even with `ALLOW_OTP_DEV_FALLBACK=true` (`0` rows created); `verifyCustomerOtp()` rejected previously stored non-`msg91:` fallback hashes (`UnauthorizedException`). *(Live external MSG91/SMTP providers were NOT contacted.)*
- **CORS (`RP-F09`):** Live NestJS Express test confirmed disallowed `Origin: https://evil-attacker.test` returns cleanly without HTTP `500` and omits `Access-Control-Allow-Origin`.
- **Logging Redaction (`RP-F10`):** Captured `Logger` output across OTP, email (`Msg91Service`, `EmailNotificationService`), and gateway flows confirmed zero raw phones (`9895987654`), emails (`secret-client@example.test`), subjects (`CONFIDENTIAL_SUBJECT_SENTINEL`), secrets (`AUTHKEY_SENTINEL_999`, `SMTP_PASS_SENTINEL_888`), or OTP values leaked, while masked references (`***7654`, `se***@example.test`) remained present.
- **Payment Terms Visibility (`RP-F05`):**
  - Regenerated fictional matching Quotation & Agreement HTML/PDF samples ([sample-quotation.html](file:///E:/Thankam-Events/thankam_events/release-prep-logs/samples/sample-quotation.html), [sample-quotation.pdf](file:///E:/Thankam-Events/thankam_events/release-prep-logs/samples/sample-quotation.pdf), [sample-agreement.html](file:///E:/Thankam-Events/thankam_events/release-prep-logs/samples/sample-agreement.html), [sample-agreement.pdf](file:///E:/Thankam-Events/thankam_events/release-prep-logs/samples/sample-agreement.pdf)) all verify exact alignment on `"50% advance on confirmation, 40% on the event date morning, 10% upon event completion."` + `"Power backup arranged by venue."`.
  - Invalid custom draft (`"50% advance only..."` under `CUSTOM` mode) returns `EXPLICIT_NONE`, omits unapproved obligations as approved in HTML/PDF, and does not substitute company defaults; updating `Setting('company').defaultTerms` increments `reviewVersion` on non-initiated/non-accepted `COMPANY_DEFAULT` / unset quotations.
  - **Limitation disclosed:** An authenticated browser subagent check of `/customer/track` on disposable QA `localhost:5181` timed out at `chrome_devtools/evaluate_script` permission approval after `60s`; customer portal endpoints, payment-terms payload, HTML, PDF, and Socket.IO were verified via automated Nest/Socket.IO integration tests (`release-preparation-security.test.ts`), while prior M5 & Release Prep desktop/mobile browser checks covered portal branding rendering.
- **Physical Storage Isolation (`RP-F06`):** Verified lexical overlap, canonical symlink/Windows junction overlap (`realPriv` vs `linkPriv`), broken symlink failure, missing strict dir failure, and `/uploads/escape-junction/secret.png` HTTP containment refusal (`null` -> `404`).

---

## 6. Regressions & Build Verification

Evidence: [rptc-builds-and-web-tests.txt](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rptc-builds-and-web-tests.txt), [rptc-backend-regression-summary.json](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rptc-backend-regression-summary.json), [rptc-backend-regression.txt](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rptc-backend-regression.txt).

- **Backend Regressions (executed post-final-edit):** **33 / 33 files passed, 155 / 155 tests passed, 0 failed, 0 skipped.**
  - Includes `agreement-revision-integrity.test.ts` (`8/8`, **300-case** matrix), `quotation-pricing.test.ts` (`7/7`), `quotation-customer-presentation.test.ts` (`14/14`), `quotation-presentation-controller.test.ts` (`1/1`), `quotation-renderer.test.ts` (`7/7`), `quotation-semantic-parity.test.ts` (`2/2`), and `release-preparation-security.test.ts` (`8/8`).
- **Frontend Unit Tests:** **3 / 3 files passed, 16 / 16 tests passed, 0 failed, 0 skipped.**
- **Builds & Typechecks:** API `tsc -p tsconfig.build.json --noEmit` (`exit 0`), API `npm run build` (`exit 0`), Web `tsc --noEmit` (`exit 0`), Web `npm run build` (`exit 0`). Full `apps/api` `npx tsc --noEmit` exits `2` only on four legacy standalone scripts under `apps/api/scripts/` (`normalize-sadya-common-names.ts`, `seed-category-missing-items.ts`, `seed-missing-items.ts`, `seed-sadya-thodukari.ts`) referencing removed `Item.basePrice` (excluded by `tsconfig.build.json`).

---

## 7. Fresh Preservation Comparison

Comparison of [rptc-starting-inventory.json](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rptc-starting-inventory.json) (`2026-12-29T13:02:54.876Z`) and [rptc-final-inventory.json](file:///E:/Thankam-Events/thankam_events/release-prep-logs/rptc-final-inventory.json) (`2026-12-29T13:37:57.214Z`):

- **15 / 15 Business Table Counts & Fingerprints Identical:** `User: 3`, `Category: 75`, `Item: 660` (602 active Food = 543 GENERAL / 59 SADYA, 25 inactive duplicates, 33 active non-Food), `ItemAlias: 22`, `Menu: 1`, `MenuItem: 4`, `Quotation: 4`, `QuotationItem: 14`, `QuotationSection: 0`, `AgreementRevision: 0`, `Setting: 2`, `EventQuotationTemplate: 0`, `ReferenceImageAsset: 0`, `ItemCategoryVisibility: 15`, `EventServiceCatalogItem: 0`.
- **Migrations:** `13 / 13` prior SQL checksums byte-identical + `1` authorized additive migration (`20261229000000_add_quotation_customer_email`) = `14` applied.
- **Artifacts & Assets:** `152 / 152` `phase-2d5-3c`/`3d` artifacts (`0504f19dd1d0a513af7ca9bcfa69143051349e92bf8d7656dbfa9aded7947bd7`), `796 / 796` broader artifacts, `13 / 13` upload files, `0` orphaned private reference images, `activeDatabases: ["postgres", "thankam_events"]`.
- **Retained Catalog Scope:** Unconditional conversion blocks preserved on `Beeda / Paan Counter`, `Live Noodles Counter`, `Live Pasta Counter`; held duplicates, Chocolate Fountain, and deferred exceptions untouched; `0` dedicated `EventServiceCatalogItem` rows.

---

## 8. Updated Staging Deployment, Backup & Rollback Runbook (Not Executed)

> [!CAUTION]
> **NEVER run `npm run deploy` in `apps/api`.** It chains `scripts/fix-units.ts` which mutates `Item.unit` across catalog rows. Always run reviewed build, migration, and start commands individually.

### A. Staging Deployment Sequence (`14` Migrations, Loopback API, Isolated Storage)
1. **Isolated Host Preparation (non-root user `thankam:thankam`, `umask 0027`, mode `0750`):**
   - Public static uploads: `/var/lib/thankam-events-staging/public-uploads`
   - Private reference images (distinct physical path, never inside Nginx webroot or uploads): `/var/lib/thankam-events-staging/private-reference-images`
   - Approved branding: `/var/lib/thankam-events-staging/branding` (copy `Thankam_Logo.png` here; zero symlinks across storage roots).
   - Database: isolated `thankam_events_staging` DB on staging PostgreSQL; verify zero link to development/production DBs.
2. **Environment Precedence & Loopback Binding:**
   - Systemd `EnvironmentFile=/etc/thankam-events-staging/api.env` (`NODE_ENV=staging`, `API_PORT=4000`, `API_HOST=127.0.0.1`, exact `FRONTEND_URLS=https://staging.<domain>`, `PUBLIC_ASSET_ORIGIN=https://staging.<domain>`, `QUOTATION_PRESENTATION_FOUNDATION=false`, separate JWT >=32-byte secrets, live TLS-verified `SMTP_*` / staging `MSG91_*` keys). Do not ship `.env` inside build releases.
3. **Mandatory Pre-Deployment Backup (existing environment):**
   - Capture coordinated bundle BEFORE running migrations or swapping release (see Section 8B).
4. **Build & Apply All 14 Migrations:**
   - `npm ci`
   - `cd apps/api && npx prisma generate && npx prisma migrate deploy && npm run build` (verify output shows `14 migrations`)
   - `cd ../web && VITE_API_URL=https://staging.<domain>/api npm run build`
5. **Nginx & Systemd Validation:**
   - Install [deploy/nginx-thankam.conf.example](file:///E:/Thankam-Events/thankam_events/deploy/nginx-thankam.conf.example) (`disable_symlinks on;` on `/uploads/`, `/api/` & `/socket.io/` proxying `http://127.0.0.1:4000`, `Origin` forwarded cleanly). Run `nginx -t && systemctl reload nginx`.
   - Start `thankam-api-staging.service` -> confirm loopback `127.0.0.1:4000` listen, storage/CORS startup pass, and `/uploads/` `404` on non-public files.
6. **Monitoring & Separate Feature Activation:**
   - Configure systemd/journald log retention (`SystemMaxUse` / rotation), disk-usage alerts (<80% volume usage), backup job failure alerts, and HTTPS `/api/` + `/workflow` health probes.
   - Verify legacy mode smoke tests first; flip `QUOTATION_PRESENTATION_FOUNDATION=true` ONLY under separate owner activation approval.

### B. Operational Backup & Coordinated Recovery Policy
**Proposed Governance Targets (Require Owner Validation & Infrastructure Sign-Off Before Activation — NOT Automatically Authorized Policies):**
- Schedule: Daily automated coordinated backup + mandatory pre-deployment backup.
- Retention: Daily `14` days · Weekly `8` weeks · Monthly `6` months.
- Recovery Objectives: `RPO <= 24 hours` · `RTO target 4 hours` · Quarterly non-production recovery rehearsal.

**Executable Coordinated Recovery Point Commands:**
```bash
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BUNDLE_DIR="/var/backups/thankam-events-staging/${STAMP}"
mkdir -p "${BUNDLE_DIR}" && chmod 700 "${BUNDLE_DIR}"

# 1. PostgreSQL custom-format dump (non-blocking snapshot; store secrets/env via separate vault)
pg_dump --format=custom --no-owner --no-privileges \
  --dbname="${DATABASE_URL}" --file="${BUNDLE_DIR}/db.dump"

# 2. Coordinated public & private filesystem archives
tar --sort=name --numeric-owner -czf "${BUNDLE_DIR}/public-uploads.tar.gz" -C /var/lib/thankam-events-staging public-uploads
tar --sort=name --numeric-owner -czf "${BUNDLE_DIR}/private-reference-images.tar.gz" -C /var/lib/thankam-events-staging private-reference-images

# 3. SHA-256 manifest + encrypted off-server upload (e.g. age/gpg + off-host bucket/vault)
(cd "${BUNDLE_DIR}" && sha256sum db.dump public-uploads.tar.gz private-reference-images.tar.gz > SHA256SUMS.txt)
# Encrypt & push to off-server storage, verifying exit code and remote object size/checksum.
```
*Restore order:* Verify `SHA256SUMS.txt` -> stop API writers -> preserve failed-environment backup -> restore filesystem directories (`public-uploads`, `private-reference-images`) -> run `pg_restore --clean --if-exists --no-owner --no-privileges -d <target_db> db.dump` -> verify Agreement V2 SHA-256 integrity -> restart API -> run health checks -> record recovery sign-off.

### C. Incident Rollback Decision Tree (RP-F07)
1. **Level 1 — Feature Containment (Default First Step):** If defect is isolated to structured drafts/PDF/images and database integrity is intact, set `QUOTATION_PRESENTATION_FOUNDATION=false` and restart `thankam-api`. Note: disabling the flag hides structured quotations from customer routes (`BadRequestException` / legacy gate) but **does NOT erase persisted structured records or active/accepted AgreementRevision rows**.
2. **Level 2 — Forward Correction (Preferred Once New Customer/Business Writes Exist):** If customer requests, quotations, issued agreements, or acceptance records were created after deployment, **do NOT overwrite DB with a pre-deploy dump**; deploy a targeted hotfix or additive forward migration preserving post-deployment customer state.
3. **Level 3 — Application Build Rollback:** Permitted **only** after verifying the previous build commit is schema-compatible with current DB migrations and already-written post-deploy rows (`QUOTATION_PRESENTATION_FOUNDATION=false` safe if no schema drop occurred).
4. **Level 4 — Coordinated Disaster Recovery (Requires Explicit Owner Authorization):**
   - Step 1: Contain writes (maintenance mode / stop API service).
   - Step 2: Capture a complete **failed-environment backup** (DB dump + `public-uploads` + `private-reference-images`) to inspect and recover any post-deploy customer requests, quotations, or acceptances.
   - Step 3: Export and reconcile post-deploy records before touching target volumes.
   - Step 4: Restore matching DB + filesystem recovery point in lockstep (`pg_restore` + storage tarballs), verify Agreement V2 snapshot, HTML, and PDF SHA-256 checksums, obtain operational recovery sign-off, and manually reconcile any post-incident customer records.

---

## 9. Remaining Infrastructure Prerequisites & Owner Decisions

1. **Owner Policy Sign-Off:** Validate proposed backup/retention/RPO/RTO/rehearsal targets against business and storage capacity constraints.
2. **Staging Provisioning:** Provide staging domain, CA TLS certs, isolated PostgreSQL DB, separate disk volumes (`/var/lib/thankam-events-staging/...`), live staging MSG91/SMTP credentials, and staging `Setting('company')` HTTPS `logoUrl` / `faviconUrl`.
3. **Structured Feature Activation Decision:** Approve separately when `QUOTATION_PRESENTATION_FOUNDATION=true` may be enabled after legacy-mode staging smoke checks pass.

---

## 10. Final Recommendation

RELEASE PREPARATION TARGETED COMPLETION FINISHED LOCALLY. RP-F01 THROUGH RP-F10 RESOLVED OR SATISFACTORILY DISPOSITIONED. ALL 14 MIGRATIONS VERIFIED AGAINST FRESH AND EXISTING DATABASES WITHOUT MANUAL SCHEMA REPAIR. WEBSOCKET AUTHORIZATION, STRICT OTP POLICY, PAYMENT PRESENTATION, PHYSICAL STORAGE ISOLATION AND SAFE RECOVERY VERIFIED. EXISTING REGRESSION BASELINE, HISTORICAL DATA AND APPROVED CATALOG SCOPE PRESERVED. STAGING RUNBOOK READY FOR INDEPENDENT REVIEW. NO STAGING OR PRODUCTION DEPLOYMENT EXECUTED. STRUCTURED FEATURE ACTIVATION NOT AUTHORIZED.
