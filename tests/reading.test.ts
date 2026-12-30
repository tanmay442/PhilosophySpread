import assert from 'node:assert/strict';
import test from 'node:test';
import {
  estimateReadingTime,
  extractHeadingsFromMdx,
  extractInternalLinks,
  stripMdxToPlainText,
} from '../src/utils/reading.ts';

test('stripMdxToPlainText removes frontmatter, exports, JSX tags, and markdown formatting', () => {
  const mdx = `---
title: "Sample"
---

import Foo from './Foo.astro';

export const quizData = [
  { question: "Ignored", options: ["A"], correctIndex: 0, feedback: "Hidden" }
];

## 1. Hello **World**

This is a [linked idea](/essays/sample/) with \`inline code\`.

<Callout type="example" title="Box">
Inside the callout.
</Callout>

<InteractiveQuiz id="q" questions={quizData} />
`;

  const text = stripMdxToPlainText(mdx);
  assert.equal(text.includes('Ignored'), false);
  assert.equal(text.includes('InteractiveQuiz'), false);
  assert.equal(text.includes('Hello World'), true);
  assert.equal(text.includes('linked idea'), true);
  assert.equal(text.includes('Inside the callout.'), true);
});

test('extractHeadingsFromMdx returns h2 and h3 text without markdown punctuation', () => {
  const mdx = `
# Ignored H1
## 1. **Formal** Fallacies
### *Affirming* the [Consequent](/logic-modules/module02-validity/)
\`\`\`
## Not a heading inside code fence
\`\`\`
#### Ignored H4
`;

  assert.deepEqual(extractHeadingsFromMdx(mdx), [
    '1. Formal Fallacies',
    'Affirming the Consequent',
  ]);
});

test('extractInternalLinks collects normalized unique internal content URLs', () => {
  const mdx = `
See [Architecture](/essays/architecture-of-thought) and [Trolley](/bits/trolley-problem/#section),
plus [Logic](/logic-modules/module01-propositions/) and [external](https://example.com/essays/foo).
Duplicate [Architecture](/essays/architecture-of-thought/).
`;

  assert.deepEqual(extractInternalLinks(mdx), [
    '/essays/architecture-of-thought/',
    '/bits/trolley-problem/',
    '/logic-modules/module01-propositions/',
  ]);
});

test('estimateReadingTime computes word count, minutes, label, and ISO 8601 duration', () => {
  assert.deepEqual(estimateReadingTime(''), {
    words: 0,
    minutes: 1,
    label: '1 min read',
    isoDuration: 'PT1M',
  });

  const body = Array.from({ length: 441 }, () => 'philosophy').join(' ');
  assert.deepEqual(estimateReadingTime(body), {
    words: 441,
    minutes: 3,
    label: '3 min read',
    isoDuration: 'PT3M',
  });
});
