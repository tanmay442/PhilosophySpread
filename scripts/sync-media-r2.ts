/**
 * Optimized Media -> Cloudflare R2 Sync Script (Issue #41 - Phase 2)
 *
 * MANDATORY IMAGE OPTIMIZATION RULES (enforced here AND verified by tests/content-integrity.test.ts):
 * 1. No unoptimized image may ever be uploaded to R2 or listed in src/constants/media-manifest.json.
 * 2. Editorial cover images (`editorial/*`):
 *    - Always transcoded via Sharp to AVIF (`quality: 68, effort: 6`), resized to max width 1280px
 *      without upscaling, with all EXIF/ICC metadata stripped.
 *    - Hard size ceiling: <= 180 KB after optimization (upload rejected if exceeded).
 * 3. Social OG / Twitter images (`social/*`):
 *    - Always transcoded via Sharp to progressive MozJPEG (`1200x630`, `quality: 80, mozjpeg: true`),
 *      with all EXIF/ICC metadata stripped.
 *    - Hard size ceiling: <= 120 KB after optimization (upload rejected if exceeded).
 * 4. Free-tier bucket guardrails:
 *    - Cumulative manifest size strictly capped at 8 GB (80% of R2's 10 GB free storage limit).
 *    - Content-hashed (SHA-256) idempotent diffing skips unchanged files (0 wasted Class A ops).
 *    - Delivered through media.philosophyspread.live with Cloudflare Cache Rules (30d edge / 1y browser TTL).
 *
 * Usage:
 *   pnpm sync:media -- --dir <local-media-folder> [--local] [--dry-run] [--force]
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

interface MediaAssetEntry {
  key: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
  sha256: string;
  optimized: true;
}

interface MediaManifestStem {
  editorial?: MediaAssetEntry;
  social?: MediaAssetEntry;
}

interface MediaManifest {
  bucket: string;
  mediaBaseUrl: string;
  optimizationPolicy: {
    editorialMaxWidth: number;
    editorialMaxBytes: number;
    editorialFormat: 'avif';
    socialWidth: number;
    socialHeight: number;
    socialMaxBytes: number;
    socialFormat: 'jpeg';
  };
  items: Record<string, MediaManifestStem>;
}

const BUCKET_NAME = 'philosophy-spread-media';
const DEFAULT_MEDIA_BASE_URL = 'https://media.philosophyspread.live';
const MANIFEST_PATH = path.resolve(process.cwd(), 'src/constants/media-manifest.json');

// Optimization & Free-Tier Hard Ceilings
const EDITORIAL_MAX_WIDTH = 1280;
const EDITORIAL_MAX_BYTES = 180 * 1024;
const SOCIAL_WIDTH = 1200;
const SOCIAL_HEIGHT = 630;
const SOCIAL_MAX_BYTES = 120 * 1024;
const MAX_TOTAL_BUCKET_BYTES = 8 * 1024 * 1024 * 1024;

const ALLOWED_INPUT_EXTS = new Set(['.avif', '.webp', '.png', '.jpg', '.jpeg']);

const DEFAULT_POLICY: MediaManifest['optimizationPolicy'] = {
  editorialMaxWidth: EDITORIAL_MAX_WIDTH,
  editorialMaxBytes: EDITORIAL_MAX_BYTES,
  editorialFormat: 'avif',
  socialWidth: SOCIAL_WIDTH,
  socialHeight: SOCIAL_HEIGHT,
  socialMaxBytes: SOCIAL_MAX_BYTES,
  socialFormat: 'jpeg',
};

function loadExistingManifest(): MediaManifest {
  if (existsSync(MANIFEST_PATH)) {
    const raw = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8')) as Partial<MediaManifest>;
    return {
      bucket: raw.bucket ?? BUCKET_NAME,
      mediaBaseUrl: raw.mediaBaseUrl ?? DEFAULT_MEDIA_BASE_URL,
      optimizationPolicy: DEFAULT_POLICY,
      items: raw.items ?? {},
    };
  }
  return {
    bucket: BUCKET_NAME,
    mediaBaseUrl: DEFAULT_MEDIA_BASE_URL,
    optimizationPolicy: DEFAULT_POLICY,
    items: {},
  };
}

function parseCliArgs(argv: string[]): {
  sourceDir: string;
  local: boolean;
  dryRun: boolean;
  force: boolean;
} {
  let sourceDir = path.resolve(process.cwd(), 'media');
  let local = false;
  let dryRun = false;
  let force = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dir' && argv[i + 1]) {
      sourceDir = path.resolve(process.cwd(), argv[++i]);
    } else if (arg === '--local') {
      local = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--force') {
      force = true;
    }
  }
  return { sourceDir, local, dryRun, force };
}

async function optimizeImage(
  inputPath: string,
  kind: 'editorial' | 'social',
): Promise<{
  buffer: Buffer;
  width: number;
  height: number;
  format: 'avif' | 'jpeg';
  mime: string;
  ext: string;
}> {
  if (kind === 'editorial') {
    const base = sharp(inputPath).rotate().resize({
      width: EDITORIAL_MAX_WIDTH,
      withoutEnlargement: true,
    });
    for (const quality of [68, 58, 48]) {
      const { data, info } = await base
        .clone()
        .avif({ quality, effort: 6 })
        .toBuffer({ resolveWithObject: true });
      if (data.length <= EDITORIAL_MAX_BYTES || quality === 48) {
        if (data.length > EDITORIAL_MAX_BYTES) {
          throw new Error(
            `Optimization rule violation: editorial "${inputPath}" is still ${data.length} B (> ${EDITORIAL_MAX_BYTES} B cap). Resize or simplify source image before uploading.`,
          );
        }
        return {
          buffer: data,
          width: info.width,
          height: info.height,
          format: 'avif',
          mime: 'image/avif',
          ext: '.avif',
        };
      }
    }
  }

  const base = sharp(inputPath).rotate().resize({
    width: SOCIAL_WIDTH,
    height: SOCIAL_HEIGHT,
    fit: 'cover',
    position: 'centre',
  });
  for (const quality of [80, 72, 64]) {
    const { data, info } = await base
      .clone()
      .jpeg({ quality, mozjpeg: true, progressive: true })
      .toBuffer({ resolveWithObject: true });
    if (data.length <= SOCIAL_MAX_BYTES || quality === 64) {
      if (data.length > SOCIAL_MAX_BYTES) {
        throw new Error(
          `Optimization rule violation: social "${inputPath}" is still ${data.length} B (> ${SOCIAL_MAX_BYTES} B cap).`,
        );
      }
      return {
        buffer: data,
        width: info.width,
        height: info.height,
        format: 'jpeg',
        mime: 'image/jpeg',
        ext: '.jpg',
      };
    }
  }

  throw new Error(`Unexpected optimization failure for "${inputPath}".`);
}

function uploadObject(key: string, filePath: string, mime: string, local: boolean): void {
  const args = [
    'cf',
    'r2',
    'objects',
    'put',
    key,
    '--bucket-name',
    BUCKET_NAME,
    '--file',
    filePath,
    '--content-type',
    mime,
  ];
  if (local) args.push('--local');
  execFileSync('npx', args, { stdio: 'inherit' });
}

interface PendingUpload {
  kind: 'editorial' | 'social';
  stem: string;
  key: string;
  mime: string;
  ext: string;
  width: number;
  height: number;
  origBytes: number;
  optimizedBytes: number;
  outFile: string;
}

const VALID_STEM_RE = /^[a-z0-9-]+$/;

async function main(): Promise<void> {
  const { sourceDir, local, dryRun, force } = parseCliArgs(process.argv.slice(2));
  const manifest = loadExistingManifest();
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'ps-r2-opt-'));

  let skipped = 0;
  const pendingUploads: PendingUpload[] = [];

  try {
    // Pass 1: Optimize and validate ALL files (stem format, per-file size caps, and 8 GB total ceiling)
    // before uploading anything to R2 so failures never leave partial/orphaned objects.
    for (const kind of ['editorial', 'social'] as const) {
      const kindDir = path.join(sourceDir, kind);
      if (!existsSync(kindDir)) continue;

      for (const file of readdirSync(kindDir).sort()) {
        const origExt = path.extname(file);
        const rawExt = origExt.toLowerCase();
        if (!ALLOWED_INPUT_EXTS.has(rawExt)) continue;

        const stem = path.basename(file, origExt).trim().toLowerCase();
        if (!VALID_STEM_RE.test(stem)) {
          throw new Error(
            `Invalid media filename "${file}": stem "${stem}" must match /^[a-z0-9-]+$/.`,
          );
        }

        const fullPath = path.join(kindDir, file);
        const origBytes = readFileSync(fullPath).length;
        const optimized = await optimizeImage(fullPath, kind);
        const sha256 = createHash('sha256').update(optimized.buffer).digest('hex');
        const key = `${kind}/${stem}${optimized.ext}`;

        const existing = manifest.items[stem]?.[kind];
        if (
          !local &&
          !force &&
          existing &&
          existing.optimized &&
          existing.key === key &&
          existing.sha256 === sha256
        ) {
          skipped++;
          continue;
        }

        manifest.items[stem] = {
          ...manifest.items[stem],
          [kind]: {
            key,
            width: optimized.width,
            height: optimized.height,
            format: optimized.format,
            bytes: optimized.buffer.length,
            sha256,
            optimized: true,
          },
        };

        const outFile = path.join(tempDir, `${kind}-${stem}${optimized.ext}`);
        if (!dryRun) {
          writeFileSync(outFile, optimized.buffer);
        }
        pendingUploads.push({
          kind,
          stem,
          key,
          mime: optimized.mime,
          ext: optimized.ext,
          width: optimized.width,
          height: optimized.height,
          origBytes,
          optimizedBytes: optimized.buffer.length,
          outFile,
        });
      }
    }

    const totalBytes = Object.values(manifest.items).reduce(
      (sum, entry) => sum + (entry.editorial?.bytes ?? 0) + (entry.social?.bytes ?? 0),
      0,
    );
    if (totalBytes > MAX_TOTAL_BUCKET_BYTES) {
      throw new Error(
        `Free-tier guard: total R2 manifest size (${totalBytes} bytes) exceeds 8 GB safety cap.`,
      );
    }

    // Pass 2: Upload validated & optimized assets to R2.
    for (const item of pendingUploads) {
      const savingsPct =
        item.origBytes > 0 ? Math.round((1 - item.optimizedBytes / item.origBytes) * 100) : 0;
      if (dryRun) {
        console.log(
          `[dry-run] Would upload optimized ${item.key} (${item.width}x${item.height}, ${item.origBytes} B -> ${item.optimizedBytes} B, ${savingsPct}% saved)`,
        );
      } else {
        console.log(
          `Uploading optimized ${item.key} (${item.width}x${item.height}, ${item.origBytes} B -> ${item.optimizedBytes} B, ${savingsPct}% saved)...`,
        );
        uploadObject(item.key, item.outFile, item.mime, local);
      }
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  const sortedItems: Record<string, MediaManifestStem> = {};
  for (const stem of Object.keys(manifest.items).sort()) {
    sortedItems[stem] = manifest.items[stem];
  }
  manifest.items = sortedItems;

  // Never overwrite the production manifest from a --local upload run.
  if (!dryRun && !local) {
    writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
  }

  const totalBytes = Object.values(manifest.items).reduce(
    (sum, entry) => sum + (entry.editorial?.bytes ?? 0) + (entry.social?.bytes ?? 0),
    0,
  );
  console.log(
    `R2 optimized media sync complete: ${pendingUploads.length} uploaded, ${skipped} unchanged, ${Object.keys(manifest.items).length} stems (${(totalBytes / 1024).toFixed(1)} KB total).`,
  );
}

await main();
