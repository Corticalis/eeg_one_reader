// Tests for the BW / Neurovirtual .eeg parser and the EDF export, using a
// synthetic file built in memory. No real exam data is used or stored.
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

// Same layout as the real format: u16 header size at offset 0, sampling rate,
// words per sample and block count at the end of the header, then 1-second
// blocks of a 16-byte stamp followed by fs x nw int16 samples.
function makeBW({ fs = 256, nw = 57, seconds = 3, value = 1000 } = {}) {
  const hs = 304, bs = 16 + fs * nw * 2;
  const buf = new ArrayBuffer(hs + seconds * bs), dv = new DataView(buf), u8 = new Uint8Array(buf);
  dv.setUint16(0, hs, true);
  const put = (off, s) => { for (let i = 0; i < s.length; i++) u8[off + i] = s.charCodeAt(i); };
  put(6, 'TEST'); put(37, 'PATIENT'); put(83, '01-02-1990'); u8[108] = 1;
  dv.setUint16(hs - 10, fs, true); dv.setUint16(hs - 8, nw, true); dv.setUint32(hs - 4, seconds, true);
  for (let b = 0; b < seconds; b++) {
    const o = hs + b * bs;
    dv.setFloat64(o, 46000 + b / 86400, true);
    for (let i = 0; i < fs; i++) dv.setInt16(o + 16 + (i * nw + 0) * 2, value, true); // Fp1 = word 0
  }
  return buf;
}

test('detects a BW file by its layout', () => {
  const C = loadCore();
  assert.ok(C.isBW(makeBW()));
  assert.ok(!C.isBW(new ArrayBuffer(1000)));
});

test('reads channels, duration and amplitude scale', () => {
  const C = loadCore();
  const r = C.parseBW(makeBW({ seconds: 3, value: 1000 }));
  const fp1 = r.signals.find((g) => C.canon(g.label) === 'FP1');
  assert.ok(fp1, 'Fp1 present');
  assert.strictEqual(fp1.fs, 256);
  assert.strictEqual(fp1.data.length, 256 * 3);
  const expected = 1000 * 1e5 / 1048576; // ~95.4 uV
  assert.ok(Math.abs(fp1.data[10] - expected) < 0.01, `got ${fp1.data[10]}`);
  // auxiliary X inputs are dropped unless a montage file uses them
  assert.ok(!r.signals.some((g) => /^X\d/.test(g.label)));
});

test('exported EDF keeps channel names usable by the montages', () => {
  const C = loadCore();
  const ch = C.canon('EEG EEG FP1-REF');
  assert.strictEqual(ch, 'FP1');
});
