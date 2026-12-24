// Tests for text encoding in the EDF+ reader, with a small synthetic file built in memory. No exam data.
// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
const core = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('/* ===== CORE'));
const mod = { exports: {} };
new Function('module', core)(mod);
const { parseEDF } = mod.exports;

// One EEG channel (10 Hz) and one annotation channel of 60 bytes, one 1-s record per entry of tals.
function edf(tals, patient) {
  const f = (v, n) => { const b = Buffer.alloc(n, 0x20); (Buffer.isBuffer(v) ? v : Buffer.from(String(v), 'latin1')).copy(b); return b; };
  const each = (vals, n) => Buffer.concat(vals.map((v) => f(v, n)));
  const head = Buffer.concat([f('0', 8), f(patient, 80), f('Startdate 02-JAN-2026 X X X', 80), f('02.01.26', 8), f('10.00.00', 8), f(768, 8), f('EDF+C', 44), f(tals.length, 8), f(1, 8), f(2, 4),
    each(['EEG Fp1', 'EDF Annotations'], 16), each(['', ''], 80), each(['uV', ''], 8), each([-100, -1], 8), each([100, 1], 8), each([-32768, -32768], 8), each([32767, 32767], 8), each(['', ''], 80), each([10, 30], 8), each(['', ''], 32)]);
  const recs = tals.map((t) => { const a = Buffer.alloc(60); t.copy(a); return Buffer.concat([Buffer.alloc(20), a]); });
  const all = Buffer.concat([head, ...recs]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}

test('annotations and patient name: UTF-8, Latin-1 and both in the same file', () => {
  const r = edf([
    Buffer.from('+0\x14\x14\0+0.5\x14Fotoestimula\u00e7\u00e3o\x14\0', 'utf8'),
    Buffer.concat([Buffer.from('+1\x14\x14\0'), Buffer.from('+1.5\x152\x14Hiperpn\u00e9ia\x14\0', 'latin1'), Buffer.from('+1.7\x14Sonol\u00eancia\x14\0', 'utf8')]),
  ], Buffer.from('X M 01-JAN-1990 Jos\u00e9_Concei\u00e7\u00e3o', 'utf8'));
  const p = parseEDF(r);
  assert.deepStrictEqual(p.ann.map((a) => [a.t, a.dur, a.text]), [[0.5, 0, 'Fotoestimula\u00e7\u00e3o'], [1.5, 2, 'Hiperpn\u00e9ia'], [1.7, 0, 'Sonol\u00eancia']]);
  assert.strictEqual(p.name, 'Jos\u00e9 Concei\u00e7\u00e3o');
  assert.strictEqual(parseEDF(edf([Buffer.from('+0\x14\x14\0')], Buffer.from('X F X \u00c2ngela', 'latin1'))).name, '\u00c2ngela');
});
