import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
// Arbitrary constant so two app instances never migrate at the same time.
const LOCK_ID = 727_271;

/**
 * Minimal forward-only migration runner. Every pending *.sql file in
 * /migrations runs in file-name order, all inside one transaction.
 *
 * The lock is a transaction-level advisory lock, released at COMMIT or
 * ROLLBACK. That also works through Neon's pooled ("-pooler") URL, where a
 * session-level lock could end up held forever by a pooled connection.
 */
export async function migrate(pool, { log = console.log } = {}) {
  const client = await pool.connect();
  let broken = null;
  try {
    await client.query('BEGIN');
    try {
      // Never wait forever for another instance that is migrating.
      await client.query("SET LOCAL lock_timeout = '60s'");
      await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_ID]);
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          name       text PRIMARY KEY,
          applied_at timestamptz NOT NULL DEFAULT now()
        )`);
      const { rows } = await client.query('SELECT name FROM schema_migrations');
      const applied = new Set(rows.map((r) => r.name));
      const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();

      const ran = [];
      for (const file of files) {
        if (applied.has(file)) continue;
        const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
        try {
          await client.query(sql);
        } catch (err) {
          throw new Error(`Migration ${file} failed: ${err.message}`);
        }
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        ran.push(file);
      }
      await client.query('COMMIT');
      for (const file of ran) log(`[db] applied migration ${file}`);
      return ran;
    } catch (err) {
      await client.query('ROLLBACK').catch((rollbackErr) => {
        broken = rollbackErr;
      });
      throw err;
    }
  } finally {
    client.release(broken ?? undefined);
  }
}

// `npm run migrate`
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { loadConfig } = await import('../config.js');
  const { createPool } = await import('./pool.js');
  const config = loadConfig();
  const pool = createPool(config.database);
  try {
    const ran = await migrate(pool);
    console.log(ran.length ? `Done: ${ran.length} migration(s) applied.` : 'Database is up to date.');
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
