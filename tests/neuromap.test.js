// Tests for the Neuromap reader (.EX0…EXn segments, .evt, .fas) and its .exp export (a zip),
// using synthetic files built in memory. No real exam data is used or stored.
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
const K = 500 / 8191; // µV per count
const HDR = 92;
// OLE date (days since 1899-12-30) for a local wall-clock time, as the Neuromap writes it
const ole = (d) => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - Date.UTC(1899, 11, 30)) / 864e5;

// One .EXn file: 92-byte header, then 1-s blocks of [float64 time, 4 zero bytes, "001", 1 byte] + 256 frames of `fr` bytes
// (26 int16 channels, then zero padding: 64 bytes in the classic Neuromap, 112 in the Neuromap 40i).
// Channel c carries the constant value (c+1)*100 + seg counts; `starts` are the wall-clock times of each block.
function exFile(starts, seg, fr = 64) {
  const bs = 16 + FS * fr;
  const b = Buffer.alloc(HDR + starts.length * bs);
  b.write('Paciente Teste\0', 4, 'latin1');
  b.write('01021990\0Feminino\0', 40, 'latin1');
  starts.forEach((t, k) => {
    const o = HDR + k * bs;
    b.writeDoubleLE(ole(t), o);
    b.write('001', o + 12, 'latin1');
    b[o + 15] = 3;
    for (let f = 0; f < FS; f++) for (let c = 0; c < 26; c++) b.writeInt16LE((c + 1) * 100 + seg, o + 16 + f * fr + 2 * c);
  });
  return b;
}
const secs = (t0, n) => Array.from({ length: n }, (_, k) => new Date(t0.getTime() + k * 1000));
const pstr = (s) => Buffer.concat([Buffer.from([Buffer.byteLength(s, 'latin1')]), Buffer.from(s, 'latin1')]);
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };

// .evt record: [10] date, [8] time, [n] file, uint32 seconds, uint32, [n] text, uint16
function evt(rows) {
  return Buffer.concat([u16(0x8002), ...rows.flatMap(([date, time, file, sec, text]) => [pstr(date), pstr(time), pstr(file), u32(sec), u32(0), pstr(text), u16(0)])]);
}
// .fas record: [n] phase, [n] file, uint16 end (s, within the file)
function fas(rows) {
  return Buffer.concat([u16(rows.length), ...rows.flatMap(([name, file, end]) => [pstr(name), pstr(file), u16(end)])]);
}

// Stored (method 0) zip with UTF-8 names. `skew` adds a constant to every offset in the central directory,
// as the Neuromap export does (1024 bytes in the sample); `prefix` mimics its leading "PK\x07\x08" marker.
function zip(entries, { skew = 0, prefix = Buffer.alloc(0) } = {}) {
  const parts = [prefix]; const cd = []; let off = prefix.length;
  for (const [name, data] of entries) {
    const n = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off + skew, 42);
    cd.push(ch, n); parts.push(lh, n, data); off += 30 + n.length + data.length;
  }
  const cdb = Buffer.concat(cd);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10);
  e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off + skew, 16);
  return Buffer.concat([...parts, cdb, e]);
}

const D = 'NeuromapEQSA260/EXAMES/Paciente Teste';
const T0 = new Date(2026, 11, 4, 8, 0, 0);
// EX0: 10 s from 08:00:00; EX1: 6 s from 08:00:30 (20 s pause); EX2: 4 s from 08:01:00, with a 7 s gap inside after 2 s
const ex0 = exFile(secs(T0, 10), 0);
const ex1 = exFile(secs(new Date(2026, 11, 4, 8, 0, 30), 6), 1);
const ex2 = exFile([...secs(new Date(2026, 11, 4, 8, 1, 0), 2), ...secs(new Date(2026, 11, 4, 8, 1, 9), 2)], 2);
const evtBuf = evt([
  // the wall-clock time wins: this one names .EX1 but happened 8 s into .EX0, as in the real sample
  ['04/12/2026', '08:00:08', 'Paciente Teste.EX1', 8, 'SONO'],
  ['04/12/2026', '08:00:33', 'Paciente Teste.EX1', 3, 'TOSSE'],
]);
const fasBuf = fas([['Vigilia', 'Paciente Teste.EX0', 10], ['Hiperpneia', 'Paciente Teste.EX1', 6], ['Foto', 'Paciente Teste.EX2', 4]]);
const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);

test('several .EXn files become one recording, in time order, with pauses between them', () => {
  const r = C.parseEX0([{ name: 'Paciente Teste.EX2', buf: ab(ex2) }, { name: 'Paciente Teste.EX0', buf: ab(ex0) }, { name: 'Paciente Teste.EX1', buf: ab(ex1) }], { evt: ab(evtBuf), fas: ab(fasBuf) });
  assert.strictEqual(r.dur, 20);
  assert.strictEqual(r.parts, 3);
  assert.strictEqual(r.signals.length, 25); // DC channel left out
  const fp1 = r.signals.find((s) => s.label === 'Fp1').data;
  assert.ok(Math.abs(fp1[0] - 100 * K) < 1e-4);
  assert.ok(Math.abs(fp1[10 * FS] - 101 * K) < 1e-4);
  assert.ok(Math.abs(fp1[16 * FS] - 102 * K) < 1e-4);
  const at = (text) => r.ann.find((a) => a.text === text);
  assert.strictEqual(at('Pausa 20 s').t, 10);
  assert.strictEqual(at('Pausa 24 s').t, 16);
  assert.strictEqual(at('Pausa 7 s').t, 18);
  assert.strictEqual(at('Fase: Vigilia').t, 0);
  assert.strictEqual(at('Fase: Hiperpneia').t, 10);
  assert.strictEqual(at('Fase: Foto').t, 16);
  assert.strictEqual(at('SONO').t, 8);
  assert.strictEqual(at('TOSSE').t, 13);
  assert.strictEqual(r.clock(10).getMinutes() * 60 + r.clock(10).getSeconds(), 30);
  assert.strictEqual(r.clock(18.5).getSeconds(), 9.5 | 0);
  assert.strictEqual(r.name, 'Paciente Teste');
  assert.strictEqual(r.hsex, 'Feminino');
  assert.strictEqual(r.hbirth, '01/02/1990');
});

test('a Neuromap 40i file (112-byte frames) opens with the same channels and rate', () => {
  const r = C.parseEX0(ab(exFile(secs(T0, 5), 7, 112)));
  assert.strictEqual(r.dur, 5);
  assert.strictEqual(r.signals[0].fs, 256);
  assert.strictEqual(r.warn, '');
  const o2 = r.signals.find((s) => s.label === 'O2').data;
  assert.ok(Math.abs(o2[3 * FS + 7] - (16 * 100 + 7) * K) < 1e-4);
});

test('a pause right after the first second does not change the sampling rate', () => {
  // Real exam (12/2026): 1 s at 09:23:18, then the recording resumed 88 s later. The rate used to come from the
  // first two blocks only, giving 3 Hz and flat lines on every page.
  const r = C.parseEX0(ab(exFile([T0, ...secs(new Date(T0.getTime() + 89000), 6)], 0)));
  assert.strictEqual(r.signals[0].fs, 256);
  assert.strictEqual(r.dur, 7);
  assert.ok(r.ann.some((a) => a.text === 'Pausa 88 s' && a.t === 1));
});

test('a single .EX0 still opens on its own (phases and events of missing files are left out)', () => {
  const r = C.parseEX0(ab(ex0), { evt: ab(evtBuf), fas: ab(fasBuf) });
  assert.strictEqual(r.dur, 10);
  assert.deepStrictEqual(r.ann.map((a) => a.text), ['Fase: Vigilia', 'SONO']);
});

test('the .exp export is read as a zip, fixing the skewed offsets, and keeps only the exam files', async () => {
  const z = zip([
    [D + '.evt', evtBuf], [D + '.EX0', ex0], [D + '.EX1', ex1], [D + '.EX10', ex2], [D + '.fas', fasBuf],
    [D + '.xml', Buffer.from('<Ficha><Paciente><Nome>Paciente Teste</Nome></Paciente></Ficha>')],
    [D + '.TXT', Buffer.from('Nome: x')], ['NeuromapEQSA260/EXAMES/Readme.log', Buffer.from('log')],
  ], { skew: 1024, prefix: Buffer.from([0x50, 0x4b, 0x07, 0x08]) });
  const files = await C.readEXP(new File([z], 'NRTEXAME04122026093341.exp'));
  assert.deepStrictEqual(files.map((f) => f.name), ['Paciente Teste.evt', 'Paciente Teste.EX0', 'Paciente Teste.EX1', 'Paciente Teste.EX10', 'Paciente Teste.fas', 'Paciente Teste.xml']);
  assert.deepStrictEqual(Buffer.from(await files[1].arrayBuffer()), ex0);
});

test('a plain zip (no skew) also works, and a zip without exam files is refused', async () => {
  const ok = await C.readEXP(new File([zip([[D + '.EX0', ex0]])], 'a.exp'));
  assert.strictEqual(ok.length, 1);
  await assert.rejects(C.readEXP(new File([zip([['Readme.log', Buffer.from('x')]])], 'b.exp')), /não tem arquivos de exame/);
  await assert.rejects(C.readEXP(new File([Buffer.from('not a zip at all, just text')], 'c.exp')), /não é um zip válido/);
});
