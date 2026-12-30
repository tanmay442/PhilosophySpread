import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const COLLECTIONS = ['essays', 'bits', 'logic-modules'] as const;
const TRANSFORM_FILES = [
  'src/constants/authors.ts',
  'src/constants/logic-modules.ts',
  'src/utils/facets.ts',
  'src/utils/reading.ts',
  'scripts/sync-content-d1.ts',
] as const;

/**
 * Computes a deterministic 16-char SHA-256 fingerprint of all canonical Git content
 * and D1-transforming modules.
 *
 * Shared between:
 * - astro.config.mjs (baked into the Worker bundle at build time as __EXPECTED_CONTENT_VERSION__)
 * - scripts/sync-content-d1.ts (stored in D1 site_meta.sync_version after sync completes)
 */
export function computeContentVersion(rootDir: string = process.cwd()): string {
  const hash = createHash('sha256');

  for (const relPath of TRANSFORM_FILES) {
    hash.update(`${relPath}\0`);
    hash.update(readFileSync(path.resolve(rootDir, relPath)));
    hash.update('\0');
  }

  for (const collection of COLLECTIONS) {
    const dir = path.resolve(rootDir, 'src/content', collection);
    const files = readdirSync(dir)
      .filter((file) => file.endsWith('.mdx'))
      .sort();
    for (const file of files) {
      hash.update(`${collection}/${file}\0`);
      hash.update(readFileSync(path.join(dir, file)));
      hash.update('\0');
    }
  }

  return hash.digest('hex').slice(0, 16);
}
