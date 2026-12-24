// Tests for the Neurosoft .nspack reader using synthetic files built in memory:
// a zip (plain and Zip64) holding a hand-built SQLite database, .NET BinaryFormatter (MS-NRBF)
// streams and float32 .nscurve channels. No real exam data is used or stored.
// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function loadCore() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const core = scripts.find((s) => s.includes('/* ===== CORE'));
  const mod = { exports: {} };
  new Function('module', core)(mod);
  return mod.exports;
}
const C = loadCore();

const GUID = '00000000-1111-2222-3333-444444444444';
const FS = 100;
const SECONDS = 4;
const N = FS * SECONDS;

// ---------- MS-NRBF writer (just the record types the Neurosoft files use) ----------
class Nrbf {
  constructor() { this.parts = []; this.id = 1; this.classes = new Map(); }
  u8(v) { this.parts.push(Buffer.from([v])); }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32LE(v); this.parts.push(b); }
  str(s) {
    const d = Buffer.from(s, 'utf8'); const len = [];
    let n = d.length; do { let b = n & 127; n >>= 7; if (n) b |= 128; len.push(b); } while (n);
    this.parts.push(Buffer.from(len), d);
  }
  header() { this.u8(0); this.i32(1); this.i32(-1); this.i32(1); this.i32(0); this.u8(12); this.i32(2); this.str('NeuroSoft.Test, Version=1.0.0.0'); }
  end() { this.u8(11); return Buffer.concat(this.parts); }
  // obj = { $: className, field: value }; numbers -> Int32 (or Double when `dbl`), booleans, bigint -> Int64,
  // strings -> BinaryObjectString, arrays -> ArraySingleObject, objects -> nested classes, null -> ObjectNull.
  value(v) {
    if (v === null || v === undefined) { this.u8(10); return; }
    if (typeof v === 'string') { this.u8(6); this.i32(this.id++); this.str(v); return; }
    if (Array.isArray(v)) {
      this.u8(16); this.i32(this.id++); this.i32(v.length);
      let nulls = 0;
      const flush = () => { if (nulls) { this.u8(13); this.u8(nulls); nulls = 0; } };
      for (const x of v) { if (x === null) { nulls++; continue; } flush(); this.value(x); }
      flush();
      return;
    }
    this.object(v);
  }
  object(o) {
    const keys = Object.keys(o).filter((k) => k !== '$' && k !== 'dbl');
    const kind = (k) => { const v = o[k]; if (typeof v === 'boolean') return [0, 1]; if (typeof v === 'bigint') return [0, 9]; if (typeof v === 'number') return [0, (o.dbl || []).includes(k) ? 6 : 8]; return [typeof v === 'string' ? 1 : 2, null]; };
    const sig = o.$ + ':' + keys.map((k) => kind(k).join('/')).join(',');
    const id = this.id++;
    if (this.classes.has(sig)) { this.u8(1); this.i32(id); this.i32(this.classes.get(sig)); }
    else {
      this.classes.set(sig, id);
      this.u8(5); this.i32(id); this.str(o.$); this.i32(keys.length); keys.forEach((k) => this.str(k));
      keys.forEach((k) => this.u8(kind(k)[0]));
      keys.forEach((k) => { const [bt, pt] = kind(k); if (bt === 0) this.u8(pt); });
      this.i32(2);
    }
    for (const k of keys) {
      const v = o[k], [bt, pt] = kind(k);
      if (bt !== 0) { this.value(v); continue; }
      if (pt === 1) this.u8(v ? 1 : 0);
      else if (pt === 8) this.i32(v);
      else if (pt === 6) { const b = Buffer.alloc(8); b.writeDoubleLE(v); this.parts.push(b); }
      else { const b = Buffer.alloc(8); b.writeBigInt64LE(v); this.parts.push(b); }
    }
  }
}
const stream = (o) => { const w = new Nrbf(); w.header(); w.object(o); return w.end(); };

// .NET DateTime data (local kind) for a wall-clock time.
const netTime = (y, mo, d, h, mi, s) => {
  const ticks = BigInt(Date.UTC(y, mo - 1, d, h, mi, s)) * 10000n + 621355968000000000n;
  return BigInt.asIntN(64, ticks | (2n << 62n));
};

const enumV = (name, v) => ({ $: name, value__: v });
const el = (name) => ({ $: 'NeuroSoft.EEG.EEGMontageMaker.Electrod', name, title: name });
const link = (a, p) => ({ $: 'NeuroSoft.EEG.EEGMontageMaker.MontageLink', activeElectrod: el(a), passiveElectrod: el(p), polyChannel: null, newName: null });
const polyLink = (name, newName) => ({ $: 'NeuroSoft.EEG.EEGMontageMaker.MontageLink', activeElectrod: el('+'), passiveElectrod: el('-'), polyChannel: { $: 'NeuroSoft.EEG.EEGMontageMaker.PolyChannel', name }, newName });
const point = (time, type, name, extra = {}) => ({ $: 'NeuroSoft.EEGPlugIn.CurvePointWithTime', time, type: enumV('NeuroSoft.Common.CurvePointType', type), name, systemTime: extra.sys ?? 0n, stimulationFrequency: extra.f ?? 0, dbl: ['time', 'stimulationFrequency'] });

// Channels: [label, curve type, passive electrode in the recording montage, signal(i) in volts]
const sine = (amp, hz, ph = 0) => (i) => amp * 1e-6 * Math.sin(2 * Math.PI * hz * i / FS + ph);
const LEFT = sine(30, 10), RIGHT = sine(20, 7), FZ = sine(15, 5), CZ = sine(25, 3), EAR = sine(8, 2, 1);
function channels(single) {
  if (single) return [['FP1', 6, 'A1', LEFT], ['FP2', 6, 'A1', RIGHT], ['A2', 6, 'A1', EAR]];
  return [
    ['FP1', 6, 'A1', LEFT], ['FZ', 6, 'A1', FZ], ['A1', 6, 'A2', EAR], ['FP2', 6, 'A2', RIGHT], ['CZ', 6, 'A2', CZ],
    ['OZ', 6, 'A2', (i) => -7.4e-6 + (i % 2) * 1e-7], // electrode not connected: flat
    ['E1', 1, null, sine(500, 1)], ['E2', 1, null, () => 0], ['Temperature', 0, null, sine(100, 1)],
  ];
}

function buildEntries({ single = false, pause = false, noStart = false } = {}) {
  const ch = channels(single);
  const links = ch.filter((c) => c[1] === 6).map((c) => link(c[0], c[2]));
  links.push(polyLink('E1', 'ECG'), polyLink('E2', null));
  const ids = ch.map((_, k) => 12 + k);
  const data = {
    $: 'NeuroSoft.EEGPlugIn.EEGCheckupData', id: 5, ItemNames: 'NeuroSoft.Curves.CurveSet.6', SeparateItems: 'False',
    eegCurves: 'NeuroSoft.Curves.CurveSet.6',
    registrationMontage: { $: 'NeuroSoft.EEG.EEGMontageMaker.MontageHead', links: { $: 'NeuroSoft.Common.SerializedList`1', ListItems: [...links, null, null] } },
  };
  const pts = [
    point(0, 15004, 'Ajustar montagem Monopolar 21'),
    point(0, 1009, 'Medição de impedância'),
    point(0, 998, 'Olhos fechados', { sys: netTime(2026, 5, 14, 9, 30, 0) }),
    point(0, 15001, 'Iniciar registro', { sys: netTime(2026, 5, 14, 9, 30, 0) }),
    point(0.4, 998, 'Olhos fechados'),
    point(0.8, 13001, null),
    point(2, 999, "Final do teste 'Olhos fechados'"),
    point(2, 998, 'Fotoestimulação'),
    point(2.2, 4, 'Estimulador por flash ambos, 50 ms, 6 Hz', { f: 6 }),
    point(2.3, 10001, null),
    point(3, 1, 'Sem estimulação'),
    point(3.5, 2, 'Marcador do paciente'),
  ];
  if (pause) {
    pts.push(point(3, 15002, 'Parar registro', { sys: netTime(2026, 5, 14, 9, 30, 3) }));
    pts.push(point(3, 15001, 'Iniciar registro', { sys: netTime(2026, 5, 14, 9, 31, 0) }));
  }
  pts.push(point(SECONDS, 999, "Final do teste 'Fotoestimulação'"));
  if (noStart) pts.splice(0, pts.length, ...pts.filter((q) => q.type.value__ !== 15001));
  const set = { $: 'NeuroSoft.Curves.CurveSet', id: 6, ItemNames: ids.map((i) => `NeuroSoft.EEGPlugIn.DBStreamCurve.${i}`).join(';'), points: { $: 'NeuroSoft.Common.CurvePoints', ListItems: pts } };
  const curves = ch.map(([label, type], k) => {
    const c = { $: 'NeuroSoft.EEGPlugIn.DBStreamCurve', id: ids[k], Properties: { $: 'NeuroSoft.Curves.CurveProperties', Inverse: true, Text: label }, units: enumV('NeuroSoft.Common.CurveUnits', 1), frequency: FS, dataLength: BigInt(N), dbl: ['frequency'] };
    if (type) c.type = enumV('NeuroSoft.Common.CurveType', type); else c.type = null;
    return c;
  });
  const ent = {};
  ent[`NSData/${GUID}_NeuroSoft.EEGPlugIn.EEGCheckupData.5`] = Buffer.concat([stream(data), stream(set), ...curves.map(stream)]);
  ch.forEach(([, , , f], k) => {
    const b = Buffer.alloc(N * 4); for (let i = 0; i < N; i++) b.writeFloatLE(f(i), i * 4);
    ent[`NSData/${GUID}_NeuroSoft.EEGPlugIn.DBStreamCurve.${ids[k]}.nscurve`] = b;
  });
  ent['Neurosoft.DB'] = sqliteDB();
  ent[`NSData/${GUID}_NeuroSoft.EEGPlugIn.EEGCheckupSettings.4`] = Buffer.from('not needed');
  return ent;
}

// ---------- minimal SQLite writer: one leaf page per table ----------
function varint(v) {
  const out = []; const s = [];
  do { s.unshift(v & 127); v = Math.floor(v / 128); } while (v > 0);
  s.forEach((b, i) => out.push(i < s.length - 1 ? b | 128 : b));
  return Buffer.from(out);
}
function record(vals) {
  const types = [], bodies = [];
  for (const v of vals) {
    if (v === null) { types.push(0); bodies.push(Buffer.alloc(0)); }
    else if (typeof v === 'number' && Number.isInteger(v)) { types.push(6); const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(v)); bodies.push(b); }
    else if (typeof v === 'number') { types.push(7); const b = Buffer.alloc(8); b.writeDoubleBE(v); bodies.push(b); }
    else { const b = Buffer.from(v, 'utf8'); types.push(13 + 2 * b.length); bodies.push(b); }
  }
  const th = Buffer.concat(types.map(varint));
  let hs = th.length + 1; if (varint(hs).length > 1) hs++;
  return Buffer.concat([varint(hs), th, ...bodies]);
}
function sqliteDB() {
  const PS = 1024;
  const tables = [
    ['Patients', 'CREATE TABLE Patients (Id  integer primary key autoincrement, Trashbin INTEGER, FirstName TEXT, MiddleName TEXT, LastName TEXT, Sex INTEGER, Birthday TEXT, constraint FK_1 foreign key (Id) references X)',
      [[1, [null, 0, 'Maria', 'Teste', 'Sintética', 2, '1980-03-09 00:00:00Z']]]],
    ['Exams', 'CREATE TABLE Exams (Id  integer primary key autoincrement, Trashbin INTEGER, TimeZoneOffset INTEGER, ExamDate TEXT, PatientId INTEGER not null)',
      [[1, [null, 0, -108000000000, '2026-05-14 12:00:00Z', 1]]]],
  ];
  const pages = [Buffer.alloc(PS), ...tables.map(() => Buffer.alloc(PS))];
  const leaf = (pg, hdr, rows) => {
    pg[hdr] = 13; pg.writeUInt16BE(rows.length, hdr + 3);
    let end = PS;
    rows.forEach(([rowid, vals], i) => {
      const rec = record(vals); const cell = Buffer.concat([varint(rec.length), varint(rowid), rec]);
      end -= cell.length; cell.copy(pg, end); pg.writeUInt16BE(end, hdr + 8 + 2 * i);
    });
    pg.writeUInt16BE(end, hdr + 5);
  };
  const p1 = pages[0];
  p1.write('SQLite format 3\0', 0, 'latin1'); p1.writeUInt16BE(PS, 16); p1[18] = 1; p1[19] = 1; p1[21] = 64; p1[22] = 32; p1[23] = 32;
  p1.writeUInt32BE(pages.length, 28); p1.writeUInt32BE(4, 44); p1.writeUInt32BE(1, 56);
  leaf(p1, 100, tables.map(([name, sql], i) => [i + 1, ['table', name, name, i + 2, sql]]));
  tables.forEach(([, , rows], i) => leaf(pages[i + 1], 0, rows));
  return Buffer.concat(pages);
}

// ---------- zip writer (deflate, optional Zip64 records) ----------
function zip(ent, { zip64 = false, store = false } = {}) {
  const loc = [], cen = []; let off = 0;
  for (const [name, data] of Object.entries(ent)) {
    const comp = store ? data : zlib.deflateRawSync(data), nm = Buffer.from(name, 'utf8'), meth = store ? 0 : 8;
    const x64 = zip64 ? (() => { const b = Buffer.alloc(20); b.writeUInt16LE(1, 0); b.writeUInt16LE(16, 2); b.writeBigUInt64LE(BigInt(data.length), 4); b.writeBigUInt64LE(BigInt(comp.length), 12); return b; })() : Buffer.alloc(0);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(45, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(meth, 8);
    lh.writeUInt32LE(zip64 ? 0xffffffff : comp.length, 18); lh.writeUInt32LE(zip64 ? 0xffffffff : data.length, 22); lh.writeUInt16LE(nm.length, 26); lh.writeUInt16LE(x64.length, 28);
    loc.push(lh, nm, x64, comp);
    const cx = zip64 ? (() => { const b = Buffer.alloc(28); b.writeUInt16LE(1, 0); b.writeUInt16LE(24, 2); b.writeBigUInt64LE(BigInt(data.length), 4); b.writeBigUInt64LE(BigInt(comp.length), 12); b.writeBigUInt64LE(BigInt(off), 20); return b; })() : Buffer.alloc(0);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(45, 4); ch.writeUInt16LE(45, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(meth, 10);
    ch.writeUInt32LE(zip64 ? 0xffffffff : comp.length, 20); ch.writeUInt32LE(zip64 ? 0xffffffff : data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt16LE(cx.length, 30);
    ch.writeUInt32LE(zip64 ? 0xffffffff : off, 42);
    cen.push(ch, nm, cx);
    off += 30 + nm.length + x64.length + comp.length;
  }
  const cd = Buffer.concat(cen), n = Object.keys(ent).length, tail = [];
  if (zip64) {
    const z = Buffer.alloc(56); z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE(45, 12); z.writeUInt16LE(45, 14);
    z.writeBigUInt64LE(BigInt(n), 24); z.writeBigUInt64LE(BigInt(n), 32); z.writeBigUInt64LE(BigInt(cd.length), 40); z.writeBigUInt64LE(BigInt(off), 48);
    const l = Buffer.alloc(20); l.writeUInt32LE(0x07064b50, 0); l.writeBigUInt64LE(BigInt(off + cd.length), 8); l.writeUInt32LE(1, 16);
    tail.push(z, l);
  }
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(zip64 ? 0xffff : n, 8); e.writeUInt16LE(zip64 ? 0xffff : n, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(zip64 ? 0xffffffff : off, 16);
  const all = Buffer.concat([...loc, cd, ...tail, e]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}

const close = (a, b, tol = 1e-3) => Math.abs(a - b) < tol;
const sig = (r, l) => r.signals.find((s) => s.label === l);

test('reads a Zip64 .nspack: channels, linked-ear reference, events, time and patient', async () => {
  const r = await C.readNSPack(zip(buildEntries(), { zip64: true }));
  assert.strictEqual(r.src, 'Neurosoft');
  assert.deepStrictEqual(r.signals.map((s) => s.label), ['FP1', 'FZ', 'A1', 'A2', 'FP2', 'CZ', 'ECG']);
  assert.ok(r.signals.every((s) => s.fs === FS && s.data.length === N));
  assert.strictEqual(r.dur, SECONDS);
  assert.strictEqual(r.reref, 'A1+A2');
  assert.match(r.note, /Oz/);
  assert.strictEqual(r.warn, '');
  // Every derivation the recording montage stored comes back exactly (in µV, same sign).
  const raw = (f, i) => f(i) * 1e6;
  for (const i of [0, 7, 133, 399]) {
    assert.ok(close(sig(r, 'FP1').data[i] - sig(r, 'A1').data[i], raw(LEFT, i)));
    assert.ok(close(sig(r, 'FZ').data[i] - sig(r, 'A1').data[i], raw(FZ, i)));
    assert.ok(close(sig(r, 'FP2').data[i] - sig(r, 'A2').data[i], raw(RIGHT, i)));
    assert.ok(close(sig(r, 'CZ').data[i] - sig(r, 'A2').data[i], raw(CZ, i)));
    assert.ok(close(sig(r, 'A1').data[i] - sig(r, 'A2').data[i], raw(EAR, i)));
    assert.ok(close(sig(r, 'A1').data[i] + sig(r, 'A2').data[i], 0));
    // Cross-side derivation: Fz - Cz = (Fz-A1) - (Cz-A2) + (A1-A2)
    assert.ok(close(sig(r, 'FZ').data[i] - sig(r, 'CZ').data[i], raw(FZ, i) - raw(CZ, i) + raw(EAR, i)));
    assert.ok(close(sig(r, 'ECG').data[i], 500 * Math.sin(2 * Math.PI * i / FS)));
  }
  const m = C.buildMontage(r, 'Montagem 2A');
  const fp2 = m.find((c) => c.label === 'Fp2-A2');
  assert.ok(close(C.derive(r, fp2, 10, 11)[0], raw(RIGHT, 10)));
  assert.deepStrictEqual(r.ann.map((a) => [a.t, a.text]), [
    [0, 'Olhos fechados'], [2, 'Fotoestimulação'], [2.2, 'Foto 6 Hz'], [3.5, 'Marcador do paciente'], [4, 'Fim: Fotoestimulação'],
  ]);
  const st = r.start;
  assert.deepStrictEqual([st.getFullYear(), st.getMonth() + 1, st.getDate(), st.getHours(), st.getMinutes(), st.getSeconds()], [2026, 5, 14, 9, 30, 0]);
  assert.strictEqual(r.clock(2).getSeconds(), 2);
  assert.strictEqual(r.name, 'Sintética Maria Teste');
  assert.strictEqual(r.hsex, 'Feminino');
  assert.strictEqual(r.hbirth, '09/03/1980');
});

test('reads a plain zip with stored entries', async () => {
  const r = await C.readNSPack(zip(buildEntries(), { store: true }));
  assert.strictEqual(r.signals.length, 7);
});

test('a restart after "Parar registro" becomes a pause', async () => {
  const r = await C.readNSPack(zip(buildEntries({ pause: true })));
  assert.ok(r.ann.some((a) => a.t === 3 && a.text === 'Pausa 57 s'));
  assert.strictEqual(r.clock(3).getMinutes(), 31);
  assert.strictEqual(r.clock(3.5).getSeconds(), 0);
});

test('a single-reference recording is kept as stored', async () => {
  const r = await C.readNSPack(zip(buildEntries({ single: true })));
  assert.strictEqual(r.reref, '');
  assert.ok(close(sig(r, 'FP2').data[5], RIGHT(5) * 1e6));
  assert.ok(close(sig(r, 'A2').data[5], EAR(5) * 1e6));
});

test('falls back to the exam date in Neurosoft.DB without "Iniciar registro"', async () => {
  const r = await C.readNSPack(zip(buildEntries({ noStart: true })));
  // ExamDate 12:00 UTC with TimeZoneOffset -3 h (in 100 ns ticks) -> 09:00 on the acquisition PC
  assert.deepStrictEqual([r.start.getDate(), r.start.getHours(), r.start.getMinutes()], [14, 9, 0]);
});

// ---------- software 2.0.29: 50 channels described (all type 6, against "R"), 31 with samples ----------
const NAMES29 = [...'FP1 FP2 F3 F4 C3 C4 P3 P4 O1 O2 F7 F8 T3 T4 T5 T6 FPZ FZ CZ PZ OZ ECG A1 A2'.split(' '), '', '', 'DC1', 'DC2', 'PG', '', '',
  '', ...Array.from({ length: 11 }, (_, i) => 'X' + (i + 1)), '', 'E1', 'E2', 'E3', 'E4', '', 'PPG'];
const AMP31 = 'FP1 F3 C3 P3 O1 F7 T3 T5 FZ PZ A1 FP2 F4 C4 P4 O2 F8 T4 T6 FPZ CZ OZ E1 E2 E3 E4'.split(' ');
const XY = { FP1: [-.3, .95], FP2: [.3, .95], F7: [-.8, .6], F3: [-.5, .6], FZ: [0, .6], F4: [.5, .6], F8: [.8, .6], T3: [-1, 0], C3: [-.6, 0], CZ: [0, 0], C4: [.6, 0], T4: [1, 0], T5: [-.8, -.6], P3: [-.5, -.6], PZ: [0, -.6], P4: [.5, -.6], T6: [.8, -.6], O1: [-.3, -.95], O2: [.3, -.95] };
// Synthetic scalp signal: 12 rhythms at different places, each fading with distance, so neighbors look alike.
const SRC = Array.from({ length: 12 }, (_, i) => ({ x: Math.cos(i * 2.4) * Math.sqrt((i + .5) / 12), y: Math.sin(i * 2.4) * Math.sqrt((i + .5) / 12), hz: 5 + i * .77, ph: i }));
const scalp = (l) => (i) => !XY[l] ? 0 : SRC.reduce((s, q) => s + 2e-5 * Math.exp(-((XY[l][0] - q.x) ** 2 + (XY[l][1] - q.y) ** 2) / .3) * Math.sin(2 * Math.PI * q.hz * i / FS + q.ph), 0);
function entries29(order) {
  const g = '99999999-1111-2222-3333-444444444444', ids = NAMES29.map((_, k) => 12 + k);
  const links = NAMES29.filter((n) => n && !/^(ECG|DC|PG|E\d|PPG)/.test(n)).map((n) => link(n, 'R'));
  links.push(polyLink('E1', 'ECG'));
  const data = { $: 'NeuroSoft.EEGPlugIn.EEGCheckupData', id: 5, eegCurves: 'NeuroSoft.Curves.CurveSet.6', registrationMontage: { $: 'NeuroSoft.EEG.EEGMontageMaker.MontageHead', links: { $: 'NeuroSoft.Common.SerializedList`1', ListItems: links } } };
  const set = { $: 'NeuroSoft.Curves.CurveSet', id: 6, ItemNames: ids.map((i) => `NeuroSoft.EEGPlugIn.DBStreamCurve.${i}`).join(';'), points: { $: 'NeuroSoft.Common.CurvePoints', ListItems: [] } };
  const curves = NAMES29.map((label, k) => ({ $: 'NeuroSoft.EEGPlugIn.DBStreamCurve', id: ids[k], Properties: { $: 'NeuroSoft.Curves.CurveProperties', Inverse: true, Text: label }, units: enumV('NeuroSoft.Common.CurveUnits', 1), type: enumV('NeuroSoft.Common.CurveType', k === 49 ? 13 : 6), hardwareChannel: k, frequency: FS, dataLength: BigInt(k < 31 ? N : 0), dbl: ['frequency'] }));
  const ent = { 'Neurosoft.DB': sqliteDB(), [`NSData/${g}_NeuroSoft.EEGPlugIn.EEGCheckupData.5`]: Buffer.concat([stream(data), stream(set), ...curves.map(stream)]) };
  NAMES29.forEach((_, k) => {
    const l = order[k], f = l === 'A1' ? EAR : l === 'E1' || l === 'ECG' ? sine(500, 1) : l === 'OZ' ? (i) => (i === 3 ? 9e-6 : 0) : scalp(l);
    const b = Buffer.alloc(k < 31 ? N * 4 : 0); for (let i = 0; i < b.length / 4; i++) b.writeFloatLE(f(i), i * 4);
    ent[`NSData/${g}_NeuroSoft.EEGPlugIn.DBStreamCurve.${ids[k]}.nscurve`] = b;
  });
  return ent;
}

test('software 2.0.29 with the 31-channel amplifier: names follow the amplifier order', async () => {
  const r = await C.readNSPack(zip(entries29(AMP31)));
  assert.match(r.warn, /corrigidos pela ordem do aparelho/);
  assert.strictEqual(r.reref, 'A1+A2');
  assert.deepStrictEqual(r.signals.map((s) => s.label), 'FP1 F3 C3 P3 O1 F7 T3 T5 FZ PZ A1 A2 FP2 F4 C4 P4 O2 F8 T4 T6 CZ ECG'.split(' '));
  assert.deepStrictEqual(r.flat, ['FPZ', 'OZ']); // OZ has one isolated glitch above 5 µV
  for (const i of [5, 210]) {
    for (const l of ['F3', 'O1', 'FZ']) assert.ok(close(sig(r, l).data[i] - sig(r, 'A1').data[i], scalp(l)(i) * 1e6, 1e-2), l);
    for (const l of ['F4', 'O2', 'CZ']) assert.ok(close(sig(r, l).data[i] - sig(r, 'A2').data[i], scalp(l)(i) * 1e6, 1e-2), l);
  }
  assert.ok(close(sig(r, 'ECG').data[25], 500));
});

test('same description, but the signal agrees with the stored names: names are kept', async () => {
  const r = await C.readNSPack(zip(entries29(NAMES29)));
  assert.strictEqual(r.warn, '');
  assert.ok(close(sig(r, 'F4').data[7], scalp('F4')(7) * 1e6, 1e-2));
  assert.ok(sig(r, 'ECG'));
  assert.ok(!r.signals.some((s) => /^(DC|PG|X)/.test(s.label)) && !r.flat.some((l) => /^X/.test(l)));
});

test('same description, but the signal cannot tell the order: names are kept, with a warning', async () => {
  const r = await C.readNSPack(zip(entries29(NAMES29.map((n) => (n === 'FP1' ? n : '')))));
  assert.match(r.warn, /podem não corresponder/);
});

test('opens the unzipped folder (files by bare name)', () => {
  const ent = buildEntries();
  const flat = {};
  for (const [n, b] of Object.entries(ent)) if (C.nsWant(n)) flat[n.replace(/^.*\//, '')] = new Uint8Array(b);
  assert.ok(!Object.keys(flat).some((n) => /Settings/.test(n)));
  const r = C.parseNeurosoft(flat);
  assert.strictEqual(r.signals.length, 7);
  assert.strictEqual(r.name, 'Sintética Maria Teste');
});

test('decodes .NET local date data', () => {
  const ms = C.nsWall(netTime(2026, 11, 18, 9, 1, 20));
  const d = new Date(ms);
  assert.deepStrictEqual([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()], [2026, 11, 18, 9, 1, 20]);
});

test('reads tables written by the real SQLite engine, with overflow pages', { skip: !(() => { try { require('node:sqlite'); return true; } catch { return false; } })() }, () => {
  const { DatabaseSync } = require('node:sqlite');
  const os = require('node:os');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ns-')), 't.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE Patients (Id integer primary key autoincrement, LastName TEXT, Sex INTEGER, W REAL)');
  const ins = db.prepare('INSERT INTO Patients (LastName, Sex, W) VALUES (?, ?, ?)');
  for (let i = 0; i < 500; i++) ins.run(`Nome ${i} ção ` + 'x'.repeat(i === 250 ? 9000 : 3), i % 3, i / 2);
  db.close();
  const rows = C.sqlRows(new Uint8Array(fs.readFileSync(file)), 'Patients');
  assert.strictEqual(rows.length, 500);
  rows.forEach((o, i) => {
    assert.strictEqual(o.Id, i + 1);
    assert.strictEqual(o.LastName, `Nome ${i} ção ` + 'x'.repeat(i === 250 ? 9000 : 3));
    assert.strictEqual(o.Sex, i % 3);
    assert.strictEqual(o.W, i / 2);
  });
});
