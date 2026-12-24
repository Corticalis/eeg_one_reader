// Tests for the stacking of event labels that share a page.
// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

function loadCore() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const core = scripts.find((s) => s.includes('/* ===== CORE'));
  const mod = { exports: {} };
  new Function('module', core)(mod);
  return mod.exports;
}

const { labelRows } = loadCore();
const box = (x, w) => ({ x, w });

test('labels that do not touch stay on the top row', () => {
  assert.deepStrictEqual(labelRows([], 5), []);
  assert.deepStrictEqual(labelRows([box(0, 50), box(50, 50), box(200, 50)], 5), [0, 0, 0]);
});

test('an overlapping label goes below the older one', () => {
  assert.deepStrictEqual(labelRows([box(0, 400), box(180, 60)], 5), [0, 1]);
  assert.deepStrictEqual(labelRows([box(0, 100), box(0, 100), box(0, 100)], 5), [0, 1, 2]);
});

test('a newer label is never placed above an older one it touches', () => {
  // The third touches only the second (row 1), so it goes to row 2, not back to row 0.
  assert.deepStrictEqual(labelRows([box(0, 100), box(60, 100), box(120, 100)], 5), [0, 1, 2]);
  assert.deepStrictEqual(labelRows([box(0, 100), box(60, 100), box(300, 100)], 5), [0, 1, 0]);
});

test('past the row limit, a free row is reused', () => {
  assert.deepStrictEqual(labelRows([box(0, 100), box(60, 100), box(120, 100)], 2), [0, 1, 0]);
  assert.deepStrictEqual(labelRows([box(0, 100), box(10, 50), box(20, 100)], 2), [0, 1, 1]);
});
