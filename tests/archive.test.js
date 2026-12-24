// Tests for archive support (.zip/.rar/.7z through the embedded libarchive) and for the
// embed protocol guards. Archives are built in memory from synthetic bytes; no exam data.
// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
function loadCore() {
  const mod = { exports: {} };
  new Function('module', scripts.find((s) => s.includes('/* ===== CORE')))(mod);
  return mod.exports;
}
// The libarchive block, as the browser runs it ("process" hidden so it takes the plain path).
function loadArchive() {
  return new Function('process', scripts.find((s) => s.includes('===== libarchive')) + ';return LeitorArchive')(undefined);
}

// Minimal ZIP writer (stored entries) for the tests.
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function makeZip(entries) {
  const loc = [], cen = []; let off = 0;
  for (const { name, data = Buffer.alloc(0) } of entries) {
    const n = Buffer.from(name, 'utf8'), d = Buffer.from(data), c = crc32(d);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6);
    h.writeUInt32LE(c, 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    loc.push(h, n, d);
    const e = Buffer.alloc(46); e.writeUInt32LE(0x02014b50, 0); e.writeUInt16LE(20, 4); e.writeUInt16LE(20, 6); e.writeUInt16LE(0x800, 8);
    e.writeUInt32LE(c, 16); e.writeUInt32LE(d.length, 20); e.writeUInt32LE(d.length, 24); e.writeUInt16LE(n.length, 28); e.writeUInt32LE(off, 42);
    cen.push(e, n); off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(cen), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cd, end]);
}
const asFile = (buf, name = 'exame.zip') => new File([buf], name);
// Fake archive reader with declared sizes, to test the limits without building huge files.
const fakeAR = (list) => ({ async open() { return { *entries() { for (const e of list) yield { type: 'FILE', encrypted: false, ...e, read: () => new Uint8Array(e.size) }; }, close() {} }; } });

test('archive names: base name only, unsafe and junk entries dropped', () => {
  const { arcName, isArchive } = loadCore();
  assert.strictEqual(arcName('exame/01718_01.dat'), '01718_01.dat');
  assert.strictEqual(arcName('a\\b\\c.EEG'), 'c.EEG');
  for (const bad of ['../x.dat', 'a/../../x.dat', '/etc/x', 'C:\\x.dat', 'a\u0000b', 'x\ny', '__MACOSX/a/._x.dat', '._x.dat', '.DS_Store', 'dir/', ''])
    assert.strictEqual(arcName(bad), '', bad);
  assert.ok(isArchive('X.ZIP') && isArchive('a.rar') && isArchive('b.7z'));
  assert.ok(!isArchive('a.exp') && !isArchive('a.nspack') && !isArchive('zip'));
});

test('extracts a zip with the embedded libarchive', async () => {
  const { unpackArchive } = loadCore();
  const zip = makeZip([
    { name: 'pasta/' },
    { name: 'pasta/sinal.edf', data: Buffer.alloc(3000, 7) },
    { name: 'pasta/notas.txt', data: Buffer.from('ok') },
    { name: '../fora.edf', data: Buffer.from('x') },
    { name: '__MACOSX/pasta/._sinal.edf', data: Buffer.from('x') },
  ]);
  const out = await unpackArchive(asFile(zip), loadArchive());
  assert.deepStrictEqual(out.map((f) => f.name).sort(), ['notas.txt', 'sinal.edf']);
  const edf = out.find((f) => f.name === 'sinal.edf');
  assert.strictEqual(edf.size, 3000);
  assert.ok(new Uint8Array(await edf.arrayBuffer()).every((x) => x === 7));
});

test('an exam zipped twice: the inner archive is picked, up to two levels', async () => {
  const { unpackArchive, arcPick, isExamFile } = loadCore();
  const LA = loadArchive();
  const inner = makeZip([{ name: 'paciente.nspack', data: Buffer.alloc(500, 3) }]);
  const outer = asFile(makeZip([{ name: 'pasta/paciente.zip', data: inner }]));
  assert.deepStrictEqual(arcPick([outer]), [outer]);
  const l1 = await unpackArchive(outer, LA);
  const pick = arcPick(l1, 1);
  assert.deepStrictEqual(pick.map((f) => f.name), ['paciente.zip']);
  const l2 = await unpackArchive(pick[0], LA);
  assert.deepStrictEqual(l2.map((f) => [f.name, f.size]), [['paciente.nspack', 500]]);
  assert.deepStrictEqual(arcPick([asFile(inner)], 2), []); // no third level
  // a loose exam next to an inner archive wins
  assert.deepStrictEqual(arcPick([asFile(Buffer.alloc(9), 'x.EDF'), asFile(inner)], 1), []);
  assert.ok(isExamFile('a.EX0') && isExamFile('b.dat') && !isExamFile('laudo.pdf') && !isExamFile('a.zip'));
});

test('rejects files that are not archives, damaged archives and missing support', async () => {
  const { unpackArchive } = loadCore();
  const LA = loadArchive();
  await assert.rejects(unpackArchive(asFile(Buffer.alloc(5000, 7)), LA), (e) => e.code === 'unsupported_format');
  const zip = makeZip([{ name: 'a.edf', data: Buffer.alloc(20000, 1) }, { name: 'b.edf', data: Buffer.alloc(20000, 2) }]);
  await assert.rejects(unpackArchive(asFile(zip.subarray(0, 25000)), LA), (e) => ['archive_corrupt', 'unsupported_format'].includes(e.code));
  await assert.rejects(unpackArchive(asFile(zip), undefined), (e) => e.code === 'unsupported_format');
});

test('limits: entry count, total size, ratio and input size', async () => {
  const { unpackArchive, ARC_LIM } = loadCore();
  const f = asFile(Buffer.alloc(1000));
  const many = Array.from({ length: ARC_LIM.entries + 1 }, (_, i) => ({ path: 'e' + i, size: 0 }));
  await assert.rejects(unpackArchive(f, fakeAR(many)), (e) => e.code === 'limit_exceeded');
  await assert.rejects(unpackArchive(f, fakeAR([{ path: 'bomb.dat', size: 1000 * ARC_LIM.ratio + 1 }])), (e) => e.code === 'limit_exceeded');
  await assert.rejects(unpackArchive(f, fakeAR([{ path: 'a', size: 600 }, { path: 'b', size: 600 }]), { ...ARC_LIM, total: 1000 }), (e) => e.code === 'limit_exceeded');
  await assert.rejects(unpackArchive(f, fakeAR([]), { ...ARC_LIM, input: 999 }), (e) => e.code === 'limit_exceeded');
  const ok = await unpackArchive(f, fakeAR([{ path: 'x/a.dat', size: 1000 * ARC_LIM.ratio }]));
  assert.strictEqual(ok.length, 1);
});

// Minimal deflated ZIP; `declared` overrides the unpacked size written in the headers.
const zlib = require('node:zlib');
function deflatedZip(entries) {
  const loc = [], cen = []; let off = 0;
  for (const { name, data, declared = data.length } of entries) {
    const n = Buffer.from(name), d = zlib.deflateRawSync(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(d.length, 18); h.writeUInt32LE(declared, 22); h.writeUInt16LE(n.length, 26);
    const e = Buffer.alloc(46); e.writeUInt32LE(0x02014b50, 0); e.writeUInt16LE(8, 10); e.writeUInt32LE(d.length, 20); e.writeUInt32LE(declared, 24); e.writeUInt16LE(n.length, 28); e.writeUInt32LE(off, 42);
    loc.push(h, n, d); cen.push(e, n); off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(cen), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cd, end]);
}
const NS_ENTRY = 'NSData/x_NeuroSoft.EEGPlugIn.EEGCheckupData.5';
// The same archive content through both readers: .exp (zipFiles) and .nspack (nsUnzip)
const readers = (C) => ({
  exp: (entries, lim) => C.zipFiles(asFile(deflatedZip(entries.map((e) => ({ ...e, name: e.name || 'a.EX0' }))), 'a.exp'), '.exp', C.expWant, lim),
  nspack: (entries, lim) => { const z = deflatedZip(entries.map((e) => ({ ...e, name: e.name || NS_ENTRY }))); return C.nsUnzip(z.buffer.slice(z.byteOffset, z.byteOffset + z.length), C.nsWant, lim); },
});

for (const kind of ['exp', 'nspack']) {
  test(`limits also apply to .${kind}: ratio, false sizes, total, entries and input`, async () => {
    const C = loadCore(), read = readers(C)[kind], L = C.ARC_LIM;
    const isLim = (e) => e.code === 'limit_exceeded' && /limites de segurança/.test(e.message);
    const zeros = Buffer.alloc(5e6), text = Buffer.from('exame '.repeat(50));
    await assert.rejects(read([{ data: zeros }]), isLim); // ~1000:1
    await assert.rejects(read([{ data: zeros, declared: 100 }]), isLim); // says 100 bytes, unpacks 5 MB
    await assert.rejects(read([{ data: text }], { ...L, total: 299 }), isLim);
    await assert.rejects(read([{ data: text }, { name: 'x.txt', data: text }], { ...L, entries: 1 }), isLim);
    await assert.rejects(read([{ data: text }], { ...L, input: 10 }), isLim);
    // within the limits; an entry that is not used does not count toward the size
    const ok = await read([{ data: text }, { name: 'video.wmv', data: zeros }]);
    assert.strictEqual(Object.keys(ok).length, 1);
    const got = kind === 'exp' ? Buffer.from(await ok[0].arrayBuffer()) : Buffer.from(ok[NS_ENTRY]);
    assert.deepStrictEqual(got, text);
  });
}

test('links, devices, encrypted entries and duplicate names are skipped', async () => {
  const { unpackArchive } = loadCore();
  const out = await unpackArchive(asFile(Buffer.alloc(100)), fakeAR([
    { path: 'link.dat', size: 5, type: 'SYMBOLIC_LINK' },
    { path: 'dev', size: 0, type: 'OTHER' },
    { path: 'secret.dat', size: 5, encrypted: true },
    { path: 'a/x.dat', size: 5 },
    { path: 'b/X.DAT', size: 9 },
  ]));
  assert.deepStrictEqual(out.map((f) => [f.name, f.size]), [['x.dat', 5]]);
});

test('embed protocol: the port is accepted only from the Corticalis parent', () => {
  const { embedPortOk, embedOpenMsg, EMBED_PARENT } = loadCore();
  const parent = {}, other = {}, port = {};
  const ev = (o) => ({ origin: EMBED_PARENT, source: parent, data: { type: 'corticalis:port', v: 1 }, ports: [port], ...o });
  assert.strictEqual(EMBED_PARENT, 'https://corticalis.com.br');
  assert.ok(embedPortOk(ev(), parent));
  assert.ok(!embedPortOk(ev({ origin: 'https://evil.example' }), parent));
  assert.ok(!embedPortOk(ev({ origin: 'https://corticalis.com.br.evil.example' }), parent));
  assert.ok(!embedPortOk(ev({ source: other }), parent));
  assert.ok(!embedPortOk(ev({ ports: [] }), parent));
  assert.ok(!embedPortOk(ev({ ports: [port, port] }), parent));
  assert.ok(!embedPortOk(ev({ data: { type: 'corticalis:port', v: 2 } }), parent));
  assert.ok(!embedPortOk(ev({ data: 'corticalis:port' }), parent));
  assert.ok(!embedPortOk(ev(), null));
  const buf = new ArrayBuffer(10);
  assert.ok(embedOpenMsg({ type: 'open', v: 1, name: 'exame.rar', bytes: buf }));
  assert.ok(embedOpenMsg({ type: 'open', v: 1, name: 'exame.zip', bytes: buf }));
  assert.ok(!embedOpenMsg({ type: 'open', v: 1, name: '../exame.zip', bytes: buf }));
  assert.ok(!embedOpenMsg({ type: 'open', v: 1, name: 'paciente.zip', bytes: buf }));
  assert.ok(!embedOpenMsg({ type: 'open', v: 1, name: 'exame.zip', bytes: new Uint8Array(10) }));
  assert.ok(!embedOpenMsg({ type: 'open', v: 1, name: 'exame.zip', bytes: new ArrayBuffer(0) }));
  assert.ok(!embedOpenMsg({ type: 'open', v: 2, name: 'exame.zip', bytes: buf }));
});
