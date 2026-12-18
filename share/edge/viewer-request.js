// CloudFront Function (cloudfront-js-2.0), viewer request, for https://casos.leitoreeg.app.
// Serves only the two transport pages and sealed cases; everything else is 404.
// A case id starts with its last valid day (UTC, YYYYMMDD): after that day the answer is 410,
// even before the S3 lifecycle rule deletes the object.
var ID = /^\/c\/(\d{8})-[A-Za-z0-9_-]{22}$/;

function reply(code, text) {
  return { statusCode: code, statusDescription: text, headers: { 'cache-control': { value: 'no-store' } } };
}

function today() {
  var d = new Date();
  var m = d.getUTCMonth() + 1, day = d.getUTCDate();
  return '' + d.getUTCFullYear() + (m < 10 ? '0' : '') + m + (day < 10 ? '0' : '') + day;
}

function handler(event) {
  var req = event.request;
  var uri = req.uri;
  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, 'Method Not Allowed');
  if (uri === '/enviar') { req.uri = '/site/enviar.html'; req.querystring = {}; return req; }
  if (uri === '/baixar') { req.uri = '/site/baixar.html'; req.querystring = {}; return req; }
  var m = ID.exec(uri);
  if (m) {
    if (today() > m[1]) return reply(410, 'Gone');
    req.querystring = {};
    return req;
  }
  return reply(404, 'Not Found');
}
