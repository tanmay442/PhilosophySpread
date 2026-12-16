import assert from 'node:assert/strict';
import test from 'node:test';
import { formatArchivePageUrl } from '../src/utils/archive-pagination.ts';

test('archive page one resolves to the canonical archive root', () => {
  assert.equal(formatArchivePageUrl('/essays', '/essays/page/1/'), '/essays/');
  assert.equal(formatArchivePageUrl('/bits', '/bits/page/1/'), '/bits/');
  assert.equal(formatArchivePageUrl('/logic-modules', '/logic-modules/page/1/'), '/logic-modules/');
});

test('later archive pages keep their paginated URL', () => {
  assert.equal(formatArchivePageUrl('/essays', '/essays/page/2/'), '/essays/page/2/');
  assert.equal(formatArchivePageUrl('/logic-modules', '/logic-modules/page/3/'), '/logic-modules/page/3/');
});
