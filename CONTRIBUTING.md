# Contributing to Philosophy Spread

Thanks for your interest in contributing to Philosophy Spread.

## How to contribute

You can contribute in three ways:

1. **Content contributions** (essays, idea-bits, feedback on logic modules)
   - See: https://philosophyspread.live/contribute

2. **Code contributions**
   - Fork/branch
   - Make focused commits
   - Open a PR to `master`

3. **Issue reports / improvements**
   - Open a clear issue with repro steps and expected behavior

## Adding content (essays, Idea-Bits, and logic modules)

Content lives in git-backed MDX collections under `src/content/` and is validated at build time by `src/content.config.ts` and `tests/content-integrity.test.ts`.

- **Shared optional frontmatter fields** (all collections):
  - `updatedDate`: optional revision date (`YYYY-MM-DD`). Automatically updates JSON-LD `dateModified`, `article:modified_time`, and sitemap `<lastmod>`.
  - `draft`: optional boolean (default `false`). Draft entries are automatically excluded from archives, search, RSS, sitemap, and `llms.txt`.
- **Essay images (mandatory R2 optimization pipeline)**:
  - **Rule:** No unoptimized editorial or social image may ever be served or committed under `src/assets/editorial/` or `src/assets/social/`. This rule is enforced in CI by `tests/content-integrity.test.ts` and documented in `src/utils/images.ts` and `scripts/sync-media-r2.ts`.
  - Place source images locally (outside git, e.g., `./media/editorial/<slug>.png` and `./media/social/<slug>.png`) and run:
    ```bash
    pnpm sync:media -- --dir ./media
    ```
  - `scripts/sync-media-r2.ts` automatically strips EXIF metadata, transcodes editorial covers to AVIF (`<= 1280px`, `<= 180 KB`) and social cards to progressive MozJPEG (`1200x630`, `<= 120 KB`), enforces an 8 GB bucket ceiling (80% of R2's free tier), uploads only changed hashes to R2 (`philosophy-spread-media`), and updates `src/constants/media-manifest.json`.
  - Set `imageSrc: "/<slug>.avif"` and `imageAlt` in essay frontmatter. `src/utils/images.ts` serves the optimized image directly from `https://media.philosophyspread.live` (cached 30 days at Cloudflare Edge, 1 year in browsers).
- **Automatic outputs**: Adding any published MDX file automatically updates `/rss.xml` (capped at latest 50), `/llms.txt` (capped at latest 50 per section), `/sitemap.xml`, and—after syncing D1—SSR archives (`/essays/`, `/bits/`, tag archives, `/authors/`), and server-side FTS5 search (`/api/search`).

## Hybrid Architecture (Git/MDX + Cloudflare D1 & R2)

- **Individual articles** (`/essays/[slug]/`, `/bits/[slug]/`, `/logic-modules/[slug]/`) remain prerendered static HTML built from Git MDX for ~20 ms TTFB and zero runtime D1 cost.
- **Archives, tags, contributors, and full-text search** (`/essays/`, `/bits/`, `/authors/`, `/api/search`) query Cloudflare D1 (`philosophy-spread-db`, SQLite FTS5) and are aggressively cached via Cloudflare Cache API (`caches.default` + `s-maxage` + `stale-while-revalidate`).
- **Local D1 workflow**:
  ```bash
  pnpm db:migrate:local
  pnpm sync:d1:local
  ```
- **Remote D1 workflow** (runs automatically on `master` pushes via `.github/workflows/sync-cloudflare-content.yml` once secrets are configured):
  ```bash
  pnpm db:migrate:remote
  pnpm sync:d1:remote
  ```
  - Sync is SHA-256 hash-diffed (unchanged entries perform `0` D1 writes) and aborts if a run exceeds `10,000` writes (10% of D1's 100k/day free write ceiling).
- **Free-Tier Hard-Cap Guardrails** (`src/utils/cf-budget.ts` + `cloudflare.config.ts`):
  - Per-IP search rate limiting (`SEARCH_RATE_LIMIT_PER_MIN`, default `30` req/min -> `429 Retry-After`).
  - Per-isolate daily D1 row-read circuit breaker (`D1_ISOLATE_ROW_READ_CAP`, default `250,000`) + automatic 15-minute cooldown if Cloudflare reports a quota/overload error (`503 Retry-After`).
  - Emergency manual kill switch: set `FREE_TIER_GUARD_SHUTOFF="true"` in Worker env vars to pause D1 routes immediately while static pages and R2 assets keep serving.
  - Observability logs/traces are sampled (`10%` logs, `5%` traces) to stay within Workers free log retention.
  - **Recommended dashboard safeguard:** Keep Workers on the Free plan (which hard-caps rather than bills overages) and enable Cloudflare Usage/Billing Notifications in the Cloudflare dashboard.

## Adding an author

1. Add one record to `AUTHORS` in `src/constants/authors.ts`: a slug `id` (for example `jane-doe`), the display `name`, an optional short `bio`, and up to two `links` (`{ label, url }`, http/https only).
2. Use the slug as the `author:` value in essay and Idea-Bit frontmatter.
3. The authors index, author profile pages, bylines, and sitemap update automatically at build time. An unknown slug fails the build.

## CI workflows (detailed)

This repository uses two focused GitHub Actions workflows:

### 1. Build + Fallow
File: `.github/workflows/build-fallow.yml`

**Runs on:**
- push to `master`
- PRs targeting `master`

**Execution optimization:**
- Uses workflow concurrency to cancel duplicate in-progress runs for the same branch/PR head.
- Uses pnpm dependency caching via `actions/setup-node` (requires pnpm setup before caching) to speed up installs.

**What it does (normal path):**
1. Installs dependencies
2. Runs TypeScript linting, Astro diagnostics, and utility unit tests
3. Runs `pnpm build`
4. Runs `pnpm fallow --no-cache` with `.github/fallow.ci.json`
5. Parses and classifies findings:
   - **blocking code findings** (blocking)
   - **duplicate clone findings** (warning only)
   - **maintainability findings** (warning only)

**Fail/block rules:**
- Build failure -> workflow fails
- Fallow report failure -> workflow fails (via a follow-up gate step)
- Blocking code findings > 0 -> workflow fails (blocks merge when required checks are enabled)
- Duplicate findings > 0 -> workflow does not fail; it warns and tags the actor

**PR to `master` extra behavior:**
- Posts/updates one PR comment containing a short summary (exit code, blocking code count, duplicate clone groups, and maintainability findings) plus the full Fallow JSON report in a collapsible section.
- The comment uses marker `<!-- fallow-full-report-pr -->` for stable discovery.

### 2. Sync Content to Cloudflare D1
File: `.github/workflows/sync-cloudflare-content.yml`

**Runs on:**
- push to `master` when `src/content/**`, `src/constants/authors.ts`, `migrations/**`, or `scripts/sync-content-d1.ts` change
- manual `workflow_dispatch`

**Required repository secrets (Settings -> Secrets and variables -> Actions):**
- `CLOUDFLARE_API_TOKEN` — Scoped API token with **Account -> D1:Edit** permission
- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare Account ID (`e338c1acca08049c405117d7cf92b4d1`)

If these secrets are not yet configured, the workflow emits a warning and skips cleanly without failing merges.

## Maintainer-only emergency bypass

For urgent production situations, there is a maintainer-only bypass flag.

- **Flag:** `[skip-tanmay-gates]`
- **Who can use it:** only GitHub user **`tanmay442`**
**Where it works:**
- direct `push` to `master` (skips Build + Fallow workflow)

If anyone else uses this flag, it has no effect.

## Deployment (Cloudflare Workers Builds)

The deploy commands live in the Cloudflare Workers Builds trigger settings
(dashboard), not in this repo. Keep them as follows:

- **Production** (push to `master`): build `pnpm run build`, deploy
  `npx cf deploy --prebuilt`. Serves `philosophyspread.live` at 100% traffic.
- **Non-production branches**: build `pnpm run build`, deploy
  `npx cf workers versions create --prebuilt`. Uploads a version only (no
  traffic shift) and reports a version preview URL
  (`<version-id>-philosophy-spread…workers.dev`, `x-robots-tag: noindex`).
  This is the legacy version-upload model; the Worker Previews product is
  deliberately not adopted (switching is irreversible).
- The non-production trigger sets environment variable
  `PREVIEW_CLERK_PUBLISHABLE_KEY` to a dummy test key
  (`pk_test_…clerk.accounts.dev`). Set it to a real Clerk **test** instance
  key to exercise auth in previews.

Clerk key selection lives in `cloudflare.config.ts`: development and preview
evaluations resolve test keys (a live key there throws), everything else
resolves the live key. Local development reads `.dev.vars`, then `.env`
(see `.env.example`); unset means a dummy test key. CI asserts the
built output carries the live key.

Known limitations, recorded deliberately:

- Astro sessions are explicitly disabled (`session: false` in `astro.config.mjs`) so the Cloudflare adapter does not provision an unused `SESSION` KV binding. `IMAGES` remains adapter-injected for image processing. Verify KV isolation empirically before re-enabling session storage.
- `patches/astro@7.5.1.patch` backports the upstream image-service entry
  guard (withastro/astro#18857). pnpm hard-errors on an unused patch, so
  delete the patch on the first Astro bump that includes the fix.
- Owner PRs rely on the `master` ruleset's always-bypass for `tanmay442`
  (this repo's `.github/CODEOWNERS` requires owner review otherwise).

## Branch protection recommendation

On `master`, require these checks:
- `Build + Fallow / build-fallow`

This ensures failing build/dead-code states block merge while CodeRabbit remains the automated review tool.

---

**Footer reminder:** maintainer emergency bypass flag is `[skip-tanmay-gates]` (only `tanmay442`).
