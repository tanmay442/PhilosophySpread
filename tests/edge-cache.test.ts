import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBrowserCacheControlHeader,
  buildNormalizedCacheUrl,
  isResponseCacheable,
} from '../src/utils/edge-cache.ts';

test('buildNormalizedCacheUrl strips tracking params, deduplicates keys, sorts allowed params, and embeds cacheVersion', () => {
  const raw = new URL(
    'https://philosophyspread.live/api/search/?utm_source=twitter&type=essay&q=  Logical   Fallacies &q=ignored&fbclid=abc&__v=spoofed',
  );
  const normalized = buildNormalizedCacheUrl(raw, ['q', 'type', 'limit', '__v'], undefined, 'abc12345');
  assert.equal(
    normalized,
    'https://philosophyspread.live/api/search/?q=logical+fallacies&type=essay&__v=abc12345',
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
      'v1',
    ),
    'https://philosophyspread.live/authors/tanmay-goel/?__v=v1',
  );
  assert.equal(
    buildNormalizedCacheUrl(
      new URL('https://philosophyspread.live/authors/tanmay-goel/?tab=%20bits%20'),
      ['tab'],
      whitelistTab,
      'v1',
    ),
    'https://philosophyspread.live/authors/tanmay-goel/?__v=v1',
  );
  assert.equal(
    buildNormalizedCacheUrl(
      new URL('https://philosophyspread.live/authors/tanmay-goel/?tab=bits'),
      ['tab'],
      whitelistTab,
      'v1',
    ),
    'https://philosophyspread.live/authors/tanmay-goel/?tab=bits&__v=v1',
  );
});

test('buildNormalizedCacheUrl strips all query params when varyQueryParams is empty', () => {
  const raw = new URL('https://philosophyspread.live/essays/page/2/?utm_medium=social&foo=bar');
  assert.equal(buildNormalizedCacheUrl(raw), 'https://philosophyspread.live/essays/page/2/');
});

test('buildBrowserCacheControlHeader formats browser Cache-Control with SWR and stale-if-error', () => {
  const header = buildBrowserCacheControlHeader({
    browserMaxAge: 300,
    browserStaleWhileRevalidate: 3600,
    browserStaleIfError: 86400,
  });
  assert.equal(header, 'public, max-age=300, stale-while-revalidate=3600, stale-if-error=86400');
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
