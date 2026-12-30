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
   - Social card (optional; if omitted, provide one before merging — CI requires both): `./media/social/<slug>.png`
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
     - "Moral Philosophy"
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

## 6. Verify and Sync

Run the local validation checks before opening a pull request:

```bash
pnpm sync:d1:local
pnpm lint && pnpm check && pnpm test && pnpm build
```

When your pull request merges to `master`:
- Cloudflare Workers Builds deploys the updated static pages and Worker.
- `.github/workflows/sync-cloudflare-content.yml` runs `pnpm db:migrate:remote` and `pnpm sync:d1:remote` to update D1 archives and FTS5 search automatically.
