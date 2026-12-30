import assert from 'node:assert/strict';
import test from 'node:test';
import {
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

test('stripMdxToPlainText handles multi-line JSX, multi-line imports, and semicolon-less exports', () => {
  const mdx = `---
title: "Truth Tables"
---

import {
  TruthTable,
  FormalProof
} from '../../components/mdx/index.ts'

export const label = 'No semicolon here'

Real prose remains intact after the export.

<TruthTable
  variables={['P', 'Q']}
  rows={[
    ['T', 'T', 'T'],
    ['T', 'F', 'F'],
  ]}
/>

Final sentence stays visible.
`;

  const text = stripMdxToPlainText(mdx);
  assert.equal(text.includes('TruthTable'), false);
  assert.equal(text.includes('No semicolon here'), false);
  assert.equal(text.includes('Real prose remains intact after the export.'), true);
  assert.equal(text.includes('Final sentence stays visible.'), true);
});

test('stripMdxToPlainText preserves escaped literal braces as visible text', () => {
  const mdx = `Special Metaphysics includes \\{Ontology, Cosmology, Rational Psychology\\} while {ignoredExpr} is removed.`;
  const text = stripMdxToPlainText(mdx);
  assert.equal(text.includes('{Ontology, Cosmology, Rational Psychology}'), true);
  assert.equal(text.includes('ignoredExpr'), false);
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
Also <a href="/essays/consciousness">Consciousness</a> and duplicate [Architecture](/essays/architecture-of-thought/).
`;

  assert.deepEqual(extractInternalLinks(mdx), [
    '/essays/architecture-of-thought/',
    '/bits/trolley-problem/',
    '/logic-modules/module01-propositions/',
    '/essays/consciousness/',
  ]);
});
