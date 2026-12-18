import http from 'node:http';
import crypto from 'node:crypto';
import 'dotenv/config';

const PORT = Number(process.env.WHISPER_PROXY_PORT || 8179);
const TARGET_HOST = '127.0.0.1';
const TARGET_PORT = Number(process.env.WHISPER_CPP_PORT || 8178);
const SECRET = process.env.WHISPER_CPP_SECRET || '';

if (!SECRET) {
  console.error('WHISPER_CPP_SECRET is required in .env');
  process.exit(1);
}

const secretBuf = Buffer.from(SECRET);

function isAuthorized(header) {
  if (typeof header !== 'string') return false;
  const buf = Buffer.from(header);
  return buf.length === secretBuf.length && crypto.timingSafeEqual(buf, secretBuf);
}

const server = http.createServer((req, res) => {
  if (!isAuthorized(req.headers['x-whisper-secret'])) {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return;
  }

  const proxy = http.request(
    { host: TARGET_HOST, port: TARGET_PORT, path: req.url, method: req.method, headers: req.headers },
    (upstream) => {
      res.writeHead(upstream.statusCode || 502, upstream.headers);
      upstream.pipe(res);
    },
  );
  proxy.on('error', (err) => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  });
  req.pipe(proxy);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Whisper auth proxy listening on http://127.0.0.1:${PORT} -> ${TARGET_HOST}:${TARGET_PORT}`);
});
