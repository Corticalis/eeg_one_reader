// Tests for the EMSA .PLG/.HOR/.LBK reader using a synthetic exam built in memory.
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

const pstr = (buf, off, text) => {
  buf[off] = text.length;
  buf.write(text, off + 1, 'latin1');
};

// Builds a fake .PLG with the same layout as the real format: 1024-byte header,
// 512 bytes per channel, then multiplexed int16 samples. The last channel is the
// FOTO status channel (mode code, -32764 during each flash).
function makePLG({ labels = ['Fp1', 'F7', 'O1'], fs = 200, seconds = 4 } = {}) {
  const all = [...labels, 'FOTO'];
  const ns = all.length;
  const head = Buffer.alloc(1024 + ns * 512);
  head.write('PBJ', 0, 'latin1');
  head[3] = ns;
  head.writeUInt32LE(12345, 4);
  head[8] = 1;
  head.writeUInt16LE(fs, 9);
  pstr(head, 11, 'TEST PATIENT');
  pstr(head, 169, '19860201');
  head.write('MD', 203, 'latin1');
  pstr(head, 205, '20261105');
  pstr(head, 214, '10:00:00');
  all.forEach((l, k) => {
    const o = 1024 + k * 512;
    head[o] = k;
    head.write(l === 'FOTO' ? 'F' : 'E', o + 1, 'latin1');
    pstr(head, o + 10, l);
  });
  const n = fs * seconds;
  const data = Buffer.alloc(n * ns * 2);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < labels.length; c++) data.writeInt16LE((c + 1) * 100 + (i % 50), (i * ns + c) * 2);
    // status: eyes open for the first second, eyes closed after, one flash at 2.5 s
    const mode = i < fs ? 1 : 8;
    data.writeInt16LE(i === fs * 2.5 ? -32764 : mode, (i * ns + labels.length) * 2);
  }
  const buf = Buffer.concat([head, data]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

// One 69-byte .LBK record: start time, end time, 40-char text, 10 trailing bytes.
function makeLBK(items) {
  const out = Buffer.alloc(items.length * 69);
  items.forEach(([t, text], i) => {
    const o = i * 69;
    pstr(out, o, t);
    pstr(out, o + 9, t);
    out[o + 18] = 40;
    out.write(text.padEnd(40, ' '), o + 19, 'latin1');
  });
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
}

const core = loadCore();

test('detects EMSA files and rejects others', () => {
  assert.ok(core.isEMSA(new Uint8Array(makePLG())));
  assert.ok(!core.isEMSA(new Uint8Array(1024)));
});

test('reads header, channels, and multiplexed samples', () => {
  const r = core.parseEMSA(makePLG(), { hor: '000000|100500\r\n', lbk: null });
  assert.strictEqual(r.src, 'EMSA');
  assert.strictEqual(r.name, 'TEST PATIENT');
  assert.strictEqual(r.hsex, 'Masculino');
  assert.strictEqual(r.hbirth, '01/02/1986');
  assert.strictEqual(r.dur, 4);
  assert.strictEqual(r.warn, '');
  assert.deepStrictEqual(r.signals.map((s) => s.label), ['Fp1', 'F7', 'O1', 'Foto']);
  assert.strictEqual(r.signals[0].fs, 200);
  // channel 2 (F7), sample 7: raw 200 + 7 -> 207 * 0.1 uV
  assert.ok(Math.abs(r.signals[1].data[7] - 20.7) < 1e-4);
  // the FOTO status channel becomes a flash marker trace
  assert.strictEqual(r.signals[3].data[500], 100);
  assert.strictEqual(r.signals[3].data[499], 0);
  // start time comes from the .HOR, not from the header
  assert.strictEqual(r.start.getHours(), 10);
  assert.strictEqual(r.start.getMinutes(), 5);
});

test('turns status codes into events and ignores flashes', () => {
  const r = core.parseEMSA(makePLG(), { hor: '000000|100500\r\n' });
  assert.deepStrictEqual(r.ann.map((a) => [a.t, a.text]), [[0, 'Olhos abertos'], [1, 'Olhos fechados']]);
});

test('maps .HOR segments to clock time and marks pauses', () => {
  const r = core.parseEMSA(makePLG(), { hor: '000000|235958\r\n000002|000010\r\n' });
  assert.strictEqual(r.clock(1).toTimeString().slice(0, 8), '23:59:59');
  // second segment starts after midnight: 12 s of wall time vs 2 s of signal
  assert.strictEqual(r.clock(3).toTimeString().slice(0, 8), '00:00:11');
  assert.ok(r.ann.some((a) => a.t === 2 && a.text === 'Pausa 10 s'));
});

test('places .LBK marks inside the right segment', () => {
  const r = core.parseEMSA(makePLG(), {
    hor: '000000|100500\r\n000002|100600\r\n',
    lbk: makeLBK([['10:05:01', 'Freq. Foto: 05,0 Hz'], ['10:06:01', 'Freq. Foto: 10,0 Hz']]),
  });
  const marks = r.ann.filter((a) => a.text.startsWith('Freq.'));
  assert.deepStrictEqual(marks.map((a) => a.t), [1, 3]);
});

test('works without .HOR and asks for the full folder', () => {
  const r = core.parseEMSA(makePLG());
  assert.strictEqual(r.start.getHours(), 10);
  assert.strictEqual(r.start.getMinutes(), 0);
  assert.match(r.note, /\.HOR/);
});
