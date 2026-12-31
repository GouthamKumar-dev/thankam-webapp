# Build Verification (Checkpoint B)

- `apps/api`: `npx tsc -p tsconfig.build.json --noEmit` -> **PASS** (exit 0)
- `apps/api`: `npm run build` (`prisma generate && nest build`) -> **PASS** (exit 0)
- `apps/web`: `npx tsc -p tsconfig.app.json --noEmit` -> **PASS** (exit 0)
- `apps/web`: `npm run build` (`tsc -b && vite build`) -> **PASS** (exit 0)
- `apps/api` repo-wide `npx tsc --noEmit`: pre-existing 7 errors in 4 inactive `scripts/*.ts` files (`Item.basePrice`, untouched by Checkpoint B).
