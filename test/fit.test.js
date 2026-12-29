// A page that keeps the width of a folding phone's other screen.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { phoneScale, tooWide } from '../web/src/fit.js';

test('a page is too wide only when it was laid out for another screen', () => {
  const cover = { width: 411, height: 960 };
  assert.ok(tooWide(762, cover), 'the inside screen’s width on the cover screen');
  assert.ok(!tooWide(411, cover));
  assert.ok(!tooWide(762, { width: 762, height: 846 }), 'open');
  assert.ok(!tooWide(380, { width: 762, height: 846 }), 'half of the screen, beside another app');
  assert.ok(!tooWide(844, { width: 390, height: 844 }), 'a phone on its side that gives its upright size');
});

test('a phone whose browser draws everything tiny gets a page for a phone', () => {
  const fold = { width: 384, height: 896 };
  assert.equal(phoneScale({ width: 780, height: 1590 }, fold, true), 2, 'zoomed out to half');
  assert.equal(phoneScale({ width: 780, height: 1590 }, { width: 780, height: 1820 }, true), 2, 'also when the screen’s size is given that way');
  assert.ok(phoneScale({ width: 980, height: 2000 }, fold, true) > 2.4, 'the desktop site');
  assert.equal(phoneScale({ width: 384, height: 784 }, fold, true), 1, 'a normal phone');
  assert.equal(phoneScale({ width: 762, height: 846 }, { width: 762, height: 846 }, true), 1, 'a folding phone that’s open');
  assert.equal(phoneScale({ width: 800, height: 1200 }, { width: 800, height: 1280 }, true), 1, 'a tablet');
  assert.equal(phoneScale({ width: 844, height: 390 }, { width: 390, height: 844 }, true), 1, 'a phone on its side');
  assert.equal(phoneScale({ width: 700, height: 1500 }, { width: 2560, height: 1600 }, false), 1, 'a narrow window on a computer');
});
