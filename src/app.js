import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transcriptionsRouter, HttpError } from './routes/transcriptions.js';
import { LANGUAGES } from './stt/index.js';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');
// Short Hindi, English and mixed clips, used by the "Try a sample" buttons.
const SAMPLES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../test/fixtures');

function noCacheHtml(res, file) {
  if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
}

export function createApp({ pool, repo, engines, config }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res) => {
    let database = 'ok';
    try {
      await pool.query('SELECT 1');
    } catch {
      database = 'unreachable';
    }
    res.status(database === 'ok' ? 200 : 503).json({ status: database === 'ok' ? 'ok' : 'degraded', database, provider: engines.defaultId });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      defaultEngine: engines.defaultId,
      engines: engines.list(),
      languages: LANGUAGES,
      defaultLanguage: config.stt.defaultLanguage,
      sampleRate: 16000,
    });
  });

  app.get('/api/engines', (_req, res) => res.json({ defaultEngine: engines.defaultId, engines: engines.list() }));

  // Start loading an engine's model ahead of the first recording.
  app.post('/api/engines/:id/warmup', (req, res) => {
    const provider = engines.get(req.params.id);
    const info = engines.describe(req.params.id);
    if (!info) throw new HttpError(404, 'Unknown engine');
    if (provider?.warmup) provider.warmup().catch(() => {}); // the outcome shows in the engine's status
    res.status(202).json(engines.describe(req.params.id));
  });

  app.use('/api/samples', express.static(SAMPLES_DIR, { index: false, maxAge: '1h', extensions: false }));
  app.use('/api/transcriptions', transcriptionsRouter(repo));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  // The React app (web/), built into web/dist. Unknown paths get index.html
  // so client-side routes like /library work on reload.
  app.use(express.static(WEB_DIR, { index: 'index.html', maxAge: '1h', setHeaders: noCacheHtml }));
  app.get(/^\/(?!api\/|ws\/).*/, (_req, res, next) => {
    res.sendFile(path.join(WEB_DIR, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }, (err) => {
      if (err) next(new HttpError(404, 'The web app is not built. Run "pnpm build" (or use the prebuilt web/dist from the zip).'));
    });
  });

  // Express 5 forwards rejected promises from async handlers here.
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') err = new HttpError(400, 'Request body is not valid JSON');
    const status = err.status ?? 500;
    if (status >= 500) console.error('[http]', err);
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : err.message, details: err.details });
  });

  return app;
}
