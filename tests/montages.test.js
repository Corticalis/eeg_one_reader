// Tests for the built-in neonatal (RN) and brain death (ME) montages.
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

// A 10-20 recording with 10-10 names for the temporal electrodes and an ECG channel.
const LABELS = ['Fp1', 'Fp2', 'F7', 'F3', 'Fz', 'F4', 'F8', 'T7', 'C3', 'Cz', 'C4', 'T8',
  'P7', 'P3', 'Pz', 'P4', 'P8', 'O1', 'O2', 'A1', 'A2', 'ECG'];
const rec = { signals: LABELS.map((label) => ({ label, fs: 256, unit: 'µV', data: new Float32Array(256) })) };
const labels = (name) => C.buildMontage(rec, name).map((c) => c.label);

test('Montagem RN follows the guide, ECG last', () => {
  assert.deepStrictEqual(labels('Montagem RN'), [
    'Fp1-T3', 'T3-O1', 'Fp2-T4', 'T4-O2', 'Fp1-C3', 'C3-O1', 'Fp2-C4', 'C4-O2',
    'T3-C3', 'C3-Cz', 'Cz-C4', 'C4-T4', 'Fz-Cz', 'Cz-Pz', 'T3-Cz', 'T4-Cz', 'ECG',
  ]);
});

test('Montagem ME follows the guide, ECG last', () => {
  assert.deepStrictEqual(labels('Montagem ME'), [
    'F3-P3', 'C3-O1', 'Fp1-T3', 'F7-T5', 'F4-P4', 'C4-O2', 'Fp2-T4', 'F8-T6',
    'F7-Fz', 'Fz-F8', 'T3-Cz', 'Cz-T4', 'T5-Pz', 'Pz-T6', 'ECG',
  ]);
});

test('Removed montages are no longer offered', () => {
  for (const name of ['Bipolar longitudinal', 'Auricular ipsilateral', 'Média comum', 'Referencial (como gravado)']) {
    assert.deepStrictEqual(C.buildMontage(rec, name).map((c) => c.label), ['ECG'], name);
  }
});
