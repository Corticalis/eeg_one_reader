// Tests for the placement and stacking of event labels that share a page.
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

const { labelBox, labelRows } = loadCore();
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

test('labels with several lines take several rows', () => {
  assert.deepStrictEqual(labelRows([{ x: 0, w: 100, n: 2 }, box(50, 100), box(300, 50)], 6), [0, 2, 0]);
  assert.deepStrictEqual(labelRows([box(0, 100), { x: 50, w: 100, n: 3 }, box(60, 10)], 6), [0, 1, 4]);
});

// 10 units per character, trace area from 100 to 1100.
const tw = (t) => t.length * 10;
const place = (text, px) => labelBox(text, px, 100, 1100, tw);

test('a label sits right of its line, or left when it would be cut at the page edge', () => {
  assert.deepStrictEqual(place('sono', 200), { x: 202, w: 48, lines: ['sono'] });
  assert.deepStrictEqual(place('convulsion', 1050), { x: 940, w: 108, lines: ['convulsion'] });
});

test('a label that fits on neither side wraps on the wider one, inside the page', () => {
  const text = 'ictal pattern with generalized spikes '.repeat(5).trim();
  for (const px of [100, 300, 600, 900, 1100]) {
    const b = place(text, px);
    assert.ok(b.lines.length > 1);
    assert.strictEqual(b.lines.join(' '), text);
    assert.ok(b.x >= 100 && b.x + b.w <= 1100, `px=${px}`);
  }
});

test('a single word wider than the page is broken without losing text', () => {
  const b = place('x'.repeat(250), 600);
  assert.strictEqual(b.lines.join(''), 'x'.repeat(250));
  assert.ok(b.x >= 100 && b.x + b.w <= 1100);
});
