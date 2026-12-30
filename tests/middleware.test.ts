import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAuthorProfileRoute,
  isPublicEdgeCachedRoute,
  needsTrailingSlashRedirect,
} from '../src/utils/middleware.ts';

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

test('needsTrailingSlashRedirect matches non-file paths without trailing slash', () => {
  assert.equal(needsTrailingSlashRedirect('/essays'), true);
  assert.equal(needsTrailingSlashRedirect('/api/search'), true);
  assert.equal(needsTrailingSlashRedirect('/authors/tanmay-goel'), true);

  assert.equal(needsTrailingSlashRedirect('/'), false);
  assert.equal(needsTrailingSlashRedirect('/essays/'), false);
  assert.equal(needsTrailingSlashRedirect('/rss.xml'), false);
  assert.equal(needsTrailingSlashRedirect('/sitemap.xml'), false);
  assert.equal(needsTrailingSlashRedirect('/llms.txt'), false);
  assert.equal(needsTrailingSlashRedirect('/_astro/chunk.js'), false);
  assert.equal(needsTrailingSlashRedirect('/_image/foo'), false);
});
