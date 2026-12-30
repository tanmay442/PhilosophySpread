# Cloudflare Operations

Use this guide to manage Cloudflare D1, R2, caching, free-tier guardrails, and deployments.

> **CLI Rule:** This repository uses the Cloudflare **`cf` 1.x CLI** and `cloudflare.config.ts`. Do not add `wrangler.jsonc` or `wrangler.toml`.

## Provisioned Resources

| Resource | Name / Value | Notes |
| --- | --- | --- |
| Worker | `philosophy-spread` | Deployed via Cloudflare Workers Builds (`npx cf deploy --prebuilt`) |
| D1 Database | `philosophy-spread-db` (`9d7f65b3-d1bf-495c-893f-120545f5da60`) | Bound as `DB` in `cloudflare.config.ts` |
| R2 Bucket | `philosophy-spread-media` | Bound as `MEDIA`; public reads served via custom domain |
| Media Custom Domain | `https://media.philosophyspread.live` | Backed by Smart Tiered Cache + 1-year Cache Rule + `immutable` Response Header Transform Rule |

## Common Commands

| Task | Command |
| --- | --- |
| Apply D1 migrations locally | `pnpm db:migrate:local` |
| Apply D1 migrations to production | `pnpm db:migrate:remote` |
| Sync Git MDX + authors to local D1 | `pnpm sync:d1:local` |
| Sync Git MDX + authors to production D1 | `pnpm sync:d1:remote` |
| Dry-run D1 sync | `pnpm sync:d1:local -- --dry-run` |
| Optimize and upload images to R2 | `pnpm sync:media -- --dir <folder>` |
| Regenerate Cloudflare Worker binding types | `pnpm generate-types` |

## How D1 Sync Works

`scripts/sync-content-d1.ts` hashes each author and MDX entry with SHA-256 and diffs against `content_hash` stored in D1:

- Unchanged entries perform **0 writes**.
- Each entry's `entries`, `entry_tags`, and `search_fts` updates run together as one indivisible unit inside UTF-8 byte-budgeted chunks.
- When any entry changes, sync refreshes precomputed summary tables (`site_stats`, `tag_counts`, denormalized `authors` stats) and writes `site_meta.sync_version` to match the deterministic build hash (`__EXPECTED_CONTENT_VERSION__`).
- Sync aborts automatically if estimated writes exceed `10,000` (10% of D1's 100k/day free write ceiling).

## Caching Strategy

1. **Prerendered Static Assets (`/`, `/essays/`, `/bits/`, `/authors/`, all articles, feeds):** Served directly from Cloudflare Workers Static Assets with **0 Worker invocations** and **0 D1 reads**.
2. **R2 Media (`media.philosophyspread.live`):** Served with content-hashed `?v=<sha256_8>` URLs, Cloudflare **Smart Tiered Cache** (enabled on zone), a **1-year** edge/browser Cache Rule, and a Response Header Transform Rule setting `Cache-Control: public, max-age=31536000, immutable` (**0 Worker invocations**, near-zero R2 Class B reads).
3. **Deploy-Versioned SSR & Search Edge Cache (`/essays/page/2+`, `/essays/tag/**`, `/bits/page/2+`, `/bits/tag/**`, `/authors/[slug]/**`, `/api/search/`):**
   - Each Worker isolate checks `site_meta.sync_version` once on cold start (1 row read). Once it matches `__EXPECTED_CONTENT_VERSION__`, the isolate locks for its lifetime (0 further checks), caches `site_stats` + `tag_counts` in memory indefinitely (<10 KB), and stores responses in `caches.default` under `__v=<hash>` for **30 days** (`2592000s`).
   - During the brief deploy window before GitHub Actions finishes D1 sync, the isolate temporarily uses a 30-second TTL so stale rows are never frozen.
   - Browser `Cache-Control` uses `public, max-age=300, stale-while-revalidate=3600, stale-if-error=86400` on HTML (`max-age=120` on `/api/search/`).
4. **Zero Server-Side Auth Overhead:** Clerk is used exclusively client-side (`<Show isStatic={true}>` + modal `<SignInButton>`) for mailing-list signup; server-side `clerkMiddleware()` is intentionally omitted across all routes.
5. **Zero-D1-Read Bot & 404 Protection:** Unknown tags (`CONTENT_TAGS`), unknown authors (`AUTHORS_BY_ID`), `<2`-character search queries, and out-of-bounds page numbers are rejected before touching D1. `src/pages/404.astro` returns HTTP `404` with `Cache-Control: no-store`.

## Free-Tier Guardrails & Emergency Shutoff

Runtime guardrails live in `src/utils/cf-budget.ts` and are configured in `cloudflare.config.ts`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `FREE_TIER_GUARD_ENABLED` | `"true"` | Enables rate limiter and D1 circuit breaker |
| `D1_ISOLATE_ROW_READ_CAP` | `"250000"` | Daily per-isolate D1 row-read cap; trips to `503 Retry-After` |
| `SEARCH_RATE_LIMIT_PER_MIN` | `"30"` | Per-IP `/api/search/` requests/minute; trips to `429 Retry-After` |
| `FREE_TIER_GUARD_SHUTOFF` | unset | Set to `"true"` in Cloudflare Worker env vars to pause all D1 routes immediately while static articles and R2 media keep serving |

Additional automatic protections:
- Any Cloudflare quota or overload error automatically trips a **15-minute cooldown** (`503`).
- `scripts/sync-media-r2.ts` and `tests/content-integrity.test.ts` enforce an **8 GB** total R2 cap (80% of R2's 10 GB free ceiling).
- Worker observability is sampled (`10%` logs, `5%` traces).
- **Dashboard safeguard:** Keep the account on the Workers Free plan (hard-capped) and enable Usage/Billing Notifications in the Cloudflare dashboard.

## GitHub Actions Secrets (Required for Automatic D1 Sync)

`.github/workflows/sync-cloudflare-content.yml` runs on pushes to `master` when content, authors, migrations, or sync scripts change. Configure these repository secrets under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` — Scoped API token with **Account → D1:Edit** permission.
- `CLOUDFLARE_ACCOUNT_ID` — Your Cloudflare Account ID from the Cloudflare dashboard.

If these secrets are not yet set, the workflow emits a warning and skips cleanly without failing merges.

## Deployment (Cloudflare Workers Builds)

- **Production (`master`):** Build `pnpm run build`, deploy `npx cf deploy --prebuilt`.
- **Non-production branches:** Build `pnpm run build`, deploy `npx cf workers versions create --prebuilt`. Set `PREVIEW_CLERK_PUBLISHABLE_KEY` to a Clerk test key (`pk_test_...`).
- CI asserts that production builds contain `pk_live_` and never `pk_test_`.
