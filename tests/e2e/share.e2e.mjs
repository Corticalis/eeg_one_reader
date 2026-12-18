// End-to-end check of case links in a real browser (Chromium via Playwright), with no network:
// https://leitoreeg.app and https://casos.leitoreeg.app are served from this repository with their
// real CSP headers, and the upload function and the S3 bucket are emulated in-process.
// Run: node tests/e2e/share.e2e.mjs   (needs the 'playwright' package; not part of CI)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { makeHandler } = await import(path.join(root, 'share', 'lambda', 'index.mjs'));

const LAMBDA = 'https://fake123.lambda-url.sa-east-1.on.aws/';
const BUCKET_HOST = 'leitoreeg-casos-1.s3.sa-east-1.amazonaws.com';
const readerCSP = read('customHttp.yml').match(/Content-Security-Policy\n\s+value: >-\n([\s\S]*?)\n\s+- key:/)[1].split('\n').map((s) => s.trim()).join(' ');
const tpl = read('share/cloudformation.yaml');
const pageCSP = tpl.match(/ContentSecurityPolicy: !Sub "([^"]+)"/)[1]
  .replace('${UploadUrl.FunctionUrl}', LAMBDA).replace('${CasesBucket.RegionalDomainName}', BUCKET_HOST);
const edge = new Function(read('share/edge/viewer-request.js') + ';return handler')();
const store = new Map();
const items = new Map();
const ddb = { put: async () => {}, update: async (p) => { const k = p.Key.pk.S, it = items.get(k) || { n: 0 }; items.set(k, { n: it.n + 1 }); } };
const lambda = makeHandler({ env: { BUCKET: 'leitoreeg-casos-1', REGION: 'sa-east-1', TABLE: 't', SALT: 'x'.repeat(32) }, ddb,
  creds: async () => ({ accessKeyId: 'AKID', secretAccessKey: 'SECRET' }) });
const seen = { lambda: [], s3: [] };

function multipart(body, ctype) {
  const b = '--' + /boundary=(.+)$/.exec(ctype)[1];
  const parts = body.toString('latin1').split(b).slice(1, -1);
  const out = {};
  for (const p of parts) {
    const [head, ...rest] = p.split('\r\n\r\n');
    const name = /name="([^"]+)"/.exec(head)[1];
    out[name] = Buffer.from(rest.join('\r\n\r\n').slice(0, -2), 'latin1');
  }
  return out;
}

async function wire(context) {
  await context.route('**/*', async (route) => {
    const r = route.request(), u = new URL(r.url());
    if (u.origin === 'https://leitoreeg.app') {
      if (u.pathname !== '/') return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: read('app/index.html'),
        headers: { 'content-security-policy': readerCSP, 'referrer-policy': 'no-referrer' } });
    }
    if (u.origin === 'https://casos.leitoreeg.app') {
      const res = edge({ request: { uri: u.pathname, method: r.method(), querystring: {}, headers: {} } });
      if (res.statusCode) return route.fulfill({ status: res.statusCode, body: '' });
      if (res.uri.startsWith('/site/')) {
        let body = read('share' + res.uri);
        body = body.replace('<meta name="upload-url" content="">', `<meta name="upload-url" content="${LAMBDA}">`);
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body, headers: { 'content-security-policy': pageCSP } });
      }
      const data = store.get(res.uri.slice(1));
      if (!data) return route.fulfill({ status: 403, body: '' });
      return route.fulfill({ status: 200, body: data, headers: { 'content-type': 'application/octet-stream', 'content-length': String(data.length) } });
    }
    const cors = { 'access-control-allow-origin': 'https://casos.leitoreeg.app', 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type' };
    if (r.url() === LAMBDA) {
      if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const h = await r.allHeaders();
      seen.lambda.push(r.postData());
      const out = await lambda({ headers: { origin: h.origin }, body: r.postData(), requestContext: { http: { method: 'POST', sourceIp: '1.2.3.4' } } });
      return route.fulfill({ status: out.statusCode, body: out.body, headers: { ...out.headers, ...cors } });
    }
    if (u.host === BUCKET_HOST) {
      if (r.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
      const f = multipart(r.postDataBuffer(), (await r.allHeaders())['content-type']);
      const policy = JSON.parse(Buffer.from(f.policy.toString(), 'base64').toString());
      const [, lo, hi] = policy.conditions.find((c) => Array.isArray(c));
      assert.ok(f.file.length >= lo && f.file.length <= hi, 'content-length-range');
      seen.s3.push(f.key.toString());
      store.set(f.key.toString(), f.file);
      return route.fulfill({ status: 204, headers: cors });
    }
    return route.abort();
  });
}

const browser = await chromium.launch();
const violations = [];
try {
  // 1. sender, on a computer: demo exam, excerpt of minute 0.5 to 1.5, "Gerar link"
  const a = await browser.newContext();
  await wire(a);
  const pa = await a.newPage();
  pa.on('console', (m) => { if (/Content.Security.Policy|Refused/i.test(m.text())) violations.push(m.text()); });
  await pa.goto('https://leitoreeg.app/');
  await pa.evaluate(() => { const d = document.getElementById('dlgAviso'); if (d && d.open) d.close(); });
  await pa.click('#demo');
  await pa.click('#anonbtn');
  await pa.fill('#Afrom', '0.5');
  await pa.fill('#Ato', '1.5');
  await pa.click('#Alink');
  await pa.waitForFunction(() => document.getElementById('Slink').value.startsWith('https://'), null, { timeout: 30000 });
  const link = await pa.inputValue('#Slink');
  assert.match(link, /^https:\/\/leitoreeg\.app\/#caso=\d{8}-[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
  const key = link.split('.').pop();
  assert.strictEqual(seen.s3.length, 1);
  for (const body of [...seen.lambda, ...store.values()].map(String)) assert.ok(!body.includes(key), 'key never leaves the reader');
  const sealed = [...store.values()][0];
  assert.strictEqual(sealed.subarray(0, 4).toString(), 'LEC1');
  assert.ok(!sealed.includes(Buffer.from('ANON-')), 'case is encrypted');
  await pa.screenshot({ path: '/tmp/share-sender.png' });
  console.log('sender ok:', link.replace(key, '<key>'), `${sealed.length} bytes`);

  // 2. recipient, on an iPhone: opens the link
  const b = await browser.newContext({ ...devices['iPhone 13'] });
  await wire(b);
  const pb = await b.newPage();
  pb.on('console', (m) => { if (/Content.Security.Policy|Refused/i.test(m.text())) violations.push(m.text()); });
  await pb.goto(link);
  await pb.waitForFunction(() => /ANON-/.test(document.getElementById('meta').textContent), null, { timeout: 30000 });
  assert.strictEqual(await pb.evaluate(() => location.hash), '', 'key removed from the address bar');
  assert.ok(await pb.evaluate(() => document.documentElement.classList.contains('caso')));
  assert.ok(await pb.locator('#casoIntro').isVisible(), 'case intro shown');
  const meta = await pb.textContent('#meta');
  console.log('recipient ok:', meta);
  await pb.click('#casoIntro button.pri', { timeout: 6000 });
  await pb.screenshot({ path: '/tmp/share-recipient.png' });

  // 3. a damaged link and an unknown case
  const pc = await b.newPage();
  await pc.goto(link.slice(0, -2) + 'AA');
  await pc.waitForFunction(() => /Link incompleto/.test(document.body.textContent), null, { timeout: 30000 });
  const pd = await b.newPage();
  await pd.goto(link.replace(/caso=(\d{8})-[^.]+/, 'caso=$1-' + 'Z'.repeat(22)));
  await pd.waitForFunction(() => /não encontrado/.test(document.body.textContent), null, { timeout: 30000 });
  console.log('error messages ok');
  assert.deepStrictEqual(violations, []);
  console.log('no CSP violations');
} finally {
  await browser.close();
}
