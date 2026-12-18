import assert from 'node:assert/strict';
import test from 'node:test';
import { truncateText, truncateWords } from '../src/utils/text.ts';

test('truncateText only appends an ellipsis when the limit is exceeded', () => {
  assert.equal(truncateText('short', 10), 'short');
  assert.equal(truncateText('long   ', 4), 'long…');
});

test('truncateWords normalizes whitespace in both branches', () => {
  assert.equal(truncateWords('  one   two  ', 3), 'one two');
  assert.equal(truncateWords('  one   two three  ', 2), 'one two…');
});
