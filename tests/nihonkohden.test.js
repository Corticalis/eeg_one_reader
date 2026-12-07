// Tests for the Nihon Kohden .EEG / .21E / .LOG / .PNT reader using synthetic files built in memory.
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

const VER = 'EEG-1100C V01.00';
const FS = 200;
const ab = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
const bcd = (n) => ((Math.floor(n / 10) << 4) | (n % 10));

// Electrode codes as in a real .21E: 0 Fp1, 1 Fp2, 4 C3, 19 E (ground), 22 A1, 26 X1, 42 SpO2 (DC), 76 $A1 (reference).
const CODES = [0, 1, 4, 19, 22, 26, 42, 76];

// Builds a fake .EEG with one control block and one data block per entry of `blocks`
// ({ start: [yy, mm, dd, hh, mi, ss], seconds }). Sample i of channel k is raw 32768 + (k + 1) * 10 + block.
function makeEEG(blocks = [{ start: [26, 5, 14, 9, 30, 0], seconds: 2 }]) {
  const w = CODES.length + 1;
  const sizes = blocks.map((b) => 0x27 + CODES.length * 10 + b.seconds * FS * w * 2);
  const ctl = 0x400;
  let addr = 0x1800;
  const out = Buffer.alloc(addr + sizes.reduce((a, b) => a + b, 0));
  out.write(VER, 0, 'latin1');
  out.write('20260514093000', 0x40, 'latin1');
  out.write(VER, 0x81, 'latin1');
  out[0x91] = 1;
  out.writeUInt32LE(ctl, 0x92);
  out.write('EEG-1100INTEL   ', ctl + 1, 'latin1');
  out[ctl + 17] = blocks.length;
  out[0x17fe] = 1;
  blocks.forEach((b, j) => {
    out.writeUInt32LE(addr, ctl + 18 + j * 20);
    if (j) out[addr] = 1;
    b.start.forEach((v, i) => { out[addr + 0x14 + i] = bcd(v); });
    out.writeUInt16LE(0x8000 | FS, addr + 0x1a); // high bits are flags
    out.writeUInt32LE(b.seconds * 10, addr + 0x1c);
    out[addr + 0x26] = CODES.length;
    CODES.forEach((c, k) => { out[addr + 0x27 + k * 10] = c; });
    let p = addr + 0x27 + CODES.length * 10;
    for (let i = 0; i < b.seconds * FS; i++) {
      for (let k = 0; k < CODES.length; k++, p += 2) out.writeUInt16LE(32768 + (k + 1) * 10 + j, p);
      out.writeUInt16LE(0, p); p += 2; // marks channel
    }
    addr += sizes[j];
  });
  return ab(out);
}

const E21 = '[ELECTRODE]\r\n0000=Fp1\r\n0001=Fp2\r\n0004=C3\r\n0019=E\r\n0022=A1\r\n0026=X1\r\n0042=SpO2\r\n'
  + '[REFERENCE]\r\n0076=$A1\r\n[SYSTEM_SETUP]\r\nSystemReference=C3,C4\r\n';

// .LOG: one log block with 45-byte events: 20 bytes of text, then "hhmmss(yymmddhhmmss)".
// With `micro`, a sub-second block (index 22) holds the microseconds of each event at byte 24.
function makeLOG(events, micro) {
  const sub = 0x400 + 0x14 + events.length * 45;
  const out = Buffer.alloc(sub + (micro ? 0x14 + events.length * 45 : 0));
  if (micro) {
    out.writeUInt32LE(sub, 0x92 + 22 * 20);
    out[sub + 0x12] = events.length;
    micro.forEach((us, i) => out.write(`0000${String(us).padStart(6, '0')}0000${String(us).padStart(6, '0')}`, sub + 0x14 + i * 45 + 20, 'latin1'));
  }
  out.write(VER, 0, 'latin1');
  out[0x91] = 1;
  out.writeUInt32LE(0x400, 0x92);
  out.write(VER, 0x401, 'latin1');
  out[0x400 + 0x12] = events.length;
  events.forEach(([text, el, wall], i) => {
    out.write(text, 0x414 + i * 45, 'latin1');
    out.write(`${el}(${wall})`, 0x414 + i * 45 + 20, 'latin1');
  });
  return ab(out);
}

function makePNT() {
  const out = Buffer.alloc(0x800);
  out.write(VER, 0, 'latin1');
  out.write('20260514093000', 0x40, 'latin1');
  out.write('ID', 0x5fe, 'latin1');
  out.write('0001', 0x604, 'latin1');
  out.write('Name', 0x628, 'latin1');
  out.write('PACIENTE SINTETICO', 0x62e, 'latin1');
  out.write('Sex', 0x644, 'latin1');
  out.write('Female', 0x64a, 'latin1');
  out.write('Date of Birth', 0x652, 'latin1');
  out.write('2010/07/09', 0x660, 'latin1');
  return ab(out);
}

const core = loadCore();

test('detects Nihon Kohden files and rejects others', () => {
  assert.ok(core.isNK(new Uint8Array(makeEEG())));
  assert.ok(!core.isNK(new Uint8Array(Buffer.alloc(0x2000))));
  assert.throws(() => core.parseNK(ab(Buffer.alloc(0x2000))), /Nihon Kohden/);
});

test('reads electrode names, scale, and patient data; skips ground, unused inputs, and reference channels', () => {
  const r = core.parseNK(makeEEG(), { e21: E21, pnt: makePNT(), log: makeLOG([]) });
  assert.strictEqual(r.src, 'Nihon Kohden');
  assert.strictEqual(r.warn, '');
  assert.strictEqual(r.note, '');
  assert.deepStrictEqual(r.signals.map((s) => s.label), ['Fp1', 'Fp2', 'C3', 'A1', 'SpO2']);
  assert.deepStrictEqual(r.signals.map((s) => s.unit), ['µV', 'µV', 'µV', 'µV', 'mV']);
  assert.strictEqual(r.signals[0].fs, 200);
  assert.strictEqual(r.dur, 2);
  // Fp2 is channel 2: raw 32768 + 20 -> 20 units of 6399.902/65535 uV
  assert.ok(Math.abs(r.signals[1].data[5] - 20 * 6399.902 / 65535) < 1e-3);
  // SpO2 is channel 7 (DC input): raw 32768 + 70 -> mV scale
  assert.ok(Math.abs(r.signals[4].data[5] - (32838 * 24005.46 / 65535 - 12002.9)) < 1e-2);
  assert.strictEqual(r.name, 'PACIENTE SINTETICO');
  assert.strictEqual(r.hsex, 'Feminino');
  assert.strictEqual(r.hbirth, '09/07/2010');
  assert.strictEqual(r.start.getFullYear(), 2026);
  assert.strictEqual(r.start.getHours(), 9);
  assert.strictEqual(r.start.getMinutes(), 30);
});

test('joins data blocks, marks pauses, and places .LOG events by wall clock', () => {
  const r = core.parseNK(makeEEG([
    { start: [26, 5, 14, 9, 30, 0], seconds: 4 },
    { start: [26, 5, 14, 9, 31, 0], seconds: 3 },
  ]), {
    e21: E21,
    pnt: makePNT(),
    log: makeLOG([
      ['REC START IA EEG', '000000', '260514093000'],
      ['PHOTO 3Hz', '000002', '260514093002'],
      ['HV START', '000101', '260514093101'],
    ], [0, 460000, 0]),
  });
  assert.strictEqual(r.dur, 7);
  assert.strictEqual(r.signals[0].data.length, 7 * FS);
  // second block starts at 4 s of signal, 09:31:00 wall clock (56 s pause)
  assert.strictEqual(r.clock(4).getMinutes(), 31);
  assert.strictEqual(r.clock(4).getSeconds(), 0);
  assert.strictEqual(r.clock(3).getSeconds(), 3);
  assert.ok(Math.abs(r.signals[0].data[4 * FS] - 11 * 6399.902 / 65535) < 1e-3);
  assert.deepStrictEqual(r.ann.map((a) => [a.t, a.text]), [
    [0, 'Início da gravação'], [2.46, 'Foto 3 Hz'], [4, 'Pausa 56 s'], [5, 'HV início'],
  ]);
});

test('opens with default names and a note when the side files are missing', () => {
  const r = core.parseNK(makeEEG());
  assert.deepStrictEqual(r.signals.map((s) => s.label), ['FP1', 'FP2', 'C3', 'A1']);
  assert.match(r.warn, /21E/);
  assert.match(r.note, /\.21E, \.LOG, \.PNT/);
  assert.strictEqual(r.name, '');
});

test('reads .LOG events', () => {
  const ev = core.nkLOG(makeLOG([['EYES CLOSED', '001550', '261202112326']]));
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].text, 'EYES CLOSED');
  assert.strictEqual(ev[0].el, 950);
});
