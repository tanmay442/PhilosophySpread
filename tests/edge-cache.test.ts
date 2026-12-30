import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCacheControlHeader,
  buildNormalizedCacheUrl,
  isResponseCacheable,
} from '../src/utils/edge-cache.ts';

test('buildNormalizedCacheUrl strips tracking params, deduplicates keys, sorts allowed params, and normalizes q', () => {
  const raw = new URL(
    'https://philosophyspread.live/api/search/?utm_source=twitter&type=essay&q=  Logical   Fallacies &q=ignored&fbclid=abc&unused=1',
  );
  const normalized = buildNormalizedCacheUrl(raw, ['q', 'type', 'limit']);
  assert.equal(
    normalized,
    'https://philosophyspread.live/api/search/?q=logical+fallacies&type=essay',
  );
});

test('buildNormalizedCacheUrl supports normalizeParam whitelist to prevent cache busting', () => {
  const whitelistTab = (_key: string, value: string) =>
    value === 'essays' || value === 'bits' ? value : null;

  assert.equal(
    buildNormalizedCacheUrl(
      new URL('https://philosophyspread.live/authors/tanmay-goel/?tab=random-bust'),
      ['tab'],
      whitelistTab,
    ),
    'https://philosophyspread.live/authors/tanmay-goel/',
  );
  assert.equal(
    buildNormalizedCacheUrl(
      new URL('https://philosophyspread.live/authors/tanmay-goel/?tab=bits'),
      ['tab'],
      whitelistTab,
    ),
    'https://philosophyspread.live/authors/tanmay-goel/?tab=bits',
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

test('isResponseCacheable rejects non-200, Set-Cookie, private, and no-store responses', () => {
  assert.equal(isResponseCacheable(new Response('ok', { status: 200 })), true);
  assert.equal(isResponseCacheable(new Response('not found', { status: 404 })), false);
  assert.equal(
    isResponseCacheable(new Response('ok', { status: 200, headers: { 'Set-Cookie': 'a=1' } })),
    false,
  );
  assert.equal(
    isResponseCacheable(
      new Response('ok', { status: 200, headers: { 'Cache-Control': 'private, max-age=60' } }),
    ),
    false,
  );
  assert.equal(
    isResponseCacheable(
      new Response('ok', { status: 200, headers: { 'Cache-Control': 'no-store' } }),
    ),
    false,
  );
});
