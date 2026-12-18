import { Router } from 'express';
import { z } from 'zod';

const uuid = z.string().uuid();
const language = z.string().trim().min(2).max(16);

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  language: language.optional(),
  provider: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const createBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  text: z.string().max(100_000).default(''),
  language: language.default('hi'),
});

const updateBody = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    text: z.string().max(100_000).optional(),
    language: language.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'Provide at least one of title, text, language' });

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const parse = (schema, input) => {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new HttpError(400, 'Validation failed', result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return result.data;
};

export const titleFromText = (text, fallback = 'Untitled transcription') => {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}...` : clean;
};

export function transcriptionsRouter(repo) {
  const router = Router();

  router.get('/', async (req, res) => {
    res.json(await repo.list(parse(listQuery, req.query)));
  });

  router.get('/stats', async (_req, res) => {
    res.json(await repo.stats());
  });

  router.get('/:id', async (req, res) => {
    const id = parse(uuid, req.params.id);
    const row = await repo.get(id);
    if (!row) throw new HttpError(404, 'Transcription not found');
    res.json(row);
  });

  router.post('/', async (req, res) => {
    const body = parse(createBody, req.body ?? {});
    const row = await repo.create({ ...body, title: body.title ?? titleFromText(body.text), provider: 'manual' });
    res.status(201).json(row);
  });

  router.patch('/:id', async (req, res) => {
    const id = parse(uuid, req.params.id);
    const row = await repo.update(id, parse(updateBody, req.body ?? {}));
    if (!row) throw new HttpError(404, 'Transcription not found');
    res.json(row);
  });

  router.delete('/:id', async (req, res) => {
    const id = parse(uuid, req.params.id);
    if (!(await repo.remove(id))) throw new HttpError(404, 'Transcription not found');
    res.status(204).end();
  });

  return router;
}
