# Build Verification (Checkpoint C)

- `apps/api`: `npx tsc -p tsconfig.build.json --noEmit` -> **PASS** (exit 0)
- `apps/api`: `npm run build` (`prisma generate && nest build`) -> **PASS** (exit 0)
- Compiled `dist/` execution (`node -e "require('./dist/modules/quotations/quotation-structured-pdf-renderer')..."`): **PASS** (`DIST_PDF_BYTES: 14919`, header `%PDF-`, bundled Noto Sans fonts resolved from compiled `dist/`).
- `apps/web`: `npx tsc -p tsconfig.app.json --noEmit` -> **PASS** (exit 0)
- `apps/web`: `npm run build` (`tsc -b && vite build`) -> **PASS** (exit 0)
- `apps/api` repo-wide `npx tsc --noEmit`: 7 pre-existing `Item.basePrice` errors in 4 inactive `scripts/*.ts` files (outside Checkpoint C scope).
