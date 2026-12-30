import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCacheControlHeader, buildNormalizedCacheUrl } from '../src/utils/edge-cache.ts';

test('buildNormalizedCacheUrl strips tracking params, sorts allowed params, and normalizes q', () => {
  const raw = new URL(
    'https://philosophyspread.live/api/search/?utm_source=twitter&type=essay&q=  Logical   Fallacies &fbclid=abc&unused=1',
  );
  const normalized = buildNormalizedCacheUrl(raw, ['q', 'type', 'limit']);
  assert.equal(
    normalized,
    'https://philosophyspread.live/api/search/?q=logical+fallacies&type=essay',
  );
});

test('buildNormalizedCacheUrl strips all query params when varyQueryParams is empty', () => {
  const raw = new URL('https://philosophyspread.live/essays/?utm_medium=social&foo=bar');
  assert.equal(buildNormalizedCacheUrl(raw), 'https://philosophyspread.live/essays/');
});

test('buildCacheControlHeader formats public edge caching directives', () => {
  const header = buildCacheControlHeader({
    maxAge: 300,
    sMaxAge: 3600,
    staleWhileRevalidate: 86400,
  });
  assert.equal(header, 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
});
