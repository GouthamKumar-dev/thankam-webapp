# THANKAM EVENTS MANAGEMENT

## Final Staging Operational Safeguards & Infrastructure Plan

**Date:** 2026-12-29  
**Repository:** `E:\Thankam-Events\thankam_events`  
**Scope:** Local operational safeguards (`SP-F01` through `SP-F10`), synthetic staging provisioning plan, Ubuntu 24.04 LTS staging deployment runbook, and proportionate verification.  
**Execution Boundaries:** Strictly local workspace & disposable local PostgreSQL 18.3 tests only. Zero remote infrastructure, DNS, SSL, or remote DB actions; zero new or modified Prisma migrations; zero business/catalog mutations; `QUOTATION_PRESENTATION_FOUNDATION=false` persistently; zero live SMTP/MSG91 requests.

---

## 1. Deployment Readiness Decision (**NO-GO** for Execution)

Local engineering, security hardening, and operational scripting for **SP-F01 through SP-F10** are complete and verified against the locked baseline (`158/158` backend regression tests across `33` files, `16/16` unaffected frontend unit tests reused from matching source/config, `apps/api` `tsconfig.build.json` typecheck & Nest build exit `0`, identical `15/15` starting-to-final business table fingerprints, `14/14` migrations & SQL hashes, `152` historical artifacts, `0` orphaned private reference images).

**Staging Deployment Execution Status:** **NO-GO** — owner approved **Separate staging VPS (`2 vCPU / 4 GB RAM / 50 GB SSD`)**, while off-server backup destination (`Decide later`), remote host provisioning, credentials, and post-deploy **Gate E** verification remain pending.

---

## 2. SP-F01 through SP-F10 Resolution Matrix

| ID | Finding | Resolution Status | Verification Evidence |
|---|---|---|---|
| **SP-F01** | `Quotation.customerEmail` compatibility | **Resolved locally** | `deploy/scripts/staging-db-preflight.mjs` checks `data_type = 'text'`, `udt_name = 'text'`, `is_nullable = 'YES'`, `column_default IS NULL` even when migration 14 is pending. Verified permitting genuinely absent pending column and blocking bad default / `INTEGER NOT NULL` in pre-deploy and post-migrate modes (`release-prep-logs/op-plan-safeguards-verification.json`). |
| **SP-F02** | Approved FK definitions | **Resolved locally** | `staging-db-preflight.mjs` parses all `40` FKs directly from the 14 SHA-256-verified migration SQL files (including composite `QuotationSection_same_quotation_parent_fkey` & `QuotationItem_same_quotation_section_fkey`) and validates `pg_constraint` table/column arrays in order, `ON DELETE`/`ON UPDATE`, `DEFERRABLE`, `INITIALLY DEFERRED`, and `convalidated`. Tested negative drift on reversed composite columns and `NOT VALID` FK. |
| **SP-F03** | Coordinated writer isolation | **Resolved locally (host verification required)** | `deploy/scripts/staging-backup.sh` activates Nginx HTTP 503 `maintenance.flag`, stops `thankam-api-staging.service`, drains `thankam-staging` OS processes (`pgrep`), rejects non-isolated `pg_stat_activity` (`<> 'idle'`, API app names, or external roles), checks open handles (`fuser` when present), and re-verifies zero writers post-capture before trusting the archive. Enforces assumption that all external traffic enters via Nginx/systemd; host validation pending. |
| **SP-F04** | Dry-run & interruption safety | **Resolved locally** | `--dry-run` exits cleanly prior to locking, flags, or traps. Shared `flock -n` (`ops.lock`) prevents concurrent backup/deploy/rollback overlap. `trap` registers only after lock/owned state setup and cleans only owned `.work-*` / empty bundle dir / owned `maintenance.flag` (preserving pre-existing flags) while restarting only services stopped by the script. Verified via Git Bash simulations. |
| **SP-F05** | Backup packaging & checksums | **Resolved locally** | `staging-backup.sh` strips `?schema=...` for `psql`/`pg_dump`, handles fresh DBs lacking `_prisma_migrations`, emits ISO-8601 `timestampUtc`, stages payload into `$WORK_DIR/payload` (`STAGE_DIR`) outside outer TAR bundle, and includes `opId`, `releaseId`, `applicationVersion`, DB/role/storage paths, config SHA-256 refs, and migration inventory. All artifact SHA-256 digests in Section 3.2 are verified 64-character hashes. |
| **SP-F06** | Substantive receipt & feature gate | **Resolved locally** | `deploy/scripts/validate-backup-receipt.mjs` validates non-symlink regular file under `BACKUP_ROOT`, `.sha256` sidecar, POSIX permissions, `receiptVersion === 1`, `offServerVerified === true`, `environment`, `databaseName`, `databaseRole`, canonical upload/private paths, freshness (`<= 12h`), expected `--op-id`, and live archive SHA-256 match. `staging-deploy.sh` requires `--expected-backup-op=<opId>`, removes `--allow-presentation-flag`, enforces `QUOTATION_PRESENTATION_FOUNDATION=false` unconditionally, and preserves failed releases after symlink switch. |
| **SP-F07** | Explicit staging isolation | **Resolved locally** | Generic templates replaced by `deploy/nginx-thankam-staging.conf.example` and `deploy/thankam-api-staging.service.example`. All scripts enforce `thankam-api-staging.service`, `thankam-staging`, `thankam_events_staging`, `thankam_staging_user`, `127.0.0.1:4010`, `/opt/thankam-events-staging`, `/var/lib/thankam-events-staging`, and `/var/backups/thankam-events-staging`. |
| **SP-F08** | Safe non-destructive rollback | **Resolved locally** | Removed `pg_restore --clean` and storage deletion from `deploy/scripts/staging-rollback.sh`. Safe rollback provides only: Level 1 (feature containment `=false`), Level 2 (forward-correction read-only diagnostics), Level 3 (schema-compatibility-checked `current` symlink rollback), Level 4 (503 freeze + stop API). Coordinated Disaster Recovery is a separate authorized procedure (Section 6.1). |
| **SP-F09** | Payment concurrency gate | **Verified locally on disposable PostgreSQL 18.3; retained as staging acceptance gate** | Executed `apps/api/test/sp-f09-payment-concurrency.verify.ts` using two independent `PrismaClient` connections (`clientA`, `clientB`) against disposable `thankam_sp_f09_concurrency_tmp` (subsequently dropped): verified stale customer response `409`, interleaved `SettingsService.upsert` (`Serializable`) blocking `persistProtectedInitiation` (`0` revisions persisted), and parallel `Promise.all` `Serializable` contention integrity (`release-prep-logs/op-plan-sp-f09-pg-concurrency.json`). Mocked unit tests are not treated as DB proof. |
| **SP-F10** | Provider identifier redaction | **Resolved locally** | `maskOpaqueIdForLog()` in `apps/api/src/common/utils/log-redaction.util.ts` returns `[PROVIDER_ID_REDACTED]` (zero characters/suffixes) whenever `isStrictDeploymentMode()` is true (`staging`/`production`), while `Msg91Service` logs only internally generated `corr_<12-hex>` correlation IDs (`generateInternalCorrelationId()`). Tested with sensitive sentinels in `NODE_ENV=staging` (`release-preparation-security.test.ts`). |

---

## 3. Infrastructure Configuration & Delivered Operational Artifacts

### 3.1 Confirmed vs. Proposed Staging Infrastructure

| Parameter | Value | Status |
|---|---|---|
| Domain | `staging.thankamevents.in` | **Confirmed by owner** |
| Operating System | Ubuntu 24.04 LTS | **Confirmed by owner** |
| Staging Data Policy | Synthetic data only (zero production PII/agreements/private images) | **Confirmed by owner** |
| Hosting Arrangement | **Separate staging VPS** | **Approved by owner** |
| Server Specifications | `2 vCPU`, `4 GB RAM`, `50 GB SSD` | **Approved by owner** |
| Runtime | Node.js 24 LTS | **Proposed — confirm during provisioning** |
| Database Engine | PostgreSQL 18 (`thankam_events_staging`, role `thankam_staging_user`) | **Proposed — confirm during provisioning** |
| Off-Server Backup | **Decide later** (Cloudflare R2, Amazon S3, or separate backup server) | **Pending owner selection** |
| Service & Runtime User | `thankam-api-staging.service`, Linux user/group `thankam-staging` | **Standardized staging identity** |
| API Binding & Paths | `127.0.0.1:4010`, `/opt/thankam-events-staging` (`releases/<id>` + `current`), `/etc/thankam-events-staging`, `/var/lib/thankam-events-staging` (`public-uploads`, `private-reference-images`, `branding`, `run`), `/var/backups/thankam-events-staging` | **Standardized staging identity** |

### 3.2 Exact Artifact Inventory & 64-Character SHA-256 Checksums

| File | Bytes | SHA-256 |
|---|---|---|
| `apps/api/.env.staging.example` | 2181 | `78d9c11447c83050dce89191f33f2f79fec9a49a6e9f81765078dcc4f0d9d9dc` |
| `deploy/nginx-thankam-staging.conf.example` | 3803 | `94d17f2108aeed744b54b2e135906b04e39492a8f92a7512645ca25323c741ac` |
| `deploy/thankam-api-staging.service.example` | 787 | `12d2e752b95893c0f445a974accc24e45d08616c2cddbc7b6faa90dfe3ddb5a` |
| `deploy/scripts/staging-db-preflight.mjs` | 25373 | `528063335adf79ed64a2329b4b39cdeb42a3dc5062894e51399840a0193ecf56` |
| `deploy/scripts/validate-backup-receipt.mjs` | 8665 | `0e50d4d6d2be64911c6dfb125c2a26ed82563311ed0bc6d6457faa43d29aeda4` |
| `deploy/scripts/staging-backup.sh` | 13836 | `85d1948284fb9c11de6094e8af4151cb6096fa1d850d3f5e035604f2d01aab5e` |
| `deploy/scripts/staging-deploy.sh` | 7969 | `bc58dd0a477b30e58ecaf4c5c6ecd50c68a00d412857045f11829ccdcca8bf32` |
| `deploy/scripts/staging-rollback.sh` | 5368 | `d5da0d5f334c56906d110c5446c5cc7b0f21879b30015f5e5e81ee58cb6c54c2` |
| `deploy/scripts/staging-provision-synthetic.mjs` | 16864 | `f5b6b9e278d2f9cf6d225d8cae7b2e20a4c25b9371b2002389e55b80d6df2af5` |
| `apps/api/src/common/utils/log-redaction.util.ts` | 5926 | `dd045f199d35784e21cb1b08275358261d6e7bfa42a6120fd936eb81c3969188` |
| `apps/api/src/modules/notifications/msg91.service.ts` | 12984 | `99269b3526880c54930352d0766c2d4efc3bad117c87e1c12564a0212eb43316` |
| `apps/api/src/modules/settings/settings.service.ts` | 6151 | `a940d4250b1ec369fb8378ff042fd5fc5801d8cbfa6f6c3057090af773d8df58` |
| `apps/api/src/modules/quotations/agreement-protected-initiation.ts` | 59474 | `77101741b3389c61e16782e9ed95d3d5e4c30866f93da65df69b2873b4a6f3f7` |
| `apps/api/src/modules/quotations/release-preparation-security.test.ts` | 57693 | `48fb6efd89f8177f4df94c419063a3dacaf72bc506ec1fe5ecb09dfb90440867` |
| `apps/api/test/sp-f09-payment-concurrency.verify.ts` | 11101 | `496238b428a2788474fc6774158df26679896a420550f50eeea8d417a28e6efd` |

---

## 4. Synthetic Staging Provisioning Plan

Implemented and guarded in `deploy/scripts/staging-provision-synthetic.mjs`:

1. **Sanitized Catalog Export (offline/read-only from approved catalog source):** Exports **only** `Category` (`75`), `Item` (`660` = `602` active Food + `25` inactive duplicate Food + `33` active non-Food), `ItemAlias` (`22`), `ItemCategoryVisibility` (`15`), and verifies `0` `EventServiceCatalogItem` records (`THANKAM_SANITIZED_CATALOG_V1` + `.sha256`). Sanitizes `imageUrl` fields (stripping local `/uploads/...` and non-approved host URLs, permitting only `https://cdn.eypas.com/...` thumbnails; zero `User`, `Quotation`, `AgreementRevision`, `ReferenceImageAsset`, `Media`, or secret rows).
2. **Staging Guarded Provision (`--mode=provision-staging --confirm-synthetic-staging`):**
   - Refuses execution unless `NODE_ENV=staging`, `current_database() === 'thankam_events_staging'`, `current_user === 'thankam_staging_user'`, and target business tables are empty.
   - Verifies bundle SHA-256 and exact catalog counts/hierarchy before writing.
   - Never runs `apps/api/prisma/seed.ts`, `fix-units.ts`, or `apps/api npm run deploy`.
   - Creates dedicated synthetic `ADMIN` and `STAFF` staging credentials from environment variables (`STAGING_SEED_ADMIN_PASSWORD`, `STAGING_SEED_STAFF_PASSWORD`), synthetic `Setting('company')` (`https://staging.thankamevents.in`, `50/40/10` default terms), demo branding asset references under `/var/lib/thankam-events-staging/branding`, and fictional `Q-STG-2026-0001` quotation data.
   - **Verified locally** against disposable PostgreSQL database `thankam_sp_prov_tmp` (subsequently dropped): refused missing confirmation, refused `NODE_ENV=production`, refused DB identity mismatch, and provisioned exact `75`/`660`/`22`/`15`/`602`/`25`/`33`/`0` catalog + `2` synthetic users + `1` synthetic quotation (`release-prep-logs/op-plan-safeguards-verification.json`).

---

## 5. Ubuntu 24.04 LTS Host-Specific Staging Deployment Runbook

> Values marked *(Proposed)* remain subject to owner approval before host provisioning.

1. **Host Resource & Port Verification (Approved VPS: 2 vCPU / 4 GB RAM / 50 GB SSD):** Verify free disk headroom (`>= 10 GB` alongside 50 GB SSD budget; tune `MIN_FREE_KB` cleanly if needed), memory, UFW firewall allowing only SSH (allowlisted admin IP), `80/tcp`, and `443/tcp`; verify `127.0.0.1:4010` and `127.0.0.1:5432` are unbound externally.
2. **Runtime Installation:** Install Ubuntu 24.04 LTS packages: Node.js 24 LTS, npm, PostgreSQL 18 (proposed), Nginx, `age`, AWS/R2 CLI (`aws`), `flock`, and Certbot/ACME client.
3. **Dedicated Identities & Paths:** Create non-login runtime user `thankam-staging`; create `/opt/thankam-events-staging/releases`, `/etc/thankam-events-staging` (`0750 root:thankam-staging`), `/var/lib/thankam-events-staging/{public-uploads,private-reference-images,branding,run}`, and `/var/backups/thankam-events-staging`. Create PostgreSQL role `thankam_staging_user` and isolated database `thankam_events_staging`.
4. **DNS & HTTPS:** Create DNS record for `staging.thankamevents.in` pointing to staging VPS IP; issue TLS certificate for `<CERT_PATH>` / `<KEY_PATH>`.
5. **Nginx, Systemd & Restricted Access:** Install `deploy/nginx-thankam-staging.conf.example` enabling IP allowlist / Basic Auth gate (`auth_basic`) prior to public preview and ensuring `/uploads/` maps only `public-uploads` with `disable_symlinks on` while `private-reference-images` is unmapped. Install `deploy/thankam-api-staging.service.example` (`thankam-api-staging.service`) and run `systemctl daemon-reload`.
6. **Environment Configuration & Precedence:** Populate `/etc/thankam-events-staging/thankam-api-staging.env` (`0640 root:thankam-staging`) from `apps/api/.env.staging.example` with independent 64-char JWT secrets, `API_HOST=127.0.0.1`, `API_PORT=4010`, strict `https://staging.thankamevents.in` origins, and `QUOTATION_PRESENTATION_FOUNDATION=false`. Remove any `.env` file inside `/opt/thankam-events-staging` so systemd `EnvironmentFile` and sourced shell `ENV_FILE` share a single authoritative configuration.
7. **Gate A & Gate B Pre-Deploy Backup:** Run `deploy/scripts/staging-db-preflight.mjs --mode=pre-deploy --env-file=... --expected-db=thankam_events_staging`, then execute `deploy/scripts/staging-backup.sh` (`flock` + Nginx 503 maintenance + `thankam-api-staging.service` stop + R2 encrypted upload) to produce a verified `BACKUP_RECEIPT.json`.
8. **Versioned Release Deployment:** Execute `deploy/scripts/staging-deploy.sh --release-src=<staged_dir> --release-id=<id> --backup-receipt=<path> --expected-backup-op=<opId>` (never run `apps/api npm run deploy`): validates receipt substantively (SP-F06), enforces `QUOTATION_PRESENTATION_FOUNDATION=false`, builds workspace (`npm ci` + `build`), executes `npx prisma migrate deploy`, runs Gate A `--mode=post-migrate`, atomically switches `/opt/thankam-events-staging/current`, tests/reloads Nginx, starts `thankam-api-staging.service`, preserves failed releases post-switch (maintaining 503 containment or safely restoring compatible prior release), and checks `curl -fsS http://127.0.0.1:4010/api/health`.
9. **Synthetic Provisioning (initial empty staging DB only):** Run `deploy/scripts/staging-provision-synthetic.mjs --mode=provision-staging --confirm-synthetic-staging` with verified sanitized catalog bundle and synthetic secrets.
10. **Gate E Live Acceptance & Controlled Structured Activation:** Execute live SMTP TLS handshake, allowlisted MSG91 OTP/email delivery, browser `/customer/track` + Socket.IO checks, and live real-PostgreSQL SP-F09 check against staging before **any** separately authorized toggle of `QUOTATION_PRESENTATION_FOUNDATION=true`.

### 5.1 Safe Containment vs. Coordinated Disaster Recovery (SP-F08)

- **Ordinary Rollback (`deploy/scripts/staging-rollback.sh`):** Strictly non-destructive (`--level=1` feature containment `=false`, `--level=2` forward-fix diagnostics, `--level=3` schema-checked versioned `current` symlink rollback, `--level=4` maintenance 503 freeze + API stop).
- **Coordinated Disaster Recovery (separate incident-only procedure):** Requires explicit incident approval, pre-recovery forensic `pg_dump -Fc` + storage snapshot of the failed state, target DB identity lock, isolated non-production restore rehearsal, SHA-256 + `age` decryption verification of the encrypted R2 bundle, restored `AgreementRevision` integrity re-verification, and post-deployment record reconciliation before any traffic resumes.

---

## 6. Proportionate Verification & Baseline Preservation Summary

- **Full Backend Regression (`33` files):** `158/158` passed (`0` failed, `0` skipped) including new **SP-F10** strict sentinel tests in `apps/api/src/modules/quotations/release-preparation-security.test.ts` (`release-prep-logs/op-plan-backend-regression.{txt,json}`).
- **Frontend Unit Tests & Web Build (unaffected — reused):** `16/16` passed across `3` files, `web tsc --noEmit` & Vite build exit `0` (`release-prep-logs/preflight-web-tests.txt`, `release-prep-logs/preflight-builds-and-typechecks.txt`).
- **API Build & Typecheck:** `tsc -p tsconfig.build.json --noEmit` exit `0`; `npm run build` exit `0`; full `tsc --noEmit` exits non-zero solely on the four unchanged legacy `apps/api/scripts/*.ts` files referencing removed `Item.basePrice` (`release-prep-logs/op-plan-api-builds.txt`).
- **Script Syntax Checks:** All 3 `.sh` scripts passed `bash -n` (Git Bash) and all 3 `.mjs` scripts passed `node --check` (`release-prep-logs/op-plan-scripts-syntax.txt`).
- **Gate A (`SP-F01` / `SP-F02` / Local DB):** Read-only check against `thankam_events` (`ALL_14_MIGRATIONS_VERIFIED`, `40/40` derived FKs, `10` deferrable FKs, `sameQuotationFksVerified: true`, compatible `Quotation.customerEmail`) (`release-prep-logs/op-plan-gate-a-local-readonly.json`), plus negative drift tests against disposable PostgreSQL 18.3 DB `thankam_op_plan_spf01_02_tmp` (`release-prep-logs/op-plan-safeguards-verification.json`).
- **SP-F09 Real PostgreSQL Concurrency:** Verified against disposable PostgreSQL 18.3 DB `thankam_sp_f09_concurrency_tmp` using two independent `PrismaClient` instances (`release-prep-logs/op-plan-sp-f09-pg-concurrency.json`).
- **Bash Operational Simulations (`SP-F03`..`SP-F08`):** Simulated via Git Bash using mocked `systemctl`/`psql`/`pg_dump`/`age`/`aws`/`flock`/`pgrep`/`df` (distinguished explicitly from live Ubuntu 24.04 systemd host verification, which remains unexecuted).
- **Preservation Inventories:** `op-plan-final-inventory.json` matches `op-plan-starting-inventory.json` identically across all `15/15` business tables, all `14/14` migrations and SQL SHA-256 hashes, `152` preserved Phase 2D.5.3C/3D artifacts (`0504f19dd1d0a513af7ca9bcfa69143051349e92bf8d7656dbfa9aded7947bd7`), `796` broader artifacts, `13` upload files, `0` orphaned private reference images, and active DBs `["postgres", "thankam_events"]`.

---

## 7. Remaining Owner Decisions & Unexecuted Live Host Gates

1. Select final **off-server encrypted backup destination** (deferred by owner: Cloudflare R2, Amazon S3, or separate backup server) and provide target credentials.
2. Confirm staging VPS host IP, Node.js 24 LTS & PostgreSQL 18 runtime packages, DNS record for `staging.thankamevents.in`, TLS certificate, admin IP allowlist / `.htpasswd`, staging MSG91 allowlisted recipient/template keys, verified-TLS SMTP credentials, and synthetic ADMIN/STAFF passwords.
3. Authorize separate staging host provisioning and execute live Gate B backup/restore rehearsal, real systemd writer isolation check, and **Gate E** (SMTP/MSG91/browser `/customer/track`).

**FINAL STAGING OPERATIONAL PLAN PREPARED LOCALLY. SP-F01 THROUGH SP-F10 RESOLVED OR EXPLICITLY RETAINED AS APPROVED ACCEPTANCE GATES. EXISTING APPLICATION, MIGRATION, REGRESSION AND HISTORICAL BASELINES PRESERVED. NO INFRASTRUCTURE MODIFIED AND NO DEPLOYMENT EXECUTED. AWAITING FINAL HOSTING, BACKUP DESTINATION AND SEPARATE STAGING DEPLOYMENT AUTHORIZATION.**
