# Contributing to Philosophy Spread

Thanks for your interest in contributing to Philosophy Spread.

## Ways to Contribute

1. **Content** (Essays, Idea-Bits, Logic Modules) — See [docs/publishing-content.md](./docs/publishing-content.md) and https://philosophyspread.live/contribute
2. **Code** — Branch off `master`, make focused commits, run local checks, and open a pull request.
3. **Issues** — Open a clear issue with reproduction steps and expected behavior.

## Documentation

All publishing, architecture, and Cloudflare operations guides live in **[docs/README.md](./docs/README.md)**:

- [Publishing Content](./docs/publishing-content.md) — Add essays, Idea-Bits, logic modules, authors, and optimized R2 images.
- [Cloudflare Operations](./docs/cloudflare-operations.md) — Manage D1 migrations/sync, R2 media, edge caching, free-tier guardrails, and GitHub secrets.

## Local Validation Before Opening a PR

```bash
pnpm lint && pnpm check && pnpm test && pnpm build
```

## CI Workflows

1. **Build + Fallow** (`.github/workflows/build-fallow.yml`) — Runs lint, Astro check, unit tests, production build, Clerk live-key assertion, and Fallow dead-code checks on every PR and push to `master`. Blocking Fallow findings fail the run; duplicate clones and maintainability findings are reported as warnings.
2. **Sync Content to Cloudflare D1** (`.github/workflows/sync-cloudflare-content.yml`) — Runs `pnpm db:migrate:remote` and `pnpm sync:d1:remote` on pushes to `master` when content, authors, migrations, or sync code change.

### Maintainer Emergency Bypass

- **Flag:** `[skip-tanmay-gates]`
- **Allowed actor:** `tanmay442` on direct pushes to `master` only (skips Build + Fallow).

## Known Architectural Notes

- Astro sessions are disabled (`session: false` in `astro.config.mjs`) so the Cloudflare adapter does not provision an unused `SESSION` KV binding.
- `patches/astro@7.5.1.patch` backports an upstream image-service entry guard (`withastro/astro#18857`). Remove it when upgrading past Astro 7.5.1.
- Require `Build + Fallow / build-fallow` in `master` branch protection rules.
