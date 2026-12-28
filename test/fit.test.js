// A page that keeps the width of a folding phone's other screen.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tooWide } from '../web/src/fit.js';

test('a page is too wide only when it was laid out for another screen', () => {
  const cover = { width: 411, height: 960 };
  assert.ok(tooWide(762, cover), 'the inside screen’s width on the cover screen');
  assert.ok(!tooWide(411, cover));
  assert.ok(!tooWide(762, { width: 762, height: 846 }), 'open');
  assert.ok(!tooWide(380, { width: 762, height: 846 }), 'half of the screen, beside another app');
  assert.ok(!tooWide(844, { width: 390, height: 844 }), 'a phone on its side that gives its upright size');
});
