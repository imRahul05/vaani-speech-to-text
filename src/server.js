import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { createTranscriptionRepository } from './repositories/transcriptions.js';
import { createEngines } from './stt/index.js';
import { createApp } from './app.js';
import { attachTranscriptionSocket } from './realtime/transcription-socket.js';

/** Wire everything together. Exported so tests can start a real server. */
export async function startServer(config = loadConfig(), { warmup = true } = {}) {
  const engines = createEngines(config.stt);
  const pool = createPool(config.database);
  if (config.database.migrateOnStart) await migrate(pool, { log: () => {} });
  const repo = createTranscriptionRepository(pool);

  const app = createApp({ pool, repo, engines, config });
  const server = http.createServer(app);
  const wss = attachTranscriptionSocket(server, { engines, repo, config: config.stt });

  await new Promise((resolve) => server.listen(config.port, config.host, resolve));

  // Load the default model in the background so the first recording is fast.
  const provider = engines.default;
  if (warmup && provider.warmup) {
    provider.warmup().catch((err) => console.error(`[stt] ${provider.id} is not ready: ${err.message}`));
  }

  const close = async () => {
    // Stop whisper-server first so it is never left running, even if closing
    // the HTTP server or the database pool hangs.
    engines.close();
    for (const client of wss.clients) client.terminate();
    wss.close();
    const timeout = new Promise((resolve) => setTimeout(resolve, 5000).unref());
    await Promise.race([Promise.all([new Promise((resolve) => server.close(resolve)), pool.end().catch(() => {})]), timeout]);
  };
  return { server, port: server.address().port, provider, engines, pool, close };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const { port, provider, engines, close } = await startServer();
    const local = loadConfig().stt.whisperLocal.model;
    if (provider.id === 'whisper-local' && /tiny|base|small/i.test(local)) {
      console.warn(`[stt] ${local} is a small Whisper model and is weak at Hindi. For much better Hinglish, set STT_PROVIDER=whisper-cpp in .env and run "pnpm setup:whisper" (see README).`);
    }
    const status = engines.describe(provider.id);
    if (status.state === 'needs-setup') console.warn(`[stt] ${status.detail}`);
    const { host } = loadConfig();
    if (host !== '127.0.0.1' && host !== 'localhost') console.warn(`[http] listening on ${host}: anyone on your network can open the app and its library (there is no login).`);
    console.log(`Vaani is running on http://localhost:${port}  (default engine: ${provider.id}, model: ${provider.model})`);
    const shutdown = async () => {
      await close().catch(() => {});
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (err) {
    console.error(`Failed to start: ${err.message}`);
    process.exit(1);
  }
}
