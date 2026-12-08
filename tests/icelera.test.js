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
function makeICelera({ labels = ['FP1', 'F7', 'CZ', 'Foto estímulo'], fs = 512, seconds = 3, records, version = '1.0', extra = '' } = {}) {
  const pad = (v, n) => String(v).padEnd(n, ' ').slice(0, n);
  let h = pad('WA TECNOLOGIA - ' + version, 50) + pad('TEST PATIENT', 100) + pad('1', 6) + pad('40', 3) + pad('0', 2) + 'M'
    + pad('170', 5) + pad('70', 5) + '05/11/202610:05:12' + pad('', 2) + pad('CEL_EEG', 50) + pad('iCelera 120', 50)
    + pad('77', 92) + 'A' + '01/02/1986' + extra + pad(records ?? seconds, 8) + pad('0', 8);
  assert.strictEqual(h.length, 411 + extra.length);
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

// Minimal Access (Jet 4) file: one table per definition page plus one data page each.
// Column spec: [name, type] with type 4 (Long), 7 (Double), 10 (Text).
function makeMDB(tables) {
  const PS = 4096;
  const pages = [Buffer.alloc(PS)];
  pages[0].write('Standard Jet DB', 4, 'latin1');
  pages[0][0x14] = 1;
  for (const { cols, rows } of tables) {
    const tdefPage = pages.length;
    const def = Buffer.alloc(PS);
    def[0] = 2; def[1] = 1;
    def.writeUInt16LE(cols.length, 45);
    def.writeUInt32LE(0, 51);
    let c = 63, offF = 0, offV = 0;
    const layout = cols.map(([name, type], i) => {
      const fixed = type !== 10, len = type === 7 ? 8 : type === 4 ? 4 : 100;
      const col = { name, type, num: i, fixed, offF: fixed ? offF : 0, offV: fixed ? 0 : offV++, len };
      if (fixed) offF += len;
      def[c] = type; def.writeUInt16LE(i, c + 5); def.writeUInt16LE(col.offV, c + 7);
      def[c + 15] = fixed ? 1 : 0; def.writeUInt16LE(col.offF, c + 21); def.writeUInt16LE(len, c + 23);
      c += 25;
      return col;
    });
    for (const [name] of cols) { const b = Buffer.from(name, 'utf16le'); def.writeUInt16LE(b.length, c); b.copy(def, c + 2); c += 2 + b.length; }
    pages.push(def);
    const data = Buffer.alloc(PS);
    data[0] = 1; data[1] = 1; data.writeUInt32LE(tdefPage, 4); data.writeUInt16LE(rows.length, 12);
    let end = PS;
    rows.forEach((row, ri) => {
      const fixedBuf = Buffer.alloc(offF), vars = [];
      let mask = 0;
      layout.forEach((col) => {
        const v = row[col.name];
        if (v == null) return;
        mask |= 1 << col.num;
        if (col.type === 4) fixedBuf.writeInt32LE(v, col.offF);
        else if (col.type === 7) fixedBuf.writeDoubleLE(v, col.offF);
        else vars[col.offV] = Buffer.from(v, 'utf16le');
      });
      const nv = offV, bm = (cols.length + 7) >> 3;
      const head = Buffer.alloc(2); head.writeUInt16LE(cols.length);
      const parts = [head, fixedBuf], offs = [];
      let pos = 2 + offF;
      for (let k = 0; k < nv; k++) { offs.push(pos); const b = vars[k] || Buffer.alloc(0); parts.push(b); pos += b.length; }
      offs.push(pos);
      const tail = Buffer.alloc(2 * (nv + 1) + 2 + bm);
      offs.slice().reverse().forEach((o, k) => tail.writeUInt16LE(o, 2 * k));
      tail.writeUInt16LE(nv, 2 * (nv + 1));
      for (let b = 0; b < bm; b++) tail[2 * (nv + 1) + 2 + b] = (mask >> (8 * b)) & 255;
      parts.push(tail);
      const rowBuf = Buffer.concat(parts);
      end -= rowBuf.length;
      rowBuf.copy(data, end);
      data.writeUInt16LE(end, 14 + 2 * ri);
    });
    pages.push(data);
  }
  const buf = Buffer.concat(pages);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

// OLE time-of-day fraction for hh:mm:ss
const tod = (h, m, s) => (h * 3600 + m * 60 + s) / 86400;

function exampleMDB() {
  const rows = [];
  for (let p = 0; p < 6; p++) {
    // 39 s after the header time, one 5 s pause before page 4, eyes closed from page 2, photic 6 Hz on page 5
    const pause = p >= 4 ? 5 : 0;
    rows.push({ NumPag: p, Horario: tod(10, 5, 51 + p + pause), CodAtribGrav: p < 2 ? 10 : p < 5 ? 12 : 13, FreqFoto: p === 5 ? 6 : 0, TickIni: 1000000 + 1000 * p + 1000 * pause });
  }
  return makeMDB([
    { cols: [['NumPag', 4], ['Horario', 7], ['CodAtribGrav', 4], ['FreqFoto', 4], ['TickIni', 4]], rows },
    { cols: [['CodAtribGrav', 4], ['DescrAtribGrav', 10]], rows: [{ CodAtribGrav: 10, DescrAtribGrav: 'Olhos abertos' }, { CodAtribGrav: 12, DescrAtribGrav: 'Olhos fechados' }, { CodAtribGrav: 13, DescrAtribGrav: 'Foto Estimulação' }] },
  ]);
}

test('reads tables from a Jet 4 .mdb', () => {
  const T = core.readMDB(exampleMDB());
  const pages = T.find((t) => t.cols.some((c) => c.name === 'TickIni'));
  assert.strictEqual(pages.rows.length, 6);
  assert.strictEqual(pages.rows[5].FreqFoto, 6);
  const names = T.find((t) => t.cols.some((c) => c.name === 'DescrAtribGrav'));
  assert.deepStrictEqual(names.rows.map((r) => r.DescrAtribGrav), ['Olhos abertos', 'Olhos fechados', 'Foto Estimulação']);
});

test('uses the .mdb page times, pauses, and recording modes', () => {
  const r = core.parseICelera(makeICelera({ seconds: 6 }), { mdb: exampleMDB() });
  assert.strictEqual(r.warn, '');
  assert.strictEqual(r.note, '');
  const hms = (d) => d.toTimeString().slice(0, 8);
  assert.strictEqual(hms(r.start), '10:05:51');
  assert.strictEqual(hms(r.clock(0)), '10:05:51');
  assert.strictEqual(hms(r.clock(3)), '10:05:54');
  assert.strictEqual(hms(r.clock(4)), '10:06:00'); // after the 5 s pause
  assert.deepStrictEqual(r.ann.map((a) => `${a.t} ${a.text}`), ['0 Olhos abertos', '2 Olhos fechados', '4 Pausa 5 s', '5 Foto Estimulação', '5 Foto 6 Hz']);
});

test('without the .mdb, falls back to the header time and says so', () => {
  const r = core.parseICelera(makeICelera());
  assert.match(r.note, /\.mdb/);
  assert.strictEqual(r.start.toTimeString().slice(0, 8), '10:05:12');
});

// Some recordings (version "1.O") carry extra bytes before the record count, which pushes the channel table
// past byte 411 (422 in a real exam). The parser must find the table instead of assuming a fixed offset.
test('reads files whose channel table starts after byte 411', () => {
  const extra = 'Q7#%&*()!@ ';
  const buf = makeICelera({ version: '1.O', extra, seconds: 4 });
  assert.ok(core.isICelera(new Uint8Array(buf)));
  assert.ok(core.isICelera(new Uint8Array(buf).subarray(0, 1024)), 'detection works on the first 1024 bytes');
  const r = core.parseICelera(buf);
  assert.deepStrictEqual(r.signals.map((s) => s.label), ['FP1', 'F7', 'CZ', 'Foto estímulo']);
  assert.strictEqual(r.dur, 4);
  assert.strictEqual(r.warn, '');
  assert.strictEqual(r.hbirth, '01/02/1986');
  assert.ok(Math.abs(r.signals[2].data[3 * 512] - 303 * -0.055) < 1e-4);
});
