# Publishing Content

Follow these steps to publish an Essay, Idea-Bit, Logic Module, or Author. Every published entry is validated by `src/content.config.ts` and `tests/content-integrity.test.ts`.

## Before You Start

- Use an existing author `id` from `src/constants/authors.ts` (or add a new author first).
- Choose **1 to 3 tags** from `src/constants/content-tags.ts` (2 is recommended). Unlisted or duplicate tags fail CI.
- Optional frontmatter fields supported across all collections:
  - `updatedDate`: Revision date (`YYYY-MM-DD`). Updates JSON-LD `dateModified` and sitemap `<lastmod>`.
  - `draft`: Set to `true` to hide an entry from archives, search, feeds, and sitemap.

---

## 1. Upload Optimized Images (Essays Only)

Never commit raw images under `src/assets/editorial/` or `src/assets/social/`. CI blocks any unoptimized or external image URL.

1. Place your source images in a local folder outside Git (for example `./media/`):
   - Editorial cover: `./media/editorial/<slug>.png` (or `.jpg`, `.webp`, `.avif`)
   - Social card (required by CI before merging): `./media/social/<slug>.png`
   - Use lowercase letters, numbers, and hyphens only for `<slug>` (`/^[a-z0-9-]+$/`).
2. Optimize and upload to Cloudflare R2:
   ```bash
   pnpm sync:media -- --dir ./media
   ```
   The script strips EXIF metadata, transcodes editorial images to AVIF (`<= 1280px`, `<= 180 KB`) and social images to progressive MozJPEG (`1200x630`, `<= 120 KB`), uploads changed hashes to R2, and updates `src/constants/media-manifest.json`.
3. Preview without uploading by adding `--dry-run`:
   ```bash
   pnpm sync:media -- --dir ./media --dry-run
   ```
4. Commit the updated `src/constants/media-manifest.json` alongside your essay.

---

## 2. Add an Essay

1. Create `src/content/essays/<slug>.mdx`.
2. Add frontmatter matching the schema:
   ```yaml
   ---
   title: "Your Essay Title"
   description: "A concise one-sentence summary."
   pubDate: 2026-07-01
   category: "Ethics"
   tags:
     - "Ethics"
     - "Virtue Ethics"
   author: "tanmay-goel"
   imageSrc: "/<slug>.avif"
   imageAlt: "Descriptive alt text for the cover image."
   ---
   ```
3. Write the essay body below the frontmatter.

---

## 3. Add an Idea-Bit

1. Check the highest `bitNumber` in `src/content/bits/` and increment it by 1.
2. Create `src/content/bits/<slug>.mdx`:
   ```yaml
   ---
   title: "Your Idea-Bit Title"
   description: "A concise summary of the fragment or paradox."
   pubDate: 2026-07-01
   bitNumber: "09"
   category: "Epistemology"
   tags:
     - "Epistemology"
     - "Skepticism"
   author: "tanmay-goel"
   ---
   ```

---

## 4. Add a Logic Module

1. Create `src/content/logic-modules/<slug>.mdx`.
2. Assign a unique `moduleNumber`, a valid `section` from `src/constants/logic-modules.ts`, a `difficulty`, and any existing `prerequisites` (by `moduleNumber`).

---

## 5. Add an Author

1. Open `src/constants/authors.ts`.
2. Add an object to `AUTHORS` with a unique kebab-case `id`, `name`, optional short `bio` (max 300 chars), and up to 2 `http`/`https` `links`.
3. Reference the `id` in essay and Idea-Bit `author:` frontmatter.

---

## 6. Adding Multiple Items at Once (Batch Publishing)

You can publish multiple Essays, Idea-Bits, Logic Modules, and Authors in a single commit or pull request:

1. **Add new authors first** in `src/constants/authors.ts` (if any new writers are included in the batch).
2. **Optimize and upload all essay images in one command:** Put every new essay's cover and social image into one local folder (`~/media/editorial/<slug>.*` and `~/media/social/<slug>.*`) and run:
   ```bash
   pnpm sync:media -- --dir ~/media
   ```
   The script validates every image before uploading anything, skips unchanged hashes, and updates `src/constants/media-manifest.json` once for the entire batch.
3. **Create all `.mdx` files** in `src/content/{essays,bits,logic-modules}/`:
   - Assign unique, sequential `bitNumber` values across all new Idea-Bits (for example `"09"`, `"10"`, `"11"`).
   - Assign unique `moduleNumber` values across all new Logic Modules (for example `"L-11"`, `"L-12"`).
   - Internal links and `prerequisites` can reference either existing published entries or other published entries in the same batch.
4. **Keep everything in one commit or PR** (all new `.mdx` files + updated `src/constants/media-manifest.json` + any `src/constants/authors.ts` edits), then run the verification checks once below.

> **Large bulk imports:** Incremental D1 sync caps each run at `10,000` writes (~5–8 writes per entry). Batches of hundreds of entries run in a single sync; split imports above ~1,000 entries across multiple commits.

---

## 7. Verify and Sync

Run the local validation checks once for your single entry or full batch before opening a pull request:

```bash
pnpm db:migrate:local && pnpm sync:d1:local
pnpm generate-types && pnpm lint && pnpm check && pnpm test && pnpm build
```

When your pull request merges to `master`:
- Cloudflare Workers Builds deploys the updated static pages and Worker.
- `.github/workflows/sync-cloudflare-content.yml` runs `pnpm db:migrate:remote` and `pnpm sync:d1:remote` to update D1 archives and FTS5 search automatically (writing only changed entries).
