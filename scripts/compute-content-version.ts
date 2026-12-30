import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const COLLECTIONS = ['essays', 'bits', 'logic-modules'] as const;

/**
 * Computes a deterministic 16-char SHA-256 fingerprint of all canonical Git content
 * (src/content/{essays,bits,logic-modules}/*.mdx + src/constants/authors.ts).
 *
 * Shared between:
 * - astro.config.mjs (baked into the Worker bundle at build time as __EXPECTED_CONTENT_VERSION__)
 * - scripts/sync-content-d1.ts (stored in D1 site_meta.sync_version after sync completes)
 */
export function computeContentVersion(rootDir: string = process.cwd()): string {
  const hash = createHash('sha256');

  const authorsPath = path.resolve(rootDir, 'src/constants/authors.ts');
  hash.update('src/constants/authors.ts\0');
  hash.update(readFileSync(authorsPath));
  hash.update('\0');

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
