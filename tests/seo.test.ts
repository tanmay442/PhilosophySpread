import assert from 'node:assert/strict';
import test from 'node:test';
import {
  absoluteSiteUrl,
  buildArticleStructuredData,
  buildPersonStructuredData,
  extractImageStem,
  getImageDimensions,
  serializeJsonLd,
  truncateMetadata,
  withTrailingSlash,
} from '../src/utils/seo.ts';

test('withTrailingSlash preserves root and file URLs', () => {
  assert.equal(withTrailingSlash('/'), '/');
  assert.equal(withTrailingSlash('/essays'), '/essays/');
  assert.equal(withTrailingSlash('/essays/page/2/'), '/essays/page/2/');
  assert.equal(withTrailingSlash('/sitemap.xml'), '/sitemap.xml');
});

test('absoluteSiteUrl resolves paths against the configured site and canonicalizes routes', () => {
  const siteUrl = new URL('https://philosophyspread.live/base/');

  assert.equal(absoluteSiteUrl('/essays', siteUrl), 'https://philosophyspread.live/essays/');
  assert.equal(absoluteSiteUrl('/sitemap.xml', siteUrl), 'https://philosophyspread.live/sitemap.xml');
});

test('extractImageStem normalizes paths, query strings, and extensions', () => {
  assert.equal(extractImageStem('/boredom.png'), 'boredom');
  assert.equal(extractImageStem('../assets/editorial/Choice.AVIF?v=2'), 'choice');
  assert.equal(extractImageStem('https://philosophyspread.live/metaphysics.avif'), 'metaphysics');
});

test('getImageDimensions handles known assets and query strings', () => {
  assert.deepEqual(getImageDimensions('/choice.avif?v=1'), { width: 500, height: 333 });
  assert.equal(getImageDimensions('/unknown.avif'), undefined);
});

test('serializeJsonLd escapes script-breaking characters without changing data semantics', () => {
  const serialized = serializeJsonLd({ title: '</script><script>alert("x")</script> & friends' });

  assert.equal(serialized.includes('</script>'), false);
  assert.equal(serialized.includes('\\u003c/script\\u003e'), true);
  assert.equal(serialized.includes('\\u0026'), true);
});

test('truncateMetadata normalizes whitespace and reserves room for an ellipsis', () => {
  assert.equal(truncateMetadata('  a\n  b  ', 20), 'a b');
  assert.equal(truncateMetadata('abcdefghij', 6), 'abcde…');
});

test('buildPersonStructuredData includes url and sameAs only when present', () => {
  assert.deepEqual(buildPersonStructuredData({ name: 'Tanmay Goel' }), {
    '@type': 'Person',
    name: 'Tanmay Goel',
  });
  assert.deepEqual(
    buildPersonStructuredData({
      name: 'Tanmay Goel',
      url: 'https://philosophyspread.live/authors/tanmay-goel/',
      sameAs: [],
    }),
    {
      '@type': 'Person',
      name: 'Tanmay Goel',
      url: 'https://philosophyspread.live/authors/tanmay-goel/',
    },
  );
  assert.deepEqual(
    buildPersonStructuredData({
      name: 'Tanmay Goel',
      url: 'https://philosophyspread.live/authors/tanmay-goel/',
      sameAs: ['https://x.com/gtanmay442'],
    }),
    {
      '@type': 'Person',
      name: 'Tanmay Goel',
      url: 'https://philosophyspread.live/authors/tanmay-goel/',
      sameAs: ['https://x.com/gtanmay442'],
    },
  );
});

test('buildArticleStructuredData builds shared article schema with optional image', () => {
  const siteUrl = new URL('https://philosophyspread.live');
  const baseInput = {
    siteUrl,
    url: 'https://philosophyspread.live/bits/trolley-problem/',
    title: 'The Trolley Problem',
    description: 'A thought experiment.',
    pubDate: new Date('2026-04-06T00:00:00.000Z'),
    category: 'Trolley Problem',
    tags: ['Ethics', 'Thought Experiments'],
    author: 'Tanmay Goel',
    authorUrl: 'https://philosophyspread.live/authors/tanmay-goel/',
    authorSameAs: ['https://x.com/gtanmay442'],
  };

  assert.deepEqual(buildArticleStructuredData(baseInput), {
    '@context': 'https://schema.org',
    '@type': 'Article',
    '@id': `${baseInput.url}#article`,
    headline: baseInput.title,
    description: baseInput.description,
    datePublished: '2026-04-06T00:00:00.000Z',
    articleSection: baseInput.category,
    keywords: baseInput.tags,
    inLanguage: 'en-US',
    author: {
      '@type': 'Person',
      name: baseInput.author,
      url: baseInput.authorUrl,
      sameAs: baseInput.authorSameAs,
    },
    mainEntityOfPage: { '@id': `${baseInput.url}#webpage` },
    publisher: {
      '@type': 'Organization',
      name: 'Philosophy Spread',
      url: siteUrl.toString(),
      logo: {
        '@type': 'ImageObject',
        url: 'https://philosophyspread.live/favicon.svg',
      },
    },
  });

  const withImage = buildArticleStructuredData({
    ...baseInput,
    authorUrl: undefined,
    image: { url: 'https://philosophyspread.live/img.png', width: 1200, height: 630 },
  });

  assert.deepEqual(withImage.image, {
    '@type': 'ImageObject',
    url: 'https://philosophyspread.live/img.png',
    width: 1200,
    height: 630,
  });
  assert.deepEqual(withImage.author, {
    '@type': 'Person',
    name: baseInput.author,
    sameAs: baseInput.authorSameAs,
  });

  const withUrlOnlyImage = buildArticleStructuredData({
    ...baseInput,
    image: { url: 'https://philosophyspread.live/img.png' },
  });

  const withExtras = buildArticleStructuredData({
    ...baseInput,
    updatedDate: new Date('2026-04-10T00:00:00.000Z'),
    wordCount: 850,
    timeRequired: 'PT4M',
    publisherLogo: { url: 'https://philosophyspread.live/logo.png', width: 512, height: 512 },
  });

  assert.equal(withExtras.dateModified, '2026-04-10T00:00:00.000Z');
  assert.equal(withExtras.wordCount, 850);
  assert.equal(withExtras.timeRequired, 'PT4M');
  assert.deepEqual((withExtras.publisher as Record<string, unknown>).logo, {
    '@type': 'ImageObject',
    url: 'https://philosophyspread.live/logo.png',
    width: 512,
    height: 512,
  });
});

