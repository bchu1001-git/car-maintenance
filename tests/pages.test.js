// Which parts of a page are kept once the cuts are made.

import test from 'node:test';
import assert from 'node:assert/strict';
import { keptParts, anyCut } from '../js/pages.js';

const near = (got, want) => {
  assert.equal(got.length, want.length, JSON.stringify(got));
  got.forEach((part, i) => part.forEach((n, k) => assert.ok(Math.abs(n - want[i][k]) < 1e-9, JSON.stringify(got))));
};

test('with nothing cut, the whole page is kept', () => {
  near(keptParts({}), [[0, 1]]);
  near(keptParts(), [[0, 1]]);
  assert.equal(anyCut({ top: 0, bottom: 1, gaps: [], bars: [] }), false);
});

test('the top and the bottom can be cut off', () => {
  near(keptParts({ top: 0.25, bottom: 0.9 }), [[0.25, 0.9]]);
  assert.equal(anyCut({ top: 0.25 }), true);
  assert.equal(anyCut({ bottom: 0.9 }), true);
});

test('a part can be cut out from in between, and so can three', () => {
  near(keptParts({ gaps: [{ from: 0.3, to: 0.4 }] }), [[0, 0.3], [0.4, 1]]);
  near(keptParts({ top: 0.1, bottom: 0.95, gaps: [{ from: 0.6, to: 0.7 }, { from: 0.2, to: 0.25 }, { from: 0.8, to: 0.9 }] }),
    [[0.1, 0.2], [0.25, 0.6], [0.7, 0.8], [0.9, 0.95]]);
  assert.equal(anyCut({ gaps: [{ from: 0.3, to: 0.4 }] }), true);
});

test('cuts that overlap, touch an edge or run off the page still leave the right parts', () => {
  near(keptParts({ gaps: [{ from: 0.3, to: 0.5 }, { from: 0.4, to: 0.6 }] }), [[0, 0.3], [0.6, 1]]);
  near(keptParts({ gaps: [{ from: 0, to: 0.2 }, { from: 0.9, to: 1.4 }] }), [[0.2, 0.9]]);
  near(keptParts({ top: 0.3, gaps: [{ from: 0.1, to: 0.5 }] }), [[0.5, 1]]);
  near(keptParts({ gaps: [{ from: 0.7, to: 0.6 }] }), [[0, 0.6], [0.7, 1]]);       // drawn bottom to top
  near(keptParts({ gaps: [{ from: 0.5, to: 0.5 }] }), [[0, 1]]);                   // no height: no cut
});

test('a sliver left between two cuts is dropped, and a page can be cut away entirely', () => {
  near(keptParts({ gaps: [{ from: 0.2, to: 0.4 }, { from: 0.401, to: 0.6 }] }), [[0, 0.2], [0.6, 1]]);
  near(keptParts({ top: 0.5, bottom: 0.5 }), []);
  near(keptParts({ gaps: [{ from: 0, to: 1 }] }), []);
});

test('a covered spot counts as a cut too', () => {
  assert.equal(anyCut({ bars: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }] }), true);
});
