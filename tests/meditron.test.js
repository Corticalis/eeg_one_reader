// Tests for the Meditron .mdt reader using a synthetic file built in memory.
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

const FS = 256;
const PAGE = 2; // seconds per page

// Builds a fake .mdt container with the same layout as the real export.
function makeMDT({ labels = ['Fp1', 'Fp2', 'Cz', 'FOTO'], pages = [['olhos fechados', '10:00:00'], ['olhos fechados', '10:00:02'], ['hiperventilado', '10:00:34']] } = {}) {
  const datest = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1" ?>\r\n<datest>\r\n<anio>2026</anio>\r\n<mes>5</mes>\r\n<dia>14</dia>\r\n'
    + '<codigo>1</codigo>\r\n<apellido>TESTE</apellido>\r\n<nombres>PACIENTE SINTÉTICO</nombres>\r\n<sexo>F</sexo>\r\n<edad>42</edad>\r\n'
    + `<ncanales>${labels.length}</ncanales>\r\n</datest>\r\n`, 'latin1');
  const mon = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1" ?>\r\n<montage>\r\n<name>1 TEST</name>\r\n<traces>\r\n'
    + labels.map((l, i) => `<trace>\r\n<channel>${i + 1}</channel>\r\n<referencechannel>0</referencechannel>\r\n<samplespersec>${FS}</samplespersec>\r\n<label>${l}</label>\r\n</trace>\r\n`).join('')
    + '</traces>\r\n</montage>\r\n', 'latin1');
  const ps = FS * PAGE;
  const eeg = Buffer.alloc(pages.length * labels.length * ps * 2);
  let p = 0;
  for (let pg = 0; pg < pages.length; pg++)
    for (let c = 0; c < labels.length; c++)
      for (let i = 0; i < ps; i++, p += 2) eeg.writeInt16LE(c === labels.length - 1 ? -2 : (c + 1) * 100 + pg, p);
  const inx = Buffer.alloc(4 + pages.length * 166);
  inx.writeUInt16LE(pages.length, 0);
  inx.writeUInt16LE(0x2064, 2);
  pages.forEach(([state, hms], i) => {
    inx.write(state, 4 + i * 166 + 2, 'latin1');
    inx.write(hms, 4 + i * 166 + 28, 'latin1');
  });
  const files = [['.datest', datest], ['.eeg', eeg], ['.inx', inx], ['.mon', mon], ['.thard', Buffer.from([3, 0, 0, 0])]];
  const head = Buffer.alloc(328 + files.length * 264);
  head.write('MEDITRONEXPORTFILEV100', 0, 'latin1');
  head.writeUInt32LE(files.length, 320);
  files.forEach(([name, b], i) => {
    head.write(name, 328 + i * 264, 'latin1');
    head.writeUInt32LE(b.length, 328 + i * 264 + 256);
  });
  const buf = Buffer.concat([head, ...files.map((f) => f[1])]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

const core = loadCore();

test('detects Meditron files and rejects others', () => {
  assert.ok(core.isMeditron(new Uint8Array(makeMDT())));
  assert.ok(!core.isMeditron(new Uint8Array(Buffer.alloc(600))));
  assert.throws(() => core.parseMeditron(new Uint8Array(Buffer.alloc(600)).buffer), /Meditron/);
});

test('reads patient header, channels, and samples', () => {
  const r = core.parseMeditron(makeMDT());
  assert.strictEqual(r.src, 'Meditron');
  assert.strictEqual(r.name, 'TESTE, PACIENTE SINTÉTICO');
  assert.strictEqual(r.hsex, 'Feminino');
  assert.strictEqual(r.hage, '42');
  assert.strictEqual(r.dur, 6);
  assert.strictEqual(r.warn, '');
  assert.deepStrictEqual(r.signals.map((s) => s.label), ['Fp1', 'Fp2', 'Cz', 'FOTO']);
  assert.strictEqual(r.signals[0].fs, 256);
  assert.strictEqual(r.signals[0].data.length, 3 * 512);
  // channel 2 (Fp2), third page: raw 200 + 2 = 202 -> 202 * -0.85 uV
  assert.ok(Math.abs(r.signals[1].data[2 * 512 + 7] - 202 * -0.85) < 1e-3);
  assert.ok(Math.abs(r.signals[3].data[100] - -2 * -0.85) < 1e-3);
});

test('uses page times for the clock, pauses, and recording states', () => {
  const r = core.parseMeditron(makeMDT());
  assert.strictEqual(r.start.getFullYear(), 2026);
  assert.strictEqual(r.start.getMonth(), 4);
  assert.strictEqual(r.start.getHours(), 10);
  // the third page starts at 10:00:34: 30 s pause after the second page
  assert.strictEqual(r.clock(4).getSeconds(), 34);
  assert.strictEqual(r.clock(5).getSeconds(), 35);
  assert.deepStrictEqual(r.ann.map((a) => [a.t, a.text]), [[0, 'Olhos fechados'], [4, 'Pausa 30 s'], [4, 'Hiperventilado']]);
});

test('does not count midnight as a pause', () => {
  const r = core.parseMeditron(makeMDT({ pages: [['olhos abertos', '23:59:58'], ['olhos abertos', '00:00:00']] }));
  assert.strictEqual(r.dur, 4);
  assert.strictEqual(r.ann.length, 1); // crossing midnight is not a pause
});
