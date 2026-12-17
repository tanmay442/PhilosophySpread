import assert from 'node:assert/strict';
import test from 'node:test';
import {
  sortByDateDesc,
  sortByDateDescThenNumericDesc,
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

test('sortByDateDescThenNumericDesc breaks same-date ties by higher number first', () => {
  const date = new Date('2026-04-06');
  const items = [
    { id: 'bit-02', date, number: '02' },
    { id: 'bit-08', date, number: '08' },
    { id: 'bit-01', date, number: '01' },
  ];

  const sorted = sortByDateDescThenNumericDesc(
    items,
    (item) => item.date,
    (item) => item.number,
  );

  assert.deepEqual(sorted.map((item) => item.id), ['bit-08', 'bit-02', 'bit-01']);
  assert.deepEqual(items.map((item) => item.id), ['bit-02', 'bit-08', 'bit-01']);
});

test('sortByDateDescThenNumericDesc is deterministic when numbers are numerically equal', () => {
  const date = new Date('2026-04-06');
  const forward = [
    { id: 'padded', date, number: '01' },
    { id: 'plain', date, number: '1' },
  ];
  const reversed = [...forward].reverse();

  const sort = (items: typeof forward) =>
    sortByDateDescThenNumericDesc(items, (item) => item.date, (item) => item.number)
      .map((item) => item.id);

  assert.deepEqual(sort(forward), ['plain', 'padded']);
  assert.deepEqual(sort(reversed), ['plain', 'padded']);
});
