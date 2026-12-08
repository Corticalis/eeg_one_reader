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

// Photic stimulation channel: a word that only holds state codes
// (1023 idle, -800 stimulator on, 100 on the flash sample). Here word 20.
function makePhotic({ fs = 200, nw = 32, seconds = 12 } = {}) {
  const buf = makeBW({ fs, nw, seconds, value: 500 }), hs = 304, bs = 16 + fs * nw * 2;
  const dv = new DataView(buf);
  const flashes = [];
  // 2 Hz from 2 s to 5 s, idle, then 10 Hz from 6 s to 8 s followed without a pause by 5 Hz to 10 s
  for (let k = 0; k < 6; k++) flashes.push(2 * fs + k * fs / 2); // 2 Hz
  for (let k = 0; k < 20; k++) flashes.push(6 * fs + k * fs / 10); // 10 Hz
  for (let k = 0; k < 9; k++) flashes.push(Math.round(8.2 * fs) + k * fs / 5); // 5 Hz
  const on = (i) => (i >= 2 * fs && i < 5 * fs) || (i >= 6 * fs && i < 10 * fs);
  const fl = new Set(flashes);
  for (let i = 0; i < seconds * fs; i++) {
    const b = Math.floor(i / fs), f = i % fs;
    dv.setInt16(hs + b * bs + 16 + (f * nw + 20) * 2, fl.has(i) ? 100 : on(i) ? -800 : 1023, true);
  }
  return buf;
}

test('finds the photic channel and marks each flash train with its rate', () => {
  const C = loadCore();
  const r = C.parseBW(makePhotic());
  const foto = r.signals.find((g) => g.label === 'Foto');
  assert.ok(foto, 'Foto channel present');
  assert.strictEqual(foto.data.filter((v) => v > 0).length, 6 + 20 + 9);
  // the state word is not shown as an EEG electrode (word 20 is A1 in the 57-word layout)
  assert.ok(!r.signals.some((g) => g.label === 'A1'));
  const ev = r.ann.filter((a) => /^Foto/.test(a.text)).map((a) => [Math.round(a.t * 10) / 10, a.text]);
  assert.deepStrictEqual(ev, [[2, 'Foto 2 Hz'], [5, 'Foto fim'], [6, 'Foto 10 Hz'], [8.2, 'Foto 5 Hz'], [10, 'Foto fim']]);
});

test('does not duplicate photic events already scored by BW in the .evxml', () => {
  const C = loadCore();
  const evxml = '<Event><Label>F.F. 2 Hz</Label><SecSel>1</SecSel><Sample>0</Sample></Event>';
  const r = C.parseBW(makePhotic(), { evxml });
  assert.deepStrictEqual(r.ann.filter((a) => /^F/.test(a.text)).map((a) => a.text), ['F.F. 2 Hz']);
  assert.ok(r.signals.some((g) => g.label === 'Foto'));
});

test('maps the 32-word layout (checked against the EDF exported by BW)', () => {
  const C = loadCore();
  const r = C.parseBW(makeBW({ nw: 32, value: 1000 }));
  assert.strictEqual(r.warn, '');
  assert.deepStrictEqual(r.signals.map((g) => g.label),
    'F7 T3 T5 Fp1 F3 C3 P3 O1 F8 T4 T6 Fp2 F4 C4 P4 O2 Fz Cz Pz'.split(' '));
  assert.ok(r.signals[0].data[5] > 90, 'word 0 is F7');
});

test('files without a photic channel get no photic events', () => {
  const C = loadCore();
  const r = C.parseBW(makeBW());
  assert.ok(!r.signals.some((g) => g.label === 'Foto'));
  assert.ok(!r.ann.some((a) => /^Foto/.test(a.text)));
});

test('reads BW events (.evXML) and states (.stXML), including Latin-1 text', () => {
  const C = loadCore();
  const ev = (l, s, n) => `<CBWEvent><Label>${l}</Label>\n<SecSel>${s}</SecSel>\n<Sample>${n}</Sample></CBWEvent>`;
  const evxml = '<?xml version="1.0" encoding="utf-8"?>' + ev('H 5', 0, 128) + ev('Final da Hiperventilação', 1, 0);
  const stxml = '<CStatus><Label>Olhos Fechados</Label><SecSel>0</SecSel><Sample>0</Sample></CStatus>';
  const latin1 = Uint8Array.from([...evxml].map((c) => c.charCodeAt(0))).buffer; // as BW writes it
  const r = C.parseBW(makeBW({ seconds: 3 }), { evxml: C.xmlText(latin1), stxml });
  const got = r.ann.map((a) => [a.t, a.text]);
  assert.deepStrictEqual(got, [[1, 'Olhos Fechados'], [1.5, 'H 5'], [2, 'Final da Hiperventilação']]);
  assert.strictEqual(C.xmlText(new TextEncoder().encode('Hiperventilação').buffer), 'Hiperventilação');
});

// Newer BW versions append the exam's events and states after the signal
// blocks (MFC lists of "CEvento" records), so the file size is no longer a
// whole number of blocks. The block count comes from the header.
function withTail(buf, events, { fs = 256 } = {}) {
  const dv0 = new DataView(buf), start = dv0.getFloat64(304, true);
  const parts = [];
  const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); parts.push(b); };
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); parts.push(b); };
  const f64 = (v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); parts.push(b); };
  const str = (s) => { parts.push(Buffer.from([s.length])); parts.push(Buffer.from(s, 'latin1')); };
  u16(events.length);
  events.forEach(([text, sec, smp], i) => {
    if (i === 0) { u16(0xffff); u16(0); u16(7); parts.push(Buffer.from('CEvento')); } else u16(0x8001);
    str(text); u32(0); f64(start + sec / 86400); u16(0); u32(1); u32(sec); u16(smp); u16(0xff79);
  });
  // free text that sits between the lists in real files; it must be skipped
  str('clinical note that must never become an event');
  return Buffer.concat([Buffer.from(buf), ...parts]).buffer;
}

test('opens a BW file with events stored after the signal', () => {
  const C = loadCore();
  const plain = makeBW({ seconds: 4 });
  const buf = withTail(plain, [['Inicio da gravacao', 0, 0], ['Olhos Fechados', 1, 128], ['Final da Hiperventilação', 2, 64]]);
  assert.ok((buf.byteLength - 304) % (16 + 256 * 57 * 2) !== 0, 'tail breaks the block multiple');
  assert.ok(C.isBW(buf));
  const r = C.parseBW(buf);
  assert.strictEqual(r.dur, 4);
  assert.strictEqual(r.warn, '');
  assert.deepStrictEqual(r.ann.map((a) => [a.t, a.text]), [
    [1, 'Inicio da gravacao'], [2.5, 'Olhos Fechados'], [3.25, 'Final da Hiperventilação'],
  ]);
  assert.ok(!r.ann.some((a) => /clinical/.test(a.text)));
});

test('does not duplicate events found in both the .eeg and the .evXML', () => {
  const C = loadCore();
  const buf = withTail(makeBW({ seconds: 4 }), [['Olhos Fechados', 1, 128]]);
  const evxml = '<Evento><Label>Olhos Fechados</Label><SecSel>1</SecSel><Sample>128</Sample></Evento>';
  const r = C.parseBW(buf, { evxml });
  assert.strictEqual(r.ann.filter((a) => a.text === 'Olhos Fechados').length, 1);
});

test('still rejects a file whose size does not match the block layout', () => {
  const C = loadCore();
  const buf = Buffer.concat([Buffer.from(makeBW()), Buffer.from([1, 2, 3])]).buffer;
  assert.ok(!C.isBW(buf));
});
