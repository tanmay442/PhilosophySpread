import type { ImageMetadata } from 'astro';
import { extractImageStem } from './seo';

const editorialModules = import.meta.glob<{ default: ImageMetadata }>(
  '../assets/editorial/*.{avif,webp,png,jpg,jpeg}',
  { eager: true },
);

const socialModules = import.meta.glob<{ default: ImageMetadata }>(
  '../assets/social/*.{jpg,jpeg,png,webp}',
  { eager: true },
);

const indexByStem = (
  modules: Record<string, { default: ImageMetadata }>,
): ReadonlyMap<string, ImageMetadata> => {
  const byStem = new Map<string, ImageMetadata>();
  for (const [filePath, mod] of Object.entries(modules)) {
    const stem = extractImageStem(filePath);
    if (stem && !byStem.has(stem)) {
      byStem.set(stem, mod.default);
    }
  }
  return byStem;
};

const EDITORIAL_BY_STEM = indexByStem(editorialModules);
const SOCIAL_BY_STEM = indexByStem(socialModules);

export function resolveEditorialImage(src: string): ImageMetadata | undefined {
  const stem = extractImageStem(src);
  return stem ? EDITORIAL_BY_STEM.get(stem) : undefined;
}

const SOCIAL_SAFE_FORMATS = new Set(['jpg', 'jpeg', 'png', 'webp']);

export function resolveSocialImage(src: string): ImageMetadata | undefined {
  const stem = extractImageStem(src);
  if (!stem) return undefined;
  const dedicated = SOCIAL_BY_STEM.get(stem);
  if (dedicated) return dedicated;
  const editorial = EDITORIAL_BY_STEM.get(stem);
  return editorial && SOCIAL_SAFE_FORMATS.has(editorial.format) ? editorial : undefined;
}
