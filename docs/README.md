# Philosophy Spread Documentation

Use this documentation to publish content, manage Cloudflare resources, and navigate the repository architecture.

## Guides

| Guide | What you can do |
| --- | --- |
| [Publishing Content](./publishing-content.md) | Add a single or batch of Essays, Idea-Bits, Logic Modules, Authors, and optimized cover images. |
| [Cloudflare Operations](./cloudflare-operations.md) | Run `cf` CLI commands, apply D1 migrations, sync content, manage R2 media, and configure rate limiting, circuit breakers, and CI secrets. |
| [Archived Brand Logo](./old-logo/README.md) | Previous logo, favicon, and default OpenGraph assets archived for reference. |
| [Agent Skill: `publish-content`](../.agents/skills/publish-content/SKILL.md) | Workspace skill that guides AI agents through single and batch publishing, R2 image optimization, and local validation. |

## Architecture Overview

Philosophy Spread uses a **hybrid Git/MDX + Cloudflare D1 & R2** architecture:

| Layer | Source of Truth | How it is served |
| --- | --- | --- |
| Articles & Landing Roots (`/`, `/essays/`, `/bits/`, `/authors/`, `/essays/[slug]/`, `/bits/[slug]/`, `/logic-modules/**`) | Git MDX files under `src/content/` | Prerendered static HTML on Cloudflare Workers Assets (**0 Worker invocations, 0 D1 reads**) |
| Deep Archives, Tags, Author Profiles (`/essays/page/2+`, `/essays/tag/**`, `/bits/page/2+`, `/bits/tag/**`, `/authors/[slug]/**`) | Cloudflare D1 (`philosophy-spread-db`) synced from Git | SSR with deploy-versioned 30-day edge caching (`caches.default`) |
| Full-Text Search (`/api/search/`) | Cloudflare D1 SQLite FTS5 (`search_fts`, `prefix='2 3'`) | Rate-limited, 30-day deploy-versioned edge-cached JSON API |
| Editorial & Social Images | Cloudflare R2 (`philosophy-spread-media`) | Optimized AVIF/MozJPEG via `https://media.philosophyspread.live` (`?v=<sha256_8>`, Smart Tiered Cache, 1-year `immutable` edge & browser TTL) |
| Feeds (`/rss.xml`, `/llms.txt`, `/sitemap.xml`) | Git MDX collections | Prerendered static feeds (RSS and `llms.txt` capped at latest 50 items) |

## Repository Map

- `src/content/{essays,bits,logic-modules}/` — Canonical MDX content files.
- `src/constants/authors.ts` — Author registry (`AUTHORS`).
- `src/constants/content-tags.ts` — Approved philosophy tag taxonomy.
- `src/constants/media-manifest.json` — Verified manifest of optimized R2 images.
- `cloudflare.config.ts` — Cloudflare `cf` 1.x Worker config, bindings (`DB`, `MEDIA`, `ASSETS`), and Clerk key selection. **Do not create `wrangler.jsonc` or `wrangler.toml`.**
- `migrations/` — Ordered D1 SQL schema migrations.
- `scripts/compute-content-version.ts` — Deterministic SHA-256 fingerprint shared between build time (`__EXPECTED_CONTENT_VERSION__`) and D1 sync (`site_meta.sync_version`).
- `scripts/sync-media-r2.ts` — Sharp image optimizer and R2 uploader.
- `scripts/sync-content-d1.ts` — Incremental SHA-256 hash-diffed Git-to-D1 sync script.
- `src/utils/d1-content.ts` — Batched D1 queries with local fallback.
- `src/utils/cf-budget.ts` — D1 row-read circuit breaker and search rate limiter.
- `src/utils/edge-cache.ts` — Normalized `caches.default` wrapper.
- `.github/workflows/build-fallow.yml` — Build, typecheck, test, and Fallow dead-code CI.
- `.github/workflows/sync-cloudflare-content.yml` — Automatic D1 migration and sync on push to `master`.
