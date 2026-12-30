---
name: publish-content
description: >-
  Publishes single or multiple Essays, Idea-Bits, Logic Modules, Authors, and optimized
  Cloudflare R2 editorial/social images in Philosophy Spread. Use whenever the user asks
  to add, publish, batch-upload, or update content entries, authors, or cover/social images
  in this repository.
---

# Philosophy Spread Content Publishing Runbook

Follow this exact procedure whenever adding one or multiple Essays, Idea-Bits, Logic Modules, Authors, or cover/social images.

## Hard Guardrails (Never Violate)

- **Zero raw article images in Git:** Never commit images under `src/assets/editorial/` or `src/assets/social/`. Always optimize and upload via `pnpm sync:media -- --dir <local-folder>` so `src/constants/media-manifest.json` records `optimized: true`.
- **No external image URLs:** Essay `imageSrc` must never start with `http://` or `https://`; always use `"/<slug>.avif"` matching a stem in `src/constants/media-manifest.json` (which must contain **both** `editorial` and `social` optimized entries).
- **Approved tags only:** Every Essay and Idea-Bit must have **1 to 3 unique tags** (2 is the sweet spot) strictly from `src/constants/content-tags.ts`. Never invent tags.
- **Unique sequential IDs:** Every Idea-Bit `bitNumber` (digits, e.g. `"09"`) and Logic Module `moduleNumber` (e.g. `"L-11"`) must be globally unique across existing and newly added files.
- **Valid references:** Every `author` must exist in `src/constants/authors.ts`; every Logic Module `section` must exist in `src/constants/logic-modules.ts`; every Logic Module `prerequisites` entry must match an existing/same-batch `moduleNumber`; every internal link (`/essays/.../`, `/bits/.../`, `/logic-modules/.../`) in published MDX must resolve to a published entry.
- **No Wrangler configs:** This repo uses `cf` 1.x + `cloudflare.config.ts`. Never create `wrangler.jsonc` or `wrangler.toml`.
- **Do not touch existing prose or theme:** When adding new content, never modify unrelated existing essays, Idea-Bits, global CSS, colors, fonts, or `0px` corners.

---

## Step 1: Inspect Current Registry State

Before creating files (especially for a batch), read:
1. `src/constants/authors.ts` — verify existing author `id`s (add new authors first if needed).
2. `src/constants/content-tags.ts` — select 1–3 exact tag strings per Essay / Idea-Bit.
3. `src/constants/logic-modules.ts` — verify valid `section` IDs if adding Logic Modules.
4. Existing `bitNumber` values in `src/content/bits/*.mdx` and `moduleNumber` values in `src/content/logic-modules/*.mdx` to assign unique sequential numbers across the whole batch.

---

## Step 2: Add New Authors (If Any)

Edit `src/constants/authors.ts` and append each new author to `AUTHORS`:
- `id`: unique kebab-case slug (`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`)
- `name`: display name
- `bio` *(optional)*: max 300 chars
- `links` *(optional, max 2)*: `{ label: string, url: string }` (`http://` or `https://` only)

---

## Step 3: Optimize & Upload Images to R2 (Essays Only — Single or Batch)

For one or many essays, place **all** source images in a single local directory **outside Git** (for example `/tmp/ps-media/` or `~/media/`):

```text
<local-media-dir>/
├── editorial/
│   ├── <slug-1>.png   # .png, .jpg, .jpeg, .webp, or .avif
│   └── <slug-2>.jpg
└── social/
    ├── <slug-1>.png   # required for every essay before merge
    └── <slug-2>.jpg
```

- Every `<slug>` must match `/^[a-z0-9-]+$/`.
- Dry-run first to verify dimensions and byte ceilings (editorial AVIF `<= 1280px` & `<= 180 KB`; social MozJPEG `1200x630` & `<= 120 KB`; bucket total `<= 8 GB`):
  ```bash
  pnpm sync:media -- --dir <local-media-dir> --dry-run
  ```
- Upload all changed images in one pass and update `src/constants/media-manifest.json`:
  ```bash
  pnpm sync:media -- --dir <local-media-dir>
  ```
  *(Unchanged hashes are skipped automatically; if any file violates size/format rules, Pass 1 aborts before uploading anything to R2.)*

---

## Step 4: Create the MDX Content Files

Write each entry using the exact schema enforced by `src/content.config.ts`:

### Essay (`src/content/essays/<slug>.mdx`)
```yaml
---
title: "Essay Title"
description: "Concise one-sentence summary."
pubDate: 2026-07-01
category: "Ethics"
tags:
  - "Ethics"
  - "Virtue Ethics"
author: "tanmay-goel"
imageSrc: "/<slug>.avif"
imageAlt: "Descriptive alt text."
# Optional:
# featured: false
# updatedDate: 2026-07-15
# draft: false
---
```

### Idea-Bit (`src/content/bits/<slug>.mdx`)
```yaml
---
title: "Idea-Bit Title"
description: "Concise summary of the fragment or paradox."
pubDate: 2026-07-01
bitNumber: "09"
category: "Epistemology"
tags:
  - "Epistemology"
  - "Skepticism"
author: "tanmay-goel"
# Optional: updatedDate, draft
---
```

### Logic Module (`src/content/logic-modules/<slug>.mdx`)
```yaml
---
moduleNumber: "L-11"
title: "Module Title"
description: "Concise summary of what the module covers."
section: "formal-logic"
difficulty: "Intermediate" # Beginner | Intermediate | Advanced
prerequisites:
  - "L-10"
# Optional: updatedDate, draft
---
```

**Batch tip:** When adding multiple essays, Idea-Bits, and logic modules at once:
- Assign sequential `bitNumber`s (`"09"`, `"10"`, `"11"`) and `moduleNumber`s (`"L-11"`, `"L-12"`) up front so no two files collide.
- Keep `src/constants/media-manifest.json`, `src/constants/authors.ts`, and all `.mdx` files together in one commit/PR so CI validates all cross-references atomically.
- Check D1 sync write budget: `scripts/sync-content-d1.ts` caps runs at `10,000` writes (~5–8 writes per entry, so batches up to ~1,000 entries fit comfortably in a single sync; split larger bulk imports across commits).

---

## Step 5: Validate Locally Before Committing

Run the full validation gate once for the entire batch:

```bash
pnpm db:migrate:local && pnpm sync:d1:local
pnpm generate-types && pnpm lint && pnpm check && pnpm test && pnpm build
```

Verify:
- `tests/content-integrity.test.ts` passes (checks authors, tags, unique numbers, prerequisites, internal links, R2 manifest optimization rules, and absence of raw images in Git).
- `pnpm build` succeeds with 0 errors.

After pushing / merging to `master`, Cloudflare Workers Builds deploys the site and `.github/workflows/sync-cloudflare-content.yml` incrementally syncs only the changed entries to production D1 automatically.

## Reference Docs

- [docs/publishing-content.md](../../../docs/publishing-content.md)
- [docs/cloudflare-operations.md](../../../docs/cloudflare-operations.md)
