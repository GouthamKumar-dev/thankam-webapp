# THANKAM EVENTS MANAGEMENT

## Controlled Staging Preparation & Deployment Preflight Report

**Date:** 2026-12-29  
**Repository:** `E:\Thankam-Events\thankam_events`  
**Scope:** Strictly local staging preparation, deployment/rollback runbook scripting, Gates A–D hardening and verification, and preflight readiness assessment.  
**Execution Boundaries Respected:** No staging/production deployment executed; no remote DNS/SSL/infrastructure touched; no new Prisma migrations added; all 14 existing migrations preserved untouched; no live SMTP/MSG91 provider requests or real notifications sent; `QUOTATION_PRESENTATION_FOUNDATION=false` kept disabled persistently; zero business or catalog database mutations.

---

## 1. Executive Summary & Go / No-Go Preflight Decision

All local release-preparation hardening, Gate A–D engineering implementations, sanitized staging deployment templates, operational scripts (`staging-db-preflight.mjs`, `staging-backup.sh`, `staging-deploy.sh`, `staging-rollback.sh`), builds, and automated regression suites passed against the locked baseline:

- **Backend Regressions:** `158/158` tests passed across `33` files (`0` failed, `0` skipped) via Node.js built-in test runner (`ts-node/register`).
- **Frontend Unit Tests:** `16/16` tests passed across `3` files (`0` failed, `0` skipped).
- **Production Builds & Typechecks:** `apps/api` (`tsc -p tsconfig.build.json --noEmit` exit `0`, `npm run build` exit `0`), `apps/web` (`tsc --noEmit` exit `0`, `npm run build` exit `0`). Known legacy limitation preserved unchanged: root `apps/api` `npx tsc --noEmit` exits `2` solely on four obsolete seed/catalog scripts in `apps/api/scripts/*.ts` referencing removed `Item.basePrice`.
- **Database & Historical Preservation:** All `15/15` business table counts and raw-SQL row fingerprints match starting-to-ending inventory identically (`User: 3`, `Category: 75`, `Item: 660`, `ItemAlias: 22`, `Menu: 1`, `MenuItem: 4`, `Quotation: 4`, `QuotationItem: 14`, `QuotationSection: 0`, `AgreementRevision: 0`, `Setting: 2`, `EventQuotationTemplate: 0`, `ReferenceImageAsset: 0`, `ItemCategoryVisibility: 15`, `EventServiceCatalogItem: 0`), `14/14` Prisma migrations and SQL SHA-256 hashes match identically, `152` preserved Phase 2D.5.3C/3D artifacts (`0504f19dd1d0a513af7ca9bcfa69143051349e92bf8d7656dbfa9aded7947bd7`) and `796` broader artifacts are unchanged, `0` orphaned private reference image files, and only `["postgres", "thankam_events"]` exist on the local PostgreSQL instance.

**Staging Deployment Execution Status:** **NO-GO** (prepared locally; staging execution unauthorized and blocked pending owner infrastructure inputs, remote host provisioning, and post-deploy Gate E live verification on an isolated staging target).

---

## 2. Staging Infrastructure Requirements (Owner-Supplied vs. Proposed Templates)

Because this session has strictly local workspace scope with no access to remote servers, registrars, or cloud accounts, concrete hostnames, IP addresses, and provider secrets remain owner-supplied placeholders in `apps/api/.env.staging.example`, `deploy/nginx-thankam.conf.example`, and `deploy/thankam-api.service.example`.

| Component | Prepared Template / Requirement | Status / Owner Decision Needed |
|---|---|---|
| **Domain & DNS** | Dedicated HTTPS staging subdomain (`staging.YOUR_DOMAIN_PLACEHOLDER`, `A`/`AAAA` record pointing to staging reverse proxy, no shared production cookies/origins). | **Pending Owner Input:** Confirm final staging domain & DNS TTL. |
| **Host OS & Runtime** | Ubuntu LTS Linux host verified locally against toolchain equivalents: Node.js `>= 22` / `v24.12.0` tested locally, npm `11.6.2`, PostgreSQL `>= 15` (`PostgreSQL 18.3` tested locally), Nginx + systemd + `age` or `gpg`. | **Pending Owner Provisioning:** Confirm staging VM/host specs & off-server backup target (`OFF_SERVER_TARGET`). |
| **TLS Certificates** | Let's Encrypt / managed CA TLS certificate & private key referenced by `<CERT_PATH>` / `<KEY_PATH>` in `deploy/nginx-thankam.conf.example` (`TLSv1.2 TLSv1.3`, HSTS enabled). | **Pending Owner Provisioning:** Issue cert & populate proxy paths. |
| **Database Isolation** | Dedicated local/VPC PostgreSQL instance & database (`thankam_events_staging`) with independent credentials (`THANKAM_STAGING_USER`); never shares credentials or data with production. | **Pending Owner Provisioning:** Provision staging DB role & connection string. |
| **Reverse Proxy Routing** | `deploy/nginx-thankam.conf.example`: HTTP->HTTPS 301 redirect, `client_max_body_size 60m` (> 50 MB `UPLOAD_MAX_FILE_SIZE_MB`), `/uploads/` mapped strictly with `disable_symlinks on`, `/api/` + `/socket.io/` proxied to loopback `127.0.0.1:4000`, SPA fallback from `<WEB_DIST_DIR>`. Private reference images **never** mapped in Nginx. | **Verified locally** (template inspected & aligned). |
| **Systemd Service** | `deploy/thankam-api.service.example`: Dedicated unprivileged user `<RUN_USER>`, `WorkingDirectory=<APP_ROOT>/apps/api`, `EnvironmentFile=<ENV_FILE>`, `UMask=0027`, `NoNewPrivileges=true`, `PrivateTmp=true`, `journald` logging (`SyslogIdentifier=thankam-api`). | **Verified locally** (template inspected & aligned). |
| **Separated Storage** | Persistent directories outside build tree: `UPLOAD_LOCAL_DIR=/var/lib/thankam-events-staging/public-uploads`, `REFERENCE_IMAGE_DIR=/var/lib/thankam-events-staging/private-reference-images`, `THANKAM_BRANDING_DIR=/var/lib/thankam-events-staging/branding`. Enforced physically via canonical `fs.realpathSync` isolation checks. | **Pending Host Directory Creation** on staging server. |
| **Staging Credentials** | Independent 64-char `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CUSTOMER_PORTAL_JWT_SECRET`, staging-only MSG91 sandbox/allowlisted test key & template, verified-TLS SMTP credentials (`port 465 SSL` or `587 STARTTLS`). | **Pending Owner Secret Injection** into server `<ENV_FILE>`. |

---

## 3. Staging Environment Contract & Security Guardrails

Reviewed and preserved in `apps/api/.env.staging.example`, `apps/api/src/common/utils/cors-config.ts`, `upload-path.util.ts`, and `email.service.ts`:

- `NODE_ENV=staging` activates strict deployment mode (`isStrictDeploymentMode()`).
- **CORS & WebSocket:** Rejects wildcard `*`, HTTP origins, localhost/loopback, private RFC1918 IPs, trailing slashes, and deceptive subdomains (`FRONTEND_URLS`, `APP_URL`, `FRONTEND_URL`, `PUBLIC_ASSET_ORIGIN`). Disallowed origins return controlled non-500 denial without `Access-Control-Allow-Origin`.
- **OTP & Auth:** Staging/production unconditionally disables dev OTP fallback even if `ALLOW_OTP_DEV_FALLBACK=true` is mistakenly set.
- **SMTP TLS:** `buildSmtpTransportConfig()` enforces `rejectUnauthorized: true`, `minVersion: 'TLSv1.2'`, `servername: host`, and throws immediately if `SMTP_TLS_REJECT_UNAUTHORIZED=false`.
- **Branding Normalization:** In strict deployment mode, `SettingsService.upsert('company', ...)` rejects localhost/private URLs on write, while `QuotationsService.normalizeCompanySetting` rewrites legacy local `/uploads/...` URLs at runtime onto `PUBLIC_ASSET_ORIGIN` without mutating DB rows, and document renderers embed the verified local raster logo.
- **Feature Flag:** `QUOTATION_PRESENTATION_FOUNDATION=false` remains off by default during initial staging bring-up.

---

## 4. Gate A — Read-Only Database & Migration Preflight (`deploy/scripts/staging-db-preflight.mjs`)

Implemented in `deploy/scripts/staging-db-preflight.mjs` (`17,449` bytes, SHA-256 `983df96d553397acd2e52f4b7e2d80d814891fc`):

- Opens PostgreSQL inside `SET TRANSACTION READ ONLY` (never alters schema or rows).
- Pins all **14 approved Prisma migration names** and exact **SHA-256 SQL checksums** (`20260508151411_initial_db_setup` through `20261229000000_add_quotation_customer_email`) and verifies local `apps/api/prisma/migrations` matches byte-for-byte.
- Distinguishes `--mode=pre-deploy` (permits clean empty DB `FRESH_EMPTY_DB_READY`, contiguous applied prefix with approved pending migrations `PENDING_APPROVED_MIGRATIONS`, or `ALL_14_MIGRATIONS_VERIFIED`) from `--mode=post-migrate` (requires all 14 completed migrations, zero pending/failed/unapproved rows, nullable `TEXT` column `Quotation.customerEmail`, and all `10` `DEFERRABLE INITIALLY DEFERRED` foreign key constraints verified in `pg_constraint`).
- Rejects `--expected-db` database name mismatches, unmanaged tables lacking `_prisma_migrations`, skipped migration sequences, checksum drift, and incomplete/rolled-back rows.

**Verified Execution Results:**
- Local `thankam_events` DB (`--mode=post-migrate --expected-db=thankam_events`): exit `0`, `ALL_14_MIGRATIONS_VERIFIED`, `14` migrations, `10` deferrable FKs (`release-prep-logs/preflight-gate-a-local-readonly.json`).
- Disposable PostgreSQL DB (`thankam_preflight_gate_a_tmp`, dropped cleanly post-test): verified all 6 positive & fail-closed scenarios (`FRESH_EMPTY_DB_READY`, empty post-migrate block `PRISMA_MIGRATIONS_TABLE_MISSING`, `prisma migrate deploy` -> `ALL_14_MIGRATIONS_VERIFIED`, missing 14th migration detection `PENDING_APPROVED_MIGRATIONS` / `PENDING_MIGRATIONS_REMAINING`, `QUOTATION_CUSTOMER_EMAIL_DRIFT`, `DATABASE_NAME_MISMATCH`) (`release-prep-logs/preflight-gate-a-disposable-verification.json`).

---

## 5. Gate B — Coordinated Staging Backup (`deploy/scripts/staging-backup.sh`)

Implemented in `deploy/scripts/staging-backup.sh` (`8,230` bytes, LF line endings, SHA-256 `fe16455d66524955ba9c6d2ad628d321379f997fc6e43055b6f65fdea12038d3`):

1. Validates `ENV_FILE`, `NODE_ENV=staging`, required directories/secrets, non-overlapping canonical paths (`readlink -f`), required tools (`pg_dump`, `pg_restore`, `psql`, `tar`, `sha256sum`, `systemctl`, `df`, `age`/`gpg`), and minimum disk headroom (`MIN_FREE_KB`).
2. Installs `EXIT INT TERM` trap (`cleanup_and_resume`) tracking `WRITER_STOPPED`, cleaning unencrypted `WORK_DIR` + maintenance flag, and automatically restarting `API_SERVICE` if stopped by the script.
3. Stops `thankam-api.service` and verifies zero active DB writers (`pg_stat_activity`) before capture so PostgreSQL state and persistent files stay point-in-time consistent.
4. Produces custom-format dump (`pg_dump -Fc`) verified with `pg_restore --list`, plus separate `public-uploads.tar.gz`, `private-reference-images.tar.gz`, optional `branding.tar.gz`, and non-secret `manifest.json`.
5. Computes and checks `SHA256SUMS` prior to resuming `thankam-api.service`.
6. Encrypts bundle via `age` or `gpg`, generates `.sha256`, transfers off-server (`s3://` or `rsync`+`ssh`), verifies remote SHA-256 equality, and emits `BACKUP_RECEIPT.json`.

**Verified locally:** `bash -n` exit `0` and `--dry-run` exit `0` (`release-prep-logs/preflight-scripts-syntax.txt`). Live host systemd/`pg_dump`/off-server transfer remains unexecuted until staging provisioning.

---

## 6. Gate C — Strict Error & Provider Log Redaction Hardening

Files updated:
- `apps/api/src/common/utils/log-redaction.util.ts` (SHA-256 `3f895d869ea12d0d5750f78bd2cdbb52ca18c5ca615e4f852882d5a9cd71d9bc`)
- `apps/api/src/modules/notifications/msg91.service.ts` (SHA-256 `960f86bc383bc43dd609e84e352ed4fa2d54fbc78ed8672cbca31a76135d636c`)

Hardening applied:
- Replaced regex-scrubbed arbitrary error string logging in `sanitizeNotificationError()` with **fixed operational messages + validated allowlisted codes only** (`ALLOWLISTED_NETWORK_OR_TLS_CODES`, SMTP 3-digit `responseCode`, HTTP 3-digit `status`/`statusCode`, `AbortError`/`TimeoutError` -> `ETIMEDOUT`, or `UNCLASSIFIED_ERROR`, plus explicit safe recognition of internal SMTP TLS/port config errors). Arbitrary provider prose, URLs, emails, phones, and custom keys never reach logs.
- Hardened `summarizeProviderResponseForLog()` so `type`, `status`, and `code` only emit allowlisted enum values or numeric HTTP/status codes, collapsing unknown values to `UNCLASSIFIED` / `UNCLASSIFIED_CODE`.
- Added `maskOpaqueIdForLog()` so `Msg91Service` never logs raw provider `reqId` strings (`***<last4>` or `[ID_REDACTED]`) and `sendEmail()` throws controlled HTTP-status errors without embedding raw provider `data.errors` / `data.message` text.

---

## 7. Gate D — Customer Review Staleness & Company Settings Concurrency Protection

Files updated:
- `apps/api/src/modules/settings/settings.service.ts` (SHA-256 `a940d4250b1ec369fb8378ff042fd5fc5801d8cbfa6f6c3057090af773d8df58`)
- `apps/api/src/modules/quotations/agreement-protected-initiation.ts` (SHA-256 `77101741b3389c61e16782e9ed95d3d5e4c30866f93da65df69b2873b4a6f3f7`)

Hardening applied:
- `SettingsService.upsert('company', ...)` now executes both `setting.findUnique({ where: { key: 'company' } })`, `setting.upsert`, and `quotation.updateMany` (`reviewVersion: { increment: 1 }` on open uninitiated/unaccepted `COMPANY_DEFAULT`/null quotations) atomically inside a single `Prisma.TransactionIsolationLevel.Serializable` transaction, eliminating read-outside-transaction races between concurrent settings updates or agreement initiation.
- `captureAuthoritativeInitiationInTransaction` now records `companyDefaultTerms` and `companySettingUpdatedAtMs` (`hasCompanySettingCheck`) in `CapturedInitiationStateToken`.
- `executeProtectedPersistenceInsideTransaction` (`Serializable`) reloads `tx.setting` alongside `tx.quotation` and `tx.agreementRevision`, failing closed with `409 Conflict` (`AGREEMENT_STATE_INCONSISTENT`) if `reviewVersion` or company `defaultTerms` / `Setting('company').updatedAt` changed concurrently between artifact capture and persistence.

---

## 8. Controlled Staging Deployment & Four-Level Rollback Procedures

- **`deploy/scripts/staging-deploy.sh`** (SHA-256 `3935a3334ad0762c9c9f03ca797087cd0bcabf1605120730de21e7a48de8aeca`): Enforces `NODE_ENV=staging`, `QUOTATION_PRESENTATION_FOUNDATION=false` (unless `--allow-presentation-flag`), verified Gate B receipt presence, Gate A `pre-deploy`, `npm ci` + workspace builds, explicit `npx prisma migrate deploy` with exact shared `ENV_FILE`, Gate A `post-migrate`, `nginx -t` + reload + `systemctl restart`, and loopback `http://127.0.0.1:4000/api/health` check. **Explicitly prohibits `apps/api npm run deploy`**, which invokes `scripts/fix-units.ts` and mutates catalog units.
- **`deploy/scripts/staging-rollback.sh`** (SHA-256 `d8801eed93f31b6eb4845e5f9b004446ae66964e940c0e083f33eceef8953368`): Implements Levels 1 (feature-flag off), 2 (previous build symlink swap), 3 (verified backup restore **preceded by mandatory forensic DB + storage snapshot** + `recent-quotations-audit.json` capture + separate public/private media restore), and 4 (service freeze preserving failed state).

---

## 9. Verification Summary & File Checksums

| Check | Result | Artifact / Evidence |
|---|---|---|
| API Typecheck (`tsconfig.build.json`) & Build | **PASS** (`exit=0`) | `release-prep-logs/preflight-builds-and-typechecks.txt` |
| API Full `tsc --noEmit` | **Exit 2** (4 legacy `scripts/*.ts` `basePrice` errors only) | `release-prep-logs/preflight-builds-and-typechecks.txt` |
| Web Typecheck & Production Vite Build | **PASS** (`exit=0`) | `release-prep-logs/preflight-builds-and-typechecks.txt` |
| Backend Regression Suite (`33` files) | **PASS** (`158/158`, `0` fail, `0` skipped) | `release-prep-logs/preflight-backend-regression.{txt,json}` |
| Frontend Unit Suite (`3` files) | **PASS** (`16/16`, `0` fail, `0` skipped) | `release-prep-logs/preflight-web-tests.txt` |
| Gate A Local & Disposable DB Preflight | **PASS** (`14` migrations, `10` deferrable FKs, drift blocks verified) | `release-prep-logs/preflight-gate-a-{local-readonly,disposable-verification}.json` |
| Bash Syntax (`-n`) & `--dry-run` Modes | **PASS** (all scripts + rollback Levels 1–4) | `release-prep-logs/preflight-scripts-syntax.txt` |
| Starting vs. Final DB & Artifact Inventory | **PASS** (`15/15` tables, `14/14` SQL hashes, `152` artifacts, `0` orphans) | `release-prep-logs/preflight-{starting,final}-inventory.json` |

---

## 10. Unexecuted Staging Gates, Retained Conditions & Final Declaration

The following items were **NOT executed** locally (out of scope / requires live staging host):
1. Actual staging host provisioning, Nginx TLS cert verification (`nginx -t` on target Linux box), systemd start, and live `staging-backup.sh` + off-server restore rehearsal on staging storage.
2. Live external SMTP (port 465/587 TLS handshake), live MSG91 OTP/email delivery against staging allowlisted recipients, and browser end-to-end verification of `/customer/track` + Socket.IO on the staging domain (Gate E).
3. Retained known release conditions carried forward: M3 payment negation wording edge cases, per-counter customer-request compatibility for the 3 held live-counter candidates, obsolete `apps/api/scripts/*.ts` referencing removed `Item.basePrice`, and keeping `QUOTATION_PRESENTATION_FOUNDATION=false` until staging smoke passes.

**FINAL PREFLIGHT DECLARATION: LOCAL STAGING PREPARATION AND PREFLIGHT VERIFICATION ARE COMPLETE; ACTUAL STAGING DEPLOYMENT REMAINS NO-GO UNTIL OWNER INFRASTRUCTURE APPROVAL, CREDENTIAL PROVISIONING, COORDINATED BACKUP EXECUTION, AND LIVE GATE E STAGING VERIFICATION ARE AUTHORIZED AND COMPLETED.**
