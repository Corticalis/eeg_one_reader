// Upload function for case links (docs/SHARING.md), exposed as a Lambda function URL.
// It never sees exam data: it receives only the size of a sealed case, checks the quotas and
// answers with a new case id and a one-time pre-signed S3 POST for exactly that many bytes.
//
// Every accepted upload is also recorded (case id, IP address, time, size) in a separate table for
// 6 months, as access records required by the Marco Civil da Internet (Lei 12.965/2014, art. 15).
// The quota counters keep using salted IP hashes.
//
// Environment: BUCKET, REGION, TABLE, RECORDS, RECORD_DAYS, SALT, ORIGIN (https://casos.leitoreeg.app),
// MAX_BYTES, DAYS, IP_HOUR, IP_DAY, ALL_DAY, ALL_DAY_BYTES.
import crypto from 'node:crypto';

const POST_TTL_S = 300;

export const conf = (env) => ({
  bucket: env.BUCKET, region: env.REGION || 'sa-east-1', table: env.TABLE, salt: env.SALT || '',
  records: env.RECORDS, recordDays: +env.RECORD_DAYS || 183,
  origin: env.ORIGIN || 'https://casos.leitoreeg.app',
  maxBytes: +env.MAX_BYTES || 40 * 1024 * 1024 + 32, days: +env.DAYS || 7,
  ipHour: +env.IP_HOUR || 10, ipDay: +env.IP_DAY || 30, allDay: +env.ALL_DAY || 300, allDayBytes: +env.ALL_DAY_BYTES || 5 * 1024 ** 3,
});

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const b64u = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Case id: last valid day (UTC) + 128 random bits. Day 0 counts, so DAYS=7 means up to 7 full days.
export function newId(now, days, rnd = crypto.randomBytes) {
  return ymd(new Date(now.getTime() + days * 86400e3)) + '-' + b64u(rnd(16));
}

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// SigV4-signed browser-based POST policy (https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-HTTPPOSTConstructPolicy.html)
export function presignPost({ bucket, region, key, size, now, creds }) {
  const day = ymd(now), amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const credential = `${creds.accessKeyId}/${day}/${region}/s3/aws4_request`;
  const fields = {
    key, 'Content-Type': 'application/octet-stream',
    'x-amz-algorithm': 'AWS4-HMAC-SHA256', 'x-amz-credential': credential, 'x-amz-date': amzDate,
  };
  if (creds.sessionToken) fields['x-amz-security-token'] = creds.sessionToken;
  const policy = {
    expiration: new Date(now.getTime() + POST_TTL_S * 1000).toISOString(),
    conditions: [{ bucket }, ['content-length-range', size, size], ...Object.entries(fields).map(([k, v]) => ({ [k]: v }))],
  };
  const policyB64 = Buffer.from(JSON.stringify(policy)).toString('base64');
  const kDate = hmac('AWS4' + creds.secretAccessKey, day), kRegion = hmac(kDate, region), kService = hmac(kRegion, 's3'), kSign = hmac(kService, 'aws4_request');
  fields.policy = policyB64;
  fields['x-amz-signature'] = hmac(kSign, policyB64).toString('hex');
  return { url: `https://${bucket}.s3.${region}.amazonaws.com/`, fields };
}

const res = (status, body) => ({
  statusCode: status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  body: JSON.stringify(body),
});

// Atomic counters in DynamoDB; each item expires by TTL a day after its window.
async function bump(ddb, table, pk, size, limN, limB, ttl) {
  const names = { '#n': 'n', '#b': 'b', '#t': 'ttl' };
  const values = { ':one': { N: '1' }, ':s': { N: String(size) }, ':lim': { N: String(limN) }, ':ttl': { N: String(ttl) } };
  let cond = 'attribute_not_exists(#n) OR #n < :lim';
  if (limB != null) { values[':limb'] = { N: String(limB - size) }; cond = 'attribute_not_exists(#n) OR (#n < :lim AND #b <= :limb)'; }
  try {
    await ddb.update({ TableName: table, Key: { pk: { S: pk } }, UpdateExpression: 'ADD #n :one, #b :s SET #t = :ttl',
      ConditionExpression: cond, ExpressionAttributeNames: names, ExpressionAttributeValues: values });
    return true;
  } catch (e) {
    if (e && e.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

export function makeHandler({ env, ddb, creds, now = () => new Date(), rnd }) {
  const c = conf(env);
  return async (event) => {
    const h = event.headers || {};
    if ((event.requestContext?.http?.method || '') !== 'POST') return res(405, { error: 'method' });
    if (h.origin !== c.origin) return res(403, { error: 'origin' });
    let size;
    try { size = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body || '').size; } catch (e) { return res(400, { error: 'body' }); }
    if (!Number.isInteger(size) || size < 33) return res(400, { error: 'size' });
    if (size > c.maxBytes) return res(413, { error: 'too_large' });
    const t = now(), day = ymd(t), hour = t.toISOString().slice(0, 13).replace(/\D/g, '');
    const ip = event.requestContext?.http?.sourceIp || '';
    const who = b64u(crypto.createHash('sha256').update(c.salt + '|' + day + '|' + ip).digest()).slice(0, 22);
    const ttl = Math.floor(t.getTime() / 1000) + 2 * 86400;
    try {
      if (!(await bump(ddb, c.table, `all#${day}`, size, c.allDay, c.allDayBytes, ttl))) return res(503, { error: 'busy' });
      if (!(await bump(ddb, c.table, `ip#${who}#${hour}`, size, c.ipHour, null, ttl))) return res(429, { error: 'quota' });
      if (!(await bump(ddb, c.table, `ip#${who}#${day}`, size, c.ipDay, null, ttl))) return res(429, { error: 'quota' });
    } catch (e) {
      console.error('quota', e && e.name);
      return res(500, { error: 'server' });
    }
    const id = newId(t, c.days, rnd);
    // Access record (Marco Civil, art. 15): no record, no upload.
    try {
      await ddb.put({ TableName: c.records, Item: {
        id: { S: id }, ip: { S: ip }, at: { S: t.toISOString() }, size: { N: String(size) },
        ttl: { N: String(Math.floor(t.getTime() / 1000) + c.recordDays * 86400) } },
      ConditionExpression: 'attribute_not_exists(id)' });
    } catch (e) {
      console.error('record', e && e.name);
      return res(500, { error: 'server' });
    }
    const post = presignPost({ bucket: c.bucket, region: c.region, key: 'c/' + id, size, now: t, creds: await creds() });
    return res(200, { id, url: post.url, fields: post.fields });
  };
}

// Lambda runtime wiring: the AWS SDK v3 DynamoDB client ships with the Node.js runtime.
let real = null;
export const handler = async (event) => {
  if (!real) {
    const { DynamoDBClient, UpdateItemCommand, PutItemCommand } = await import('@aws-sdk/client-dynamodb');
    const client = new DynamoDBClient({});
    real = makeHandler({
      env: process.env,
      ddb: { update: (p) => client.send(new UpdateItemCommand(p)), put: (p) => client.send(new PutItemCommand(p)) },
      creds: async () => ({ accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY, sessionToken: process.env.AWS_SESSION_TOKEN }),
    });
  }
  return real(event);
};
