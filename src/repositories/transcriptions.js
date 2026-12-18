/**
 * Data access for transcriptions. All SQL lives here; routes and the
 * realtime socket only talk to this module.
 */

const COLUMNS = `id, title, text, language, provider, model, duration_ms AS "durationMs",
                 created_at AS "createdAt", updated_at AS "updatedAt"`;

/** Escape LIKE wildcards so a search for "50%" matches literally. */
const likePattern = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function createTranscriptionRepository(pool) {
  return {
    async list({ q, language, provider, limit = 20, offset = 0 } = {}) {
      const where = [];
      const params = [];
      if (q) {
        params.push(likePattern(q));
        where.push(`(title ILIKE $${params.length} OR text ILIKE $${params.length})`);
      }
      if (language) {
        params.push(language);
        where.push(`language = $${params.length}`);
      }
      if (provider) {
        params.push(provider);
        where.push(`provider = $${params.length}`);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

      const countResult = await pool.query(`SELECT count(*)::int AS total FROM transcriptions ${whereSql}`, params);
      params.push(limit, offset);
      const { rows } = await pool.query(
        `SELECT ${COLUMNS} FROM transcriptions ${whereSql}
         ORDER BY created_at DESC, id
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { items: rows, total: countResult.rows[0].total, limit, offset };
    },

    async get(id) {
      const { rows } = await pool.query(`SELECT ${COLUMNS} FROM transcriptions WHERE id = $1`, [id]);
      if (!rows[0]) return null;
      const segments = await pool.query(
        `SELECT position, text, start_ms AS "startMs", end_ms AS "endMs", language
           FROM transcription_segments WHERE transcription_id = $1 ORDER BY position`,
        [id],
      );
      return { ...rows[0], segments: segments.rows };
    },

    /** Insert a transcription and (optionally) its segments atomically. */
    async create({ title, text = '', language, provider = 'manual', model = null, durationMs = 0, segments = [] }) {
      const client = await pool.connect();
      let broken = null;
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          `INSERT INTO transcriptions (title, text, language, provider, model, duration_ms)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`,
          [title, text, language, provider, model, Math.max(0, Math.round(durationMs))],
        );
        const row = rows[0];
        if (segments.length) {
          const values = [];
          const params = [row.id];
          segments.forEach((s, i) => {
            params.push(i, s.text, Math.round(s.startMs ?? 0), Math.round(s.endMs ?? 0), s.language ?? null);
            const b = params.length - 5;
            values.push(`($1, $${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5})`);
          });
          await client.query(
            `INSERT INTO transcription_segments (transcription_id, position, text, start_ms, end_ms, language)
             VALUES ${values.join(', ')}`,
            params,
          );
        }
        await client.query('COMMIT');
        return { ...row, segments: segments.map((s, i) => ({ position: i, ...s })) };
      } catch (err) {
        // If ROLLBACK fails too, the connection is broken: drop it from the pool
        // and still report the original error.
        await client.query('ROLLBACK').catch((rollbackErr) => {
          broken = rollbackErr;
        });
        throw err;
      } finally {
        client.release(broken ?? undefined);
      }
    },

    /** Partial update of the editable fields. Returns null when the row does not exist. */
    async update(id, patch) {
      const fields = { title: 'title', text: 'text', language: 'language' };
      const sets = [];
      const params = [id];
      for (const [key, column] of Object.entries(fields)) {
        if (patch[key] !== undefined) {
          params.push(patch[key]);
          sets.push(`${column} = $${params.length}`);
        }
      }
      if (!sets.length) return this.get(id);
      const { rows } = await pool.query(
        `UPDATE transcriptions SET ${sets.join(', ')} WHERE id = $1 RETURNING ${COLUMNS}`,
        params,
      );
      return rows[0] ?? null;
    },

    async remove(id) {
      const { rowCount } = await pool.query('DELETE FROM transcriptions WHERE id = $1', [id]);
      return rowCount > 0;
    },

    async stats() {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS total,
                coalesce(sum(duration_ms), 0)::bigint AS "totalDurationMs"
           FROM transcriptions`,
      );
      return { total: rows[0].total, totalDurationMs: Number(rows[0].totalDurationMs) };
    },
  };
}
