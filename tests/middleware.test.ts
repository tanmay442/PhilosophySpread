import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAuthorProfileRoute,
  isPublicEdgeCachedRoute,
  shouldSkipClerkMiddleware,
} from '../src/utils/middleware.ts';

test('static, feed, and generated image routes bypass Clerk middleware', () => {
  assert.equal(shouldSkipClerkMiddleware('/_astro/app.hash.js'), true);
  assert.equal(shouldSkipClerkMiddleware('/_image/'), true);
  assert.equal(shouldSkipClerkMiddleware('/_image/anything'), true);
  assert.equal(shouldSkipClerkMiddleware('/editorial/essay.avif'), true);
  assert.equal(shouldSkipClerkMiddleware('/sitemap.xml'), true);
  assert.equal(shouldSkipClerkMiddleware('/rss.xml'), true);
  assert.equal(shouldSkipClerkMiddleware('/llms.txt'), true);
  assert.equal(shouldSkipClerkMiddleware('/api/search'), true);
  assert.equal(shouldSkipClerkMiddleware('/api/search/'), true);
});

test('HTML routes continue through Clerk middleware', () => {
  assert.equal(shouldSkipClerkMiddleware('/'), false);
  assert.equal(shouldSkipClerkMiddleware('/essays/'), false);
  assert.equal(shouldSkipClerkMiddleware('/logic-modules/module01-propositions/'), false);
});

test('isPublicEdgeCachedRoute matches SSR archive, tag, and author routes only', () => {
  assert.equal(isPublicEdgeCachedRoute('/essays/'), true);
  assert.equal(isPublicEdgeCachedRoute('/essays/page/2/'), true);
  assert.equal(isPublicEdgeCachedRoute('/essays/tag/ethics/'), true);
  assert.equal(isPublicEdgeCachedRoute('/essays/tag/philosophy-of-mind/page/3/'), true);
  assert.equal(isPublicEdgeCachedRoute('/bits/'), true);
  assert.equal(isPublicEdgeCachedRoute('/bits/page/2/'), true);
  assert.equal(isPublicEdgeCachedRoute('/bits/tag/cosmology/'), true);
  assert.equal(isPublicEdgeCachedRoute('/authors/'), true);
  assert.equal(isPublicEdgeCachedRoute('/authors/tanmay-goel/'), true);
  assert.equal(isPublicEdgeCachedRoute('/authors/tanmay-goel/page/2/'), true);

  // Leading-zero pages, prerendered article pages, homepage, and API routes must not match
  assert.equal(isPublicEdgeCachedRoute('/essays/page/01/'), false);
  assert.equal(isPublicEdgeCachedRoute('/bits/page/0/'), false);
  assert.equal(isPublicEdgeCachedRoute('/authors/tanmay-goel/page/02/'), false);
  assert.equal(isPublicEdgeCachedRoute('/'), false);
  assert.equal(isPublicEdgeCachedRoute('/essays/consciousness/'), false);
  assert.equal(isPublicEdgeCachedRoute('/bits/trolley-problem/'), false);
  assert.equal(isPublicEdgeCachedRoute('/logic-modules/'), false);
  assert.equal(isPublicEdgeCachedRoute('/api/search'), false);
  assert.equal(isPublicEdgeCachedRoute('/api/search/'), false);
});

test('isAuthorProfileRoute matches author profile routes only', () => {
  assert.equal(isAuthorProfileRoute('/authors/tanmay-goel/'), true);
  assert.equal(isAuthorProfileRoute('/authors/tanmay-goel/page/2/'), true);
  assert.equal(isAuthorProfileRoute('/authors/'), false);
  assert.equal(isAuthorProfileRoute('/essays/'), false);
});
