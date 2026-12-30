import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getRelatedContent,
  type ContentGraphNode,
} from '../src/utils/related-content.ts';

const NODES: ContentGraphNode[] = [
  {
    type: 'essay',
    id: 'architecture-of-thought',
    url: '/essays/architecture-of-thought/',
    title: 'Architecture of Thought',
    description: 'Why logic matters.',
    meta: 'Essay · Logic',
    category: 'Logic',
    tags: ['Logic'],
    related: ['bits/trolley-problem'],
    body: 'Read more in [Propositions](/logic-modules/module01-propositions/).',
  },
  {
    type: 'bit',
    id: 'trolley-problem',
    url: '/bits/trolley-problem/',
    title: 'The Trolley Problem',
    description: 'Ethics thought experiment.',
    meta: 'Bit 01 · Trolley Problem',
    category: 'Ethics',
    tags: ['Ethics', 'Thought Experiments'],
    body: 'A classic moral dilemma.',
  },
  {
    type: 'logic-module',
    id: 'module01-propositions',
    url: '/logic-modules/module01-propositions/',
    title: 'Propositions & Arguments',
    description: 'Core building blocks.',
    meta: 'L-01 · Formal Logic',
    category: 'Formal Logic',
    tags: ['Formal Logic'],
    section: 'formal-logic',
    body: 'Intro to logic.',
  },
  {
    type: 'bit',
    id: 'science-is-organized-knowledge',
    url: '/bits/science-is-organized-knowledge/',
    title: 'Science Is Organized Knowledge',
    description: 'Formal deductive systems.',
    meta: 'Bit 05 · Formal Logic',
    category: 'Formal Logic',
    tags: ['Logic', 'Science'],
    body: 'Deduction in science.',
  },
];

test('getRelatedContent prioritizes explicit related refs, backlinks, and shared tags', () => {
  const fromEssay = getRelatedContent('/essays/architecture-of-thought/', NODES, 3);
  assert.equal(fromEssay[0]?.node.id, 'trolley-problem');
  assert.equal(fromEssay[1]?.node.id, 'module01-propositions');

  const fromModule = getRelatedContent('/logic-modules/module01-propositions/', NODES, 3, {
    excludeTypes: ['logic-module'],
  });
  assert.equal(fromModule[0]?.node.id, 'architecture-of-thought');
  assert.equal(fromModule.some((item) => item.node.id === 'science-is-organized-knowledge'), true);
});
