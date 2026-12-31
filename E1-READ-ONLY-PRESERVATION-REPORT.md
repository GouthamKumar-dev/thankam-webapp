# E1 Supporting Audit — Read-Only Preservation Evidence Report

## 1. Verification Method

Preservation was verified programmatically rather than asserted from intent:
- **Repository:** Compared starting vs ending `git rev-parse --abbrev-ref HEAD`, `git rev-parse HEAD`, SHA-256 hashes of all `33` pre-existing tracked modifications (`trackedHashes`), Prisma migration folder inventory (`11` directories), and full `git status --porcelain=v1` paths ([repository-starting-state.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/repository-starting-state.json), [repository-ending-state.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/repository-ending-state.json), [repository-preservation-verification.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/repository-preservation-verification.json)).
- **Database:** Executed both starting and ending queries inside PostgreSQL `SET TRANSACTION READ ONLY` against `thankam_events` (`public`, port `5432`), verifying applied `_prisma_migrations` (`11` rows), `11` table/category counts, and `9` SHA-256 business-data fingerprints ([database-starting-inventory.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/database-starting-inventory.json), [database-ending-inventory.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/database-ending-inventory.json), [database-preservation-verification.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/database-preservation-verification.json)).

## 2. Repository Preservation Results

- **Branch & Commit Unchanged:** `main` @ `b63c87017d40070e66e0070278cc9729cec6ef62`.
- **Tracked Modifications:** All `33` pre-existing tracked files retain byte-identical SHA-256 digests (`trackedHashesIdentical: true`). Zero changes to application source, `schema.prisma`, migrations, `package.json`, lockfiles, `.env`, tests, or accepted C+/D+ HTML/PDF artifacts.
- **Newly Added Files:** Strictly the `9` E.1 audit reports and read-only JSON exports under `artifacts/phase-2d5-3e1/` (`onlyAuditFilesAdded: true`, `preserved: true`).

## 3. Database Preservation Results

- **Target Match:** `true` (`thankam_events`, `public`, `5432`).
- **Applied Migrations Match:** `true` (`11/11`).
- **Table Counts Match:** `true` (`items: 660`, `categories: 50`, `aliases: 10`, `menuItems: 4`, `quotationItems: 14`, `quotations: 4`, `agreements: 0`, `activeFoodItems: 627`, `foodCategories: 34`, `sections: 0`, `privateNotes: 0`).
- **Business-Data Fingerprints Match:** `true` (`9/9` SHA-256 digests byte-identical).
- **Agreement Status Distribution:** Unchanged (`NOT_INITIATED: 4`, `0` `AgreementRevision` rows).
