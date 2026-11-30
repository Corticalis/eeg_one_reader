// Tests for the Natus NeuroWorks / XLTEK reader using synthetic files built in memory.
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

const ab = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
const UV = 8711 / (2 ** 21 - 0.5);

// 352-byte generic header shared by all NeuroWorks files. `kind` is the first GUID byte
// (0x90 .eeg, 0x91 .erd, 0x92 .etc, 0x93 .ent); .stc and .snc use other GUIDs.
function generic(kind, schema, { guid } = {}) {
  const h = Buffer.alloc(352);
  if (guid) Buffer.from(guid, 'hex').copy(h, 0);
  else {
    Buffer.from('00070bca95d7d011af3200a0245b54a5', 'hex').copy(h, 0);
    h[0] = kind;
  }
  h.writeUInt16LE(schema, 16);
  h.writeUInt16LE(1, 18);
  h.writeInt32LE(1700000000, 20);
  h.write('DOE', 32, 'latin1');
  h.write('JANE', 112, 'latin1');
  return h;
}

// .erd with `n` channels; `shorted` channels are not stored. `samples` is a list of
// arrays with one raw value per stored channel. The encoder picks int8, int16 or
// absolute int32 per value, like the real files.
function makeERD({ n = 6, shorted = [3], fs = 256, headbox = 14, discard = 6, samples }) {
  const head = Buffer.alloc(8656);
  generic(0x91, 9).copy(head, 0);
  head.writeDoubleLE(fs, 352);
  head.writeInt32LE(n, 360);
  head.writeInt32LE(8, 364);
  for (let c = 0; c < n; c++) head.writeInt32LE(c, 368 + 4 * c);
  head.writeInt32LE(headbox, 4464);
  head.writeInt32LE(discard, 4556);
  for (let c = 0; c < n; c++) {
    head.writeInt16LE(shorted.includes(c) ? 1 : 0, 4560 + 2 * c);
    head.writeInt16LE(32767, 6608 + 2 * c);
  }
  const act = [...Array(n).keys()].filter((c) => !shorted.includes(c));
  const mb = (n + 7) >> 3;
  const parts = [];
  let prev = act.map(() => 0);
  samples.forEach((row, i) => {
    const mask = Buffer.alloc(mb, 0);
    for (let c = n; c < mb * 8; c++) mask[c >> 3] |= 1 << (c & 7); // unused bits are 1
    const deltas = [], abs = [];
    act.forEach((c, k) => {
      const d = row[k] - prev[k];
      if (i > 0 && d >= -128 && d <= 127) {
        const b = Buffer.alloc(1); b.writeInt8(d); deltas.push(b);
      } else {
        mask[c >> 3] |= 1 << (c & 7);
        const b = Buffer.alloc(2);
        if (i > 0 && d >= -32768 && d <= 32767 && d !== -1) b.writeInt16LE(d);
        else { b.writeInt16LE(-1); const a = Buffer.alloc(4); a.writeInt32LE(row[k]); abs.push(a); }
        deltas.push(b);
      }
    });
    parts.push(Buffer.from([0]), mask, ...deltas, ...abs);
    prev = row;
  });
  return Buffer.concat([head, ...parts]);
}

function makeETC(entries) {
  const b = Buffer.alloc(16 * entries.length);
  entries.forEach(([stamp, num, span], i) => {
    b.writeInt32LE(stamp, i * 16 + 4); b.writeInt32LE(num, i * 16 + 8); b.writeInt16LE(span, i * 16 + 12);
  });
  return Buffer.concat([generic(0x92, 3), b]);
}

function makeSTC(segs) {
  const head = Buffer.alloc(56);
  head.writeInt32LE(segs.length, 0);
  const recs = segs.map(([name, start, end, num, span]) => {
    const r = Buffer.alloc(272);
    r.write(name, 0, 'latin1');
    r.writeInt32LE(start, 256); r.writeInt32LE(end, 260); r.writeInt32LE(num, 264); r.writeInt32LE(span, 268);
    return r;
  });
  return Buffer.concat([generic(0, 1, { guid: '7812b7e94ba8594dbf8710728fb8bd9d' }), head, ...recs]);
}

function makeSNC(pairs) {
  const b = Buffer.alloc(12 * pairs.length);
  pairs.forEach(([stamp, ms], i) => {
    b.writeInt32LE(stamp, i * 12);
    b.writeBigInt64LE(BigInt(Math.round((ms + 11644473600000) * 1e4)), i * 12 + 4);
  });
  return Buffer.concat([generic(0, 1, { guid: 'd2a98660af60d311986000104b75c151' }), b]);
}

// .ent: each note is a binary prefix followed by a "key tree" text.
function makeENT(notes, chanNames) {
  const parts = [generic(0x93, 3)];
  notes.forEach(({ stamp, text, montage }, i) => {
    const data = i === 0 && chanNames
      ? `(.(."ChanNames", (${chanNames.map((c) => `"${c}"`).join(', ')})), (."Name", "Test"), (."Type", "Montage"))`
      : `(.(."CreationTime", 46331.5), (."Type", "${montage ? 'Montage' : 'Annotation'}"))`;
    const t = `(.(."ChannelName", ""), (."Comment", ""), (."Data", ${data}), (."GUID", "{0}"), (."Stamp", ${stamp}), (."Text", "${text}"), (."Type", "Annotation"))`;
    parts.push(Buffer.from([0x10, 0, 0, 0, 0xff, 0xff, 0xff, 0xff]), Buffer.from(t, 'latin1'), Buffer.alloc(4));
  });
  return Buffer.concat(parts);
}

function makeEEG() {
  const t = '(.(."Info", (.(."Admin", (.(."ID", "")))), (."Personal", (.(."BirthDate", 44899.000000000000000), (."Gender", "Female")))))';
  return Buffer.concat([generic(0x90, 3), Buffer.from([0xff, 0xff, 0xff, 0x9a, 0xa8, 0x03, 0x00]), Buffer.from(t, 'latin1')]);
}

const core = loadCore();
const NAMES = ['Fp1', 'F3', 'C3', 'OFF', 'O1', 'ECGL'];

// Raw values chosen to exercise int8, int16 and absolute int32 encodings.
const rows = [
  [100, -200, 0, 131071, 5],
  [101, -100, 1000, 131071, 4],
  [90, 30000, -5, 131070, 4],
  [90, 29999, -5, -400000, 4], // an 8-bit delta of -1 is a plain delta, not the absolute-value marker
];

test('detects NeuroWorks files by their GUID', () => {
  assert.ok(core.isNatus(new Uint8Array(makeERD({ samples: rows })), 0x91));
  assert.ok(!core.isNatus(new Uint8Array(makeERD({ samples: rows })), 0x90));
  assert.ok(!core.isNatus(new Uint8Array(Buffer.alloc(400))));
});

test('decodes delta-compressed samples and skips shorted channels', () => {
  const d = core.nxERD(ab(makeERD({ samples: rows })));
  assert.strictEqual(d.N, rows.length);
  assert.deepStrictEqual(d.act, [0, 1, 2, 4, 5]);
  assert.strictEqual(d.bad, 0);
  rows.forEach((row, i) => row.forEach((v, k) => assert.strictEqual(d.raw[k][i], v)));
});

test('builds the recording: names, scale, polarity, clock and notes', () => {
  const erd0 = makeERD({ samples: rows.slice(0, 1) });
  const erd1 = makeERD({ samples: rows.slice(1) });
  const t0 = Date.UTC(2026, 10, 5, 16, 42, 44);
  const r = core.parseNatus({
    erd: [{ name: 'EXAM_001.erd', buf: ab(erd1) }, { name: 'EXAM.erd', buf: ab(erd0) }],
    etc: { exam: ab(makeETC([[252, 0, 1]])), exam_001: ab(makeETC([[253, 0, 3]])) },
    stc: ab(makeSTC([['EXAM', 252, 252, 0, 1], ['EXAM_001', 253, 255, 1, 3]])),
    snc: ab(makeSNC([[2816, t0 + (2816 - 252) / 256 * 1000]])),
    ent: ab(makeENT([
      { stamp: 252, text: 'Montage:Double banana', montage: true },
      { stamp: 253, text: 'Start Recording' },
      { stamp: 254, text: 'Eyes closed' },
    ], NAMES)),
    eeg: ab(makeEEG()),
  });
  assert.strictEqual(r.src, 'Natus');
  assert.strictEqual(r.name, 'JANE DOE');
  assert.strictEqual(r.hsex, 'Feminino');
  assert.strictEqual(r.hbirth, '04/12/2022');
  assert.strictEqual(r.warn, '');
  assert.deepStrictEqual(r.signals.map((s) => s.label), ['Fp1', 'F3', 'C3', 'O1', 'ECGL']);
  assert.strictEqual(r.signals[0].fs, 256);
  assert.strictEqual(r.dur, 4 / 256);
  // segments are ordered by the .stc, not by the order the files were given
  assert.ok(Math.abs(r.signals[0].data[0] - -100 * UV * 64) < 1e-3);
  // F3 (stored channel 1), third sample: raw 30000 -> negative-up convention flips the sign
  assert.ok(Math.abs(r.signals[1].data[2] - -30000 * UV * 64) < 1e-2);
  assert.strictEqual(r.start.getTime(), t0);
  assert.ok(Math.abs(r.clock(2 / 256).getTime() - (t0 + 2 / 256 * 1000)) < 1);
  assert.deepStrictEqual(r.ann.map((a) => [a.t * 256, a.text]), [[1, 'Início da gravação'], [2, 'Eyes closed']]);
});

test('marks pauses found in the .etc index', () => {
  const r = core.parseNatus({
    erd: [{ name: 'a.erd', buf: ab(makeERD({ samples: rows })) }],
    etc: { a: ab(makeETC([[1000, 0, 2], [1000 + 2 + 256 * 5, 2, 2]])) },
  });
  assert.deepStrictEqual(r.ann, [{ t: 2 / 256, text: 'Pausa 5 s' }]);
  assert.match(r.warn, /snc/);
});

test('reports unsupported variants clearly', () => {
  const erd = makeERD({ samples: rows });
  erd.writeInt16LE(16384, 6608); // channel 0 at a different sampling rate
  assert.throws(() => core.nxERD(ab(erd)), /frequências/);
  const odd = makeERD({ headbox: 99, samples: rows });
  const r = core.parseNatus({ erd: [{ name: 'b.erd', buf: ab(odd) }] });
  assert.match(r.warn, /headbox 99/);
});

test('pairs EOG and ECG electrodes like NeuroWorks does', () => {
  const erd = makeERD({ samples: rows });
  const r = core.parseNatus({
    erd: [{ name: 'c.erd', buf: ab(erd) }],
    ent: ab(makeENT([{ stamp: 0, text: 'Montage:Test', montage: true }], ['Fp1', 'LOC', 'ROC', 'OFF', 'ECGL', 'ECGR'])),
  });
  assert.deepStrictEqual(r.signals.map((s) => s.label), ['Fp1', 'LOC-ROC', 'ECG']);
  // LOC - ROC on the third sample: raw 30000 and -5, sign flipped
  assert.ok(Math.abs(r.signals[1].data[2] - -(30000 - -5) * UV * 64) < 1e-2);
});
