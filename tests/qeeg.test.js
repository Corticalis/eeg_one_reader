// Tests for the automatic epoch picker of the power map (qeeg), using synthetic signals.
// No real exam data is used or stored.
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
const C = loadCore();

const FS = 256;
const LABELS = ['Fp1', 'Fp2', 'F7', 'F3', 'Fz', 'F4', 'F8', 'T3', 'C3', 'Cz', 'C4', 'T4', 'T5', 'P3', 'Pz', 'P4', 'T6', 'O1', 'Oz', 'O2', 'A1', 'A2'];

// A recording whose first `loudS` seconds carry a 2 Hz wave of 500 µV peak to peak (deep sleep in a child,
// above the 300 µV artifact gate) and whose remaining `quietS` seconds carry a 10 Hz wave of 40 µV.
function record(loudS, quietS) {
  const n = (loudS + quietS) * FS;
  const signals = LABELS.map((label) => {
    const data = new Float64Array(n);
    if (!/^A[12]$/.test(label)) {
      for (let i = 0; i < n; i++) {
        const t = i / FS;
        data[i] = t < loudS ? 250 * Math.sin(2 * Math.PI * 2 * t) : 20 * Math.sin(2 * Math.PI * 10 * t);
      }
    }
    return { label, fs: FS, data };
  });
  return { signals, ann: [] };
}

test('automatic mode looks past the first five minutes for clean epochs', () => {
  const q = C.qeeg(record(400, 120));
  assert.ok(q && q.n > 0, 'no epochs accepted');
  assert.strictEqual(q.mode, 'auto');
  assert.ok(q.rej >= 190, `expected the loud part to be rejected, got ${q.rej}`);
  // The accepted epochs come from the quiet part: alpha dominates.
  assert.ok(q.peak >= 9 && q.peak <= 11, `peak ${q.peak}`);
});

test('automatic mode still stops at 150 clean epochs', () => {
  const q = C.qeeg(record(0, 600));
  assert.strictEqual(q.n, 150);
  assert.strictEqual(q.rej, 0);
});
