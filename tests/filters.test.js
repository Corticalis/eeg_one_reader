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

// Every sampling rate the supported formats use, including the ones where the
// cutoff sits close to Nyquist (70 Hz at 200 Hz) and bilinear warping matters.
const RATES = [128, 200, 250, 256, 500, 512, 1000];

test('low-pass cutoff is the -3 dB point at every sampling rate', () => {
  const C = loadCore();
  for (const fs of RATES) for (const hff of [15, 30, 35, 50, 70]) {
    if (hff >= fs / 2) continue;
    assert.ok(Math.abs(gain(C, fs, hff, 0, hff, 0) - Math.SQRT1_2) < 0.01, `${hff} Hz at ${fs} Hz`);
  }
});

test('high-pass cutoff is the -3 dB point at every sampling rate', () => {
  const C = loadCore();
  for (const fs of RATES) for (const lff of [0.3, 0.53, 1, 1.6, 5]) {
    assert.ok(Math.abs(gain(C, fs, lff, lff, 0, 0) - Math.SQRT1_2) < 0.01, `${lff} Hz at ${fs} Hz`);
  }
});

// Reference: a Natus NeuroWorks print with HFF 35 Hz shows about 97% at 25 Hz
// and 88% at 30 Hz; an iCelera print shows about 94% and 82%.
test('a 35 Hz low-pass keeps most of the beta band', () => {
  const C = loadCore();
  for (const fs of [200, 256, 512]) {
    assert.ok(gain(C, fs, 20, 0, 35, 0) > 0.94, `20 Hz at ${fs} Hz`);
    assert.ok(gain(C, fs, 25, 0, 35, 0) > 0.88, `25 Hz at ${fs} Hz`);
    assert.ok(gain(C, fs, 30, 0, 35, 0) > 0.80, `30 Hz at ${fs} Hz`);
    assert.ok(gain(C, fs, 60, 0, 35, 0) < 0.20, `60 Hz at ${fs} Hz`);
  }
});

test('beta passes almost untouched with the default 70 Hz low-pass', () => {
  const C = loadCore();
  for (const fs of [200, 256, 512]) for (const f of [15, 20, 25, 30]) assert.ok(gain(C, fs, f, 0.53, 70, 60) > 0.97, `${f} Hz at ${fs} Hz`);
});
