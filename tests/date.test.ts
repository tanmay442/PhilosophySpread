import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDate } from '../src/utils/date.ts';

test('formatDate renders UTC dates as short or long US dates', () => {
  const date = new Date('2026-04-06T00:30:00.000Z');

  assert.equal(formatDate(date), 'Apr 6, 2026');
  assert.equal(formatDate(date, 'long'), 'April 6, 2026');
});
