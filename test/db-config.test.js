import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSsl, createPool } from '../src/db/pool.js';

const neon = 'postgresql://user:pw@ep-cool-name-123456-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

test('Neon-style URLs (sslmode=require) turn TLS on with certificate checks', () => {
  assert.deepEqual(resolveSsl(neon, 'auto'), { rejectUnauthorized: true });
});

test('plain local URLs stay without TLS; DATABASE_SSL can force either way', () => {
  assert.equal(resolveSsl('postgres://postgres@localhost:5432/stt', 'auto'), false);
  assert.equal(resolveSsl(neon, 'false'), false);
  assert.deepEqual(resolveSsl('postgres://localhost/stt', 'true'), { rejectUnauthorized: true });
  assert.equal(resolveSsl('postgres://localhost/stt?sslmode=disable', 'auto'), false);
});

test('the pool really negotiates TLS when the URL asks for it', async (t) => {
  // Local test Postgres has no TLS, so a TLS attempt is refused: that proves TLS was requested.
  const url = (process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/stt_test') + '?sslmode=require';
  const pool = createPool({ url, ssl: 'auto', poolMax: 1 });
  try {
    await pool.query('SELECT 1');
    t.skip('test database accepts TLS; nothing to prove here');
  } catch (err) {
    if (/ECONNREFUSED/.test(err.message)) return t.skip('no test database');
    assert.match(err.message, /does not support SSL/i);
  } finally {
    await pool.end();
  }
});
