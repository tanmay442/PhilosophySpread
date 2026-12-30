import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldSkipClerkMiddleware } from '../src/utils/middleware.ts';

test('static, feed, and generated image routes bypass Clerk middleware', () => {
  assert.equal(shouldSkipClerkMiddleware('/_astro/app.hash.js'), true);
  assert.equal(shouldSkipClerkMiddleware('/_image/'), true);
  assert.equal(shouldSkipClerkMiddleware('/_image/anything'), true);
  assert.equal(shouldSkipClerkMiddleware('/editorial/essay.avif'), true);
  assert.equal(shouldSkipClerkMiddleware('/sitemap.xml'), true);
  assert.equal(shouldSkipClerkMiddleware('/rss.xml'), true);
  assert.equal(shouldSkipClerkMiddleware('/llms.txt'), true);
  assert.equal(shouldSkipClerkMiddleware('/search-index.json'), true);
});

test('HTML routes continue through Clerk middleware', () => {
  assert.equal(shouldSkipClerkMiddleware('/'), false);
  assert.equal(shouldSkipClerkMiddleware('/essays/'), false);
  assert.equal(shouldSkipClerkMiddleware('/logic-modules/module01-propositions/'), false);
});
