import pg from 'pg';

/**
 * Decide whether to use TLS. Neon (and most hosted Postgres) connection
 * strings carry `sslmode=require`, so "auto" follows the URL.
 */
export function resolveSsl(url, mode = 'auto') {
  const m = String(mode).toLowerCase();
  if (m === 'false' || m === 'off' || m === 'disable') return false;
  if (m === 'true' || m === 'on' || m === 'require') return { rejectUnauthorized: true };
  const sslmode = safeSearchParam(url, 'sslmode');
  if (sslmode === 'no-verify') return { rejectUnauthorized: false };
  if (sslmode && sslmode !== 'disable' && sslmode !== 'allow' && sslmode !== 'prefer') {
    return { rejectUnauthorized: true };
  }
  return false;
}

function safeSearchParam(url, key) {
  try {
    return new URL(url).searchParams.get(key);
  } catch {
    return null;
  }
}

/** Strip libpq-only params that node-postgres would otherwise reinterpret. */
function cleanUrl(url) {
  try {
    const u = new URL(url);
    for (const key of ['sslmode', 'channel_binding', 'sslrootcert']) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return url;
  }
}

export function createPool({ url, ssl = 'auto', poolMax = 10 }) {
  const pool = new pg.Pool({
    connectionString: cleanUrl(url),
    ssl: resolveSsl(url, ssl),
    max: poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  // A dropped idle client (common with serverless Postgres) must not crash the process.
  pool.on('error', (err) => console.error('[db] idle client error:', err.message));
  return pool;
}
