# Build Verification (Checkpoint D)

- `apps/api`: `npx tsc -p tsconfig.build.json --noEmit` -> **PASS** (exit 0)
- `apps/api`: `npm run build` (`prisma generate && nest build`) -> **PASS** (exit 0)
- Compiled `dist/` PDF rendering with bundled Noto Sans fonts -> **PASS**
- `apps/web`: `npx tsc -p tsconfig.app.json --noEmit` -> **PASS** (exit 0)
- `apps/web`: `npm run build` (`tsc -b && vite build`) -> **PASS** (exit 0)
- `apps/api` repo-wide `npx tsc --noEmit`: 7 pre-existing `Item.basePrice` errors in 4 inactive `scripts/*.ts` files remain untouched.
