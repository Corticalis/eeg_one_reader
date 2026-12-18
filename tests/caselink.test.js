// Tests for case links (docs/SHARING.md): the sealed format in the reader, the transport-protocol
// guards, the upload function and the CloudFront Function. Synthetic bytes only, no exam data.
// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
function loadCore() {
  const mod = { exports: {} };
  new Function('module', scripts.find((s) => s.includes('/* ===== CORE')))(mod);
  return mod.exports;
}
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const dayOffset = (n) => ymd(new Date(Date.now() + n * 86400e3));
const ID = (day) => day + '-' + 'A'.repeat(21) + 'g';

test('case links: only #caso=<id>.<key> is accepted', () => {
  const { caseLinkParse, caseLink } = loadCore();
  const id = '20261225-abcdefghijklmnopqrstuv', key = 'k'.repeat(43);
  assert.deepStrictEqual(caseLinkParse('#caso=' + id + '.' + key), { id, key });
  assert.strictEqual(caseLink(id, key), 'https://leitoreeg.app/#caso=' + id + '.' + key);
  for (const bad of ['', '#', '#caso=', '#caso=' + id, '#caso=' + id + '.' + key + 'x', '#caso=' + id + '.' + key.slice(1),
    '#caso=2026122-abcdefghijklmnopqrstuv.' + key, '#caso=' + id + '.' + key + '&x=1', '#x=' + id + '.' + key, '#caso=' + id + '.' + 'k'.repeat(42) + '/'])
    assert.strictEqual(caseLinkParse(bad), null, bad);
});

test('case links: expiry follows the day in the id (UTC)', () => {
  const { caseExpired, caseDay } = loadCore();
  const now = new Date('2026-12-18T12:00:00Z');
  assert.strictEqual(caseExpired('20261218-' + 'a'.repeat(22), now), false);
  assert.strictEqual(caseExpired('20261225-' + 'a'.repeat(22), now), false);
  assert.strictEqual(caseExpired('20261217-' + 'a'.repeat(22), now), true);
  assert.strictEqual(caseExpired('nonsense', now), true);
  assert.strictEqual(caseDay('20261225-' + 'a'.repeat(22)), '25/12/2026');
});

test('sealed cases open only with the right key and id', async () => {
  const { casePlain, caseSeal, caseOpen, caseSealedSize } = loadCore();
  const payload = crypto.randomBytes(5000);
  const plain = casePlain({ v: 1, name: 'ANON-AB12CD.edf', fmt: 'dz1', gz: true }, new Uint8Array(payload));
  const id = ID(dayOffset(7)), other = ID(dayOffset(6));
  const s = await caseSeal(plain, id);
  assert.match(s.key, /^[A-Za-z0-9_-]{43}$/);
  assert.strictEqual(s.bytes.length, caseSealedSize(plain.length));
  assert.deepStrictEqual([...s.bytes.subarray(0, 4)], [0x4c, 0x45, 0x43, 0x31]);
  const o = await caseOpen(s.bytes, s.key, id);
  assert.deepStrictEqual(o.meta, { v: 1, name: 'ANON-AB12CD.edf', fmt: 'dz1', gz: true });
  assert.ok(Buffer.from(o.payload).equals(payload));
  // the same plaintext never seals to the same bytes or key
  const s2 = await caseSeal(plain, id);
  assert.notStrictEqual(s2.key, s.key);
  assert.ok(!Buffer.from(s2.bytes).equals(Buffer.from(s.bytes)));
  const corrupt = (p) => assert.rejects(p, (e) => e.code === 'case_corrupt');
  await corrupt(caseOpen(s.bytes, s2.key, id));                       // wrong key
  await corrupt(caseOpen(s.bytes, s.key, other));                     // file moved to another id
  const t = s.bytes.slice(); t[100] ^= 1; await corrupt(caseOpen(t, s.key, id)); // tampered
  await corrupt(caseOpen(s.bytes.subarray(0, 40), s.key, id));        // truncated
  await corrupt(caseOpen(s.bytes, 'short', id));
  await assert.rejects(caseSeal(plain, '../c/x'));
});

test('sealed cases reject unsafe names in the header', async () => {
  const { casePlain, caseSeal, caseOpen } = loadCore();
  for (const name of ['../x.edf', 'a/b.edf', 'x.html', '<b>.edf', '']) {
    const s = await caseSeal(casePlain({ v: 1, name }, new Uint8Array(10)), ID(dayOffset(1)));
    await assert.rejects(caseOpen(s.bytes, s.key, ID(dayOffset(1))), (e) => e.code === 'case_corrupt', name);
  }
});

test('transport protocol: hello only from casos.leitoreeg.app through our frame', () => {
  const { caseHelloOk, caseReply, CASE_MAX } = loadCore();
  const frame = {};
  const ok = { origin: 'https://casos.leitoreeg.app', source: frame, data: { type: 'casos:hello', v: 1, page: 'enviar' } };
  assert.ok(caseHelloOk(ok, frame));
  assert.ok(!caseHelloOk({ ...ok, origin: 'https://evil.example' }, frame));
  assert.ok(!caseHelloOk({ ...ok, origin: 'https://leitoreeg.app' }, frame));
  assert.ok(!caseHelloOk({ ...ok, source: {} }, frame));
  assert.ok(!caseHelloOk({ ...ok, data: { type: 'casos:hello', v: 2, page: 'enviar' } }, frame));
  assert.ok(!caseHelloOk({ ...ok, data: { type: 'casos:hello', v: 1, page: 'other' } }, frame));
  assert.ok(caseReply({ type: 'reserved', v: 1, id: '20261225-' + 'a'.repeat(22) }));
  assert.ok(!caseReply({ type: 'reserved', v: 1, id: '../x' }));
  assert.ok(caseReply({ type: 'progress', v: 1, p: 0.5 }) && !caseReply({ type: 'progress', v: 1, p: 2 }));
  assert.ok(caseReply({ type: 'data', v: 1, bytes: new ArrayBuffer(10) }));
  assert.ok(!caseReply({ type: 'data', v: 1, bytes: new ArrayBuffer(0) }));
  assert.ok(!caseReply({ type: 'data', v: 1, bytes: new Uint8Array(10) }));
  assert.ok(caseReply({ type: 'error', v: 1, code: 'quota' }) && !caseReply({ type: 'error', v: 1, code: '<img>' }));
  assert.strictEqual(CASE_MAX, 40 * 1024 * 1024);
});

test('reader CSP: still no network access, frames only the transport origin', () => {
  const yml = fs.readFileSync(path.join(root, 'customHttp.yml'), 'utf8');
  assert.match(yml, /connect-src 'none';/);
  assert.match(yml, /frame-src https:\/\/casos\.leitoreeg\.app;/);
  assert.match(yml, /frame-ancestors https:\/\/corticalis\.com\.br;/);
});

test('transport pages: fixed parent origin, no key, CSP limited to the bucket and upload URL', () => {
  for (const page of ['enviar', 'baixar']) {
    const src = fs.readFileSync(path.join(root, 'share', 'site', page + '.html'), 'utf8');
    assert.match(src, /const PARENT = 'https:\/\/leitoreeg\.app';/);
    assert.match(src, /e\.origin !== PARENT \|\| e\.source !== window\.parent/);
    assert.doesNotMatch(src, /location\.hash|\.key\b|localStorage|document\.cookie/);
    assert.doesNotMatch(src, /<style|style=/);
  }
  const tpl = fs.readFileSync(path.join(root, 'share', 'cloudformation.yaml'), 'utf8');
  assert.match(tpl, /connect-src 'self' \$\{UploadUrl\.FunctionUrl\} https:\/\/\$\{CasesBucket\.RegionalDomainName\};/);
  assert.match(tpl, /frame-ancestors https:\/\/leitoreeg\.app https:\/\/corticalis\.com\.br"/);
  assert.match(tpl, /BlockPublicPolicy: true/);
});

// CloudFront Function: evaluated as plain JavaScript (cloudfront-js-2.0 is a subset).
function edge() {
  const src = fs.readFileSync(path.join(root, 'share', 'edge', 'viewer-request.js'), 'utf8');
  return new Function(src + ';return handler')();
}
const req = (uri, method = 'GET') => ({ request: { uri, method, querystring: { a: { value: '1' } }, headers: {} } });

test('edge function: serves only the two pages and well-formed, unexpired case ids', () => {
  const h = edge();
  assert.strictEqual(h(req('/enviar')).uri, '/site/enviar.html');
  assert.strictEqual(h(req('/baixar')).uri, '/site/baixar.html');
  const live = '/c/' + ID(dayOffset(3)), today = '/c/' + ID(dayOffset(0)), old = '/c/' + ID(dayOffset(-1));
  assert.strictEqual(h(req(live)).uri, live);
  assert.deepStrictEqual(h(req(live)).querystring, {});
  assert.strictEqual(h(req(today)).uri, today);
  assert.strictEqual(h(req(old)).statusCode, 410);
  for (const bad of ['/', '/site/enviar.html', '/c/', '/c/x', '/c/' + ID(dayOffset(3)) + '/x', '/c/../site/enviar.html', '/index.html'])
    assert.strictEqual(h(req(bad)).statusCode, 404, bad);
  assert.strictEqual(h(req(live, 'PUT')).statusCode, 405);
});

// Upload function, with a fake DynamoDB that implements the conditional counters.
async function lambda() { return import(path.join(root, 'share', 'lambda', 'index.mjs')); }
function fakeDDB() {
  const items = new Map(), records = new Map();
  return { items, records, put: async (p) => { records.set(p.Item.id.S, p.Item); }, update: async (p) => {
    const pk = p.Key.pk.S, it = items.get(pk) || { n: 0, b: 0 }, v = p.ExpressionAttributeValues;
    const lim = +v[':lim'].N, limb = v[':limb'] ? +v[':limb'].N : Infinity;
    if (items.has(pk) && !(it.n < lim && it.b <= limb)) throw Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
    items.set(pk, { n: it.n + 1, b: it.b + +v[':s'].N, ttl: +v[':ttl'].N });
  } };
}
const env = { BUCKET: 'leitoreeg-casos-123', REGION: 'sa-east-1', TABLE: 't', RECORDS: 'r', SALT: 's'.repeat(32), ORIGIN: 'https://casos.leitoreeg.app', DAYS: '7', IP_HOUR: '3', IP_DAY: '5', ALL_DAY: '100' };
const creds = async () => ({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', sessionToken: 'tok' });
const ev = (body, o = {}) => ({ headers: { origin: 'https://casos.leitoreeg.app', ...(o.headers || {}) }, body: JSON.stringify(body),
  requestContext: { http: { method: o.method || 'POST', sourceIp: o.ip || '198.51.100.7' } } });

test('upload function: checks origin, method and size, then signs a POST for exactly that size', async () => {
  const { makeHandler } = await lambda();
  const now = new Date('2026-12-18T21:30:00Z');
  const ddb = fakeDDB();
  const h = makeHandler({ env, ddb, creds, now: () => now });
  assert.strictEqual((await h(ev({ size: 1000 }, { headers: { origin: 'https://evil.example' } }))).statusCode, 403);
  assert.strictEqual((await h(ev({ size: 1000 }, { method: 'GET' }))).statusCode, 405);
  assert.strictEqual((await h(ev({ size: 'x' }))).statusCode, 400);
  assert.strictEqual((await h(ev({ size: 40 * 1024 * 1024 + 33 }))).statusCode, 413);
  const r = await h(ev({ size: 123456 }));
  assert.strictEqual(r.statusCode, 200);
  const j = JSON.parse(r.body);
  assert.match(j.id, /^20261225-[A-Za-z0-9_-]{22}$/);
  assert.strictEqual(j.url, 'https://leitoreeg-casos-123.s3.sa-east-1.amazonaws.com/');
  assert.strictEqual(j.fields.key, 'c/' + j.id);
  assert.strictEqual(j.fields['x-amz-credential'], 'AKIDEXAMPLE/20261218/sa-east-1/s3/aws4_request');
  assert.strictEqual(j.fields['x-amz-date'], '20261218T213000Z');
  assert.strictEqual(j.fields['x-amz-security-token'], 'tok');
  const policy = JSON.parse(Buffer.from(j.fields.policy, 'base64').toString());
  assert.strictEqual(policy.expiration, '2026-12-18T21:35:00.000Z');
  assert.deepStrictEqual(policy.conditions.find((c) => Array.isArray(c)), ['content-length-range', 123456, 123456]);
  assert.deepStrictEqual(policy.conditions.find((c) => c.key), { key: 'c/' + j.id });
  assert.deepStrictEqual(policy.conditions.find((c) => c.bucket), { bucket: 'leitoreeg-casos-123' });
  // independent SigV4 signature of the policy
  const hm = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const k = hm(hm(hm(hm('AWS4wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', '20261218'), 'sa-east-1'), 's3'), 'aws4_request');
  assert.strictEqual(j.fields['x-amz-signature'], hm(k, j.fields.policy).toString('hex'));
  assert.doesNotMatch(r.body, /198\.51\.100\.7/);
  // access record for the Marco Civil (art. 15): only accepted uploads, kept for 183 days
  assert.strictEqual(ddb.records.size, 1);
  const rec = ddb.records.get(j.id);
  assert.deepStrictEqual({ ip: rec.ip.S, at: rec.at.S, size: rec.size.N }, { ip: '198.51.100.7', at: '2026-12-18T21:30:00.000Z', size: '123456' });
  assert.strictEqual(+rec.ttl.N, Math.floor(now.getTime() / 1000) + 183 * 86400);
});

test('upload function: no access record, no upload', async () => {
  const { makeHandler } = await lambda();
  const ddb = fakeDDB();
  ddb.put = async () => { throw Object.assign(new Error('x'), { name: 'ProvisionedThroughputExceededException' }); };
  const h = makeHandler({ env, ddb, creds });
  assert.strictEqual((await h(ev({ size: 1000 }))).statusCode, 500);
});

test('upload function: per-IP and global quotas', async () => {
  const { makeHandler } = await lambda();
  let t = new Date('2026-12-18T10:00:00Z');
  const ddb = fakeDDB();
  const h = makeHandler({ env, ddb, creds, now: () => t });
  for (let i = 0; i < 3; i++) assert.strictEqual((await h(ev({ size: 1000 }))).statusCode, 200);
  assert.strictEqual((await h(ev({ size: 1000 }))).statusCode, 429);          // 3 per hour
  assert.strictEqual((await h(ev({ size: 1000 }, { ip: '203.0.113.9' }))).statusCode, 200);
  t = new Date('2026-12-18T11:00:00Z');
  assert.strictEqual((await h(ev({ size: 1000 }))).statusCode, 200);
  assert.strictEqual((await h(ev({ size: 1000 }))).statusCode, 200);
  assert.strictEqual((await h(ev({ size: 1000 }))).statusCode, 429);          // 5 per day
  for (const k of ddb.items.keys()) assert.doesNotMatch(k, /198|203/);       // quota counters hold only IP hashes
  assert.strictEqual(ddb.records.size, 6);                                     // one access record per accepted upload
  const g = makeHandler({ env: { ...env, ALL_DAY: '100', ALL_DAY_BYTES: '5000' }, ddb: fakeDDB(), creds, now: () => t });
  assert.strictEqual((await g(ev({ size: 3000 }, { ip: '1.1.1.1' }))).statusCode, 200);
  assert.strictEqual((await g(ev({ size: 3000 }, { ip: '2.2.2.2' }))).statusCode, 503); // 5000 bytes per day in total
});
