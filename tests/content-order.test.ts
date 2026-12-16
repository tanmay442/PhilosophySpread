import assert from 'node:assert/strict';
import test from 'node:test';
import {
  sortByDateDesc,
  sortByNumericStringAsc,
  sortByNumericStringDesc,
} from '../src/utils/content-order.ts';

test('sortByDateDesc orders newest first without mutating the input', () => {
  const items = [
    { id: 'old', date: new Date('2026-01-01') },
    { id: 'new', date: new Date('2026-03-01') },
    { id: 'middle', date: new Date('2026-02-01') },
  ];

  const sorted = sortByDateDesc(items, (item) => item.date);

  assert.deepEqual(sorted.map((item) => item.id), ['new', 'middle', 'old']);
  assert.deepEqual(items.map((item) => item.id), ['old', 'new', 'middle']);
});

test('sortByNumericStringAsc compares numeric segments naturally', () => {
  const items = [
    { id: 'L-10' },
    { id: 'L-02' },
    { id: 'L-01' },
  ];

  const sorted = sortByNumericStringAsc(items, (item) => item.id);

  assert.deepEqual(sorted.map((item) => item.id), ['L-01', 'L-02', 'L-10']);
});

test('sortByNumericStringDesc puts the highest numeric segment first', () => {
  const items = [
    { id: 'L-02' },
    { id: 'L-10' },
    { id: 'L-01' },
  ];

  const sorted = sortByNumericStringDesc(items, (item) => item.id);

  assert.deepEqual(sorted.map((item) => item.id), ['L-10', 'L-02', 'L-01']);
  assert.deepEqual(items.map((item) => item.id), ['L-02', 'L-10', 'L-01']);
});

test('sortByNumericStringDesc preserves input order for equal values', () => {
  const items = [
    { id: 'first', value: 'L-01' },
    { id: 'second', value: 'L-1' },
  ];

  const sorted = sortByNumericStringDesc(items, (item) => item.value);

  assert.deepEqual(sorted.map((item) => item.id), ['first', 'second']);
});
