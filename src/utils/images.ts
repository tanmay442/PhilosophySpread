/**
 * R2 CDN Image Resolver (Issue #41 - Phase 2).
 *
 * MANDATORY OPTIMIZATION POLICY:
 * - Never serve unoptimized editorial or social images.
 * - All editorial/social assets MUST be processed through `pnpm sync:media`
 *   (`scripts/sync-media-r2.ts`), which strips EXIF metadata, transcodes editorial
 *   covers to AVIF (<= 1280px, <= 180 KB) and social cards to progressive MozJPEG
 *   (1200x630, <= 120 KB), uploads to R2 (`philosophy-spread-media`), and records
 *   `optimized: true` in `src/constants/media-manifest.json`.
 * - This policy is enforced in CI by `tests/content-integrity.test.ts`.
 */

import mediaManifest from '../constants/media-manifest.json';
import { extractImageStem } from './seo';

interface ResolvedMediaImage {
  src: string;
  width: number;
  height: number;
  format: string;
}

interface ManifestAsset {
  key: string;
  width: number;
  height: number;
  format: string;
  sha256?: string;
  optimized?: boolean;
}

interface ManifestStem {
  editorial?: ManifestAsset;
  social?: ManifestAsset;
}

const SOCIAL_SAFE_FORMATS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const MEDIA_BASE_URL = mediaManifest.mediaBaseUrl.replace(/\/+$/, '');
const MANIFEST_ITEMS: Readonly<Record<string, ManifestStem>> = mediaManifest.items;

const toResolvedImage = (asset: ManifestAsset): ResolvedMediaImage => {
  const versionSuffix = asset.sha256 ? `?v=${asset.sha256.slice(0, 8)}` : '';
  return {
    src: `${MEDIA_BASE_URL}/${asset.key.replace(/^\/+/, '')}${versionSuffix}`,
    width: asset.width,
    height: asset.height,
    format: asset.format,
  };
};

export function resolveEditorialImage(src: string): ResolvedMediaImage | undefined {
  if (/^https?:\/\//i.test(src)) {
    return undefined;
  }
  const stem = extractImageStem(src);
  const entry = stem ? MANIFEST_ITEMS[stem]?.editorial : undefined;
  return entry && entry.optimized === true ? toResolvedImage(entry) : undefined;
}

export function resolveSocialImage(src: string): ResolvedMediaImage | undefined {
  if (/^https?:\/\//i.test(src)) {
    return undefined;
  }
  const stem = extractImageStem(src);
  if (!stem) return undefined;
  const item = MANIFEST_ITEMS[stem];
  if (!item) return undefined;
  if (item.social && item.social.optimized === true && SOCIAL_SAFE_FORMATS.has(item.social.format)) {
    return toResolvedImage(item.social);
  }
  if (
    item.editorial &&
    item.editorial.optimized === true &&
    SOCIAL_SAFE_FORMATS.has(item.editorial.format)
  ) {
    return toResolvedImage(item.editorial);
  }
  return undefined;
}
