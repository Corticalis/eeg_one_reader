// Tests for the display filters: the selected cutoff must be the -3 dB point
// (70.7% amplitude) of the whole zero-phase filter, as on EEG machines.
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

function gain(C, fs, f, lff, hff, notch) {
  const n = fs * 30, x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * f * i) / fs);
  const y = C.applyFilters(Float64Array.from(x), fs, lff, hff, notch);
  let a = 0, b = 0;
  for (let i = fs * 10; i < n - fs * 10; i++) { a += x[i] * x[i]; b += y[i] * y[i]; }
  return Math.sqrt(b / a);
}

test('low-pass cutoff is the -3 dB point', () => {
  const C = loadCore();
  for (const hff of [15, 30, 35]) assert.ok(Math.abs(gain(C, 512, hff, 0, hff, 0) - Math.SQRT1_2) < 0.03, `${hff} Hz`);
});

test('high-pass cutoff is the -3 dB point', () => {
  const C = loadCore();
  for (const lff of [0.53, 1]) assert.ok(Math.abs(gain(C, 512, lff, lff, 0, 0) - Math.SQRT1_2) < 0.03, `${lff} Hz`);
});

test('beta passes almost untouched with the default 70 Hz low-pass', () => {
  const C = loadCore();
  for (const f of [15, 20, 25, 30]) assert.ok(gain(C, 512, f, 0.53, 70, 60) > 0.97, `${f} Hz`);
});
