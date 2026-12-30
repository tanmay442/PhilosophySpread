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
  - `related`: optional list of cross-collection paths (for example `["essays/architecture-of-thought", "logic-modules/module01-propositions"]`) to pin items into **Connected Reading**. Automatic backlinks and tag/topic matching also populate Connected Reading without manual configuration.
- **Essay images (automatic discovery)**:
  - Drop an editorial image in `src/assets/editorial/<slug>.avif` (or `.webp`/`.png`/`.jpg`) and optionally a 1200×630 JPEG in `src/assets/social/<slug>.jpg`.
  - Set `imageSrc: "/<slug>.avif"` and `imageAlt` in essay frontmatter. `src/utils/images.ts` resolves both editorial and social images automatically by filename stem — no component edits required.
- **Automatic outputs**: Adding a published MDX file automatically updates archives, tag/section facets, author profiles, Connected Reading, unified search (`/search-index.json`), `/rss.xml`, `/llms.txt`, and `/sitemap.xml`.

## Adding an author

1. Add one record to `AUTHORS` in `src/constants/authors.ts`: a slug `id` (for example `jane-doe`), the display `name`, an optional short `bio`, and up to two `links` (`{ label, url }`, http/https only).
2. Use the slug as the `author:` value in essay and Idea-Bit frontmatter.
3. The authors index, author profile pages, bylines, and sitemap update automatically at build time. An unknown slug fails the build.

## CI workflows (detailed)

This repository uses a single combined GitHub Actions workflow:

### Build + Fallow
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
