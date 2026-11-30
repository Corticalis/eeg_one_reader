// Tests for the iCelera .DAT parser using a synthetic file built in memory.
// No real exam data is used or stored. Run with: node --test tests/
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

// Builds a fake iCelera file with the same fixed-width layout as the real format.
function makeICelera({ labels = ['FP1', 'F7', 'CZ', 'Foto estímulo'], fs = 512, seconds = 3, records } = {}) {
  const pad = (v, n) => String(v).padEnd(n, ' ').slice(0, n);
  let h = pad('WA TECNOLOGIA - 1.0', 50) + pad('TEST PATIENT', 100) + pad('1', 6) + pad('40', 3) + pad('0', 2) + 'M'
    + pad('170', 5) + pad('70', 5) + '05/11/202610:05:12' + pad('', 2) + pad('CEL_EEG', 50) + pad('iCelera 120', 50)
    + pad('77', 92) + 'A' + '01/02/1986' + pad(records ?? seconds, 8) + pad('0', 8);
  assert.strictEqual(h.length, 411);
  labels.forEach((l, i) => {
    const photic = /foto/i.test(l);
    h += pad(i, 4) + pad('-1', 4) + pad(fs, 4) + pad(l, 16) + pad(photic ? '19' : '1', 4) + pad(photic ? 'FOTO_ESTIM' : 'EEG', 15);
  });
  h = h.slice(0, h.length - 1); // the real header ends one byte before the last channel record would
  const head = Buffer.from(h, 'latin1');
  const data = Buffer.alloc(seconds * labels.length * fs * 2);
  let p = 0;
  for (let r = 0; r < seconds; r++)
    for (let c = 0; c < labels.length; c++)
      for (let i = 0; i < fs; i++, p += 2)
        data.writeInt16LE(/foto/i.test(labels[c]) ? 0 : (c + 1) * 100 + r, p);
  const buf = Buffer.concat([head, data]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

const core = loadCore();

test('detects iCelera files and rejects others', () => {
  assert.ok(core.isICelera(new Uint8Array(makeICelera())));
  assert.ok(!core.isICelera(new Uint8Array(Buffer.from('0       '.padEnd(600, ' ')))));
});

test('reads header, channels, and samples', () => {
  const r = core.parseICelera(makeICelera());
  assert.strictEqual(r.src, 'iCelera');
  assert.strictEqual(r.name, 'TEST PATIENT');
  assert.strictEqual(r.hsex, 'Masculino');
  assert.strictEqual(r.hbirth, '01/02/1986');
  assert.strictEqual(r.dur, 3);
  assert.strictEqual(r.start.getHours(), 10);
  assert.strictEqual(r.start.getSeconds(), 12);
  assert.deepStrictEqual(r.signals.map((s) => s.label), ['FP1', 'F7', 'CZ', 'Foto estímulo']);
  assert.strictEqual(r.signals[0].fs, 512);
  assert.strictEqual(r.warn, '');
  // channel 2 (F7), second record: raw 200 + 1 = 201 -> 201 * -0.055 uV
  assert.ok(Math.abs(r.signals[1].data[512 + 5] - 201 * -0.055) < 1e-4);
  assert.ok(Math.abs(r.signals[2].data[2 * 512] - 302 * -0.055) < 1e-4);
});

test('warns when the file is shorter than the header says', () => {
  const r = core.parseICelera(makeICelera({ seconds: 2, records: 5 }));
  assert.strictEqual(r.dur, 2);
  assert.match(r.warn, /5 s/);
});
