import assert from 'node:assert/strict';
import test from 'node:test';
import { isNavSegmentActive } from '../src/utils/header-menu.ts';

test('nav segments match archive roots and nested pages only', () => {
  assert.equal(isNavSegmentActive('/logic-modules/', 'logic-modules'), true);
  assert.equal(isNavSegmentActive('/logic-modules/module01-propositions/', 'logic-modules'), true);
  assert.equal(isNavSegmentActive('/essays/page/2/', 'essays'), true);
  assert.equal(isNavSegmentActive('/bits-archive/', 'bits'), false);
  assert.equal(isNavSegmentActive('/', 'logic-modules'), false);
});
