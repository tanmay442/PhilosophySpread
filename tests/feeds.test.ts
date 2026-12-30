import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLlmsTxt, buildRssFeedXml, escapeXml } from '../src/utils/feeds.ts';

test('escapeXml escapes all XML special characters', () => {
  assert.equal(escapeXml(`A & B < "C" > 'D'`), 'A &amp; B &lt; &quot;C&quot; &gt; &apos;D&apos;');
});

test('buildRssFeedXml generates valid RSS 2.0 XML with escaped metadata', () => {
  const xml = buildRssFeedXml(new URL('https://philosophyspread.live'), [
    {
      title: 'Logic & Reason',
      url: '/essays/logic-and-reason',
      description: 'Why <reasoning> matters.',
      pubDate: new Date('2026-04-06T00:00:00.000Z'),
      author: 'Tanmay Goel',
      categories: ['Essays', 'Logic', 'Logic'],
    },
  ]);

  assert.equal(xml.includes('<rss version="2.0"'), true);
  assert.equal(xml.includes('<title>Logic &amp; Reason</title>'), true);
  assert.equal(xml.includes('<link>https://philosophyspread.live/essays/logic-and-reason/</link>'), true);
  assert.equal(xml.includes('<description>Why &lt;reasoning&gt; matters.</description>'), true);
  assert.equal(xml.includes('<dc:creator>Tanmay Goel</dc:creator>'), true);
  assert.equal(xml.match(/<category>Logic<\/category>/g)?.length, 1);
  assert.equal(xml.includes('href="https://philosophyspread.live/rss.xml"'), true);
});

test('buildLlmsTxt formats structured markdown sections with canonical URLs', () => {
  const text = buildLlmsTxt({
    siteUrl: new URL('https://philosophyspread.live'),
    logicModules: [
      { meta: 'L-01', title: 'Propositions', url: '/logic-modules/module01-propositions', description: 'Basics.' },
    ],
    essays: [
      { title: 'Choice', url: '/essays/philosophy-of-choice', description: 'Free will.' },
    ],
    bits: [
      { meta: 'Bit 01', title: 'Trolley', url: '/bits/trolley-problem', description: 'Ethics.' },
    ],
  });

  assert.equal(text.includes('# Philosophy Spread'), true);
  assert.equal(text.includes('- [L-01: Propositions](https://philosophyspread.live/logic-modules/module01-propositions/): Basics.'), true);
  assert.equal(text.includes('- [Choice](https://philosophyspread.live/essays/philosophy-of-choice/): Free will.'), true);
  assert.equal(text.includes('- [Bit 01: Trolley](https://philosophyspread.live/bits/trolley-problem/): Ethics.'), true);
});
