import type { AppConfig, Engine, Stats, Transcription, TranscriptionList } from './types';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = Array.isArray(data.details) ? `: ${data.details.map((d: { message: string }) => d.message).join(', ')}` : '';
    throw new ApiError(res.status, `${data.error ?? `Request failed (${res.status})`}${detail}`);
  }
  return data as T;
}

export const api = {
  config: () => request<AppConfig>('GET', '/config'),
  engines: () => request<{ defaultEngine: string; engines: Engine[] }>('GET', '/engines'),
  warmup: (id: string) => request<Engine>('POST', `/engines/${encodeURIComponent(id)}/warmup`),
  list: (params: { q?: string; language?: string; provider?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    return request<TranscriptionList>('GET', `/transcriptions?${qs}`);
  },
  stats: () => request<Stats>('GET', '/transcriptions/stats'),
  get: (id: string) => request<Transcription>('GET', `/transcriptions/${id}`),
  create: (body: { title?: string; text: string; language: string }) => request<Transcription>('POST', '/transcriptions', body),
  update: (id: string, body: Partial<Pick<Transcription, 'title' | 'text' | 'language'>>) =>
    request<Transcription>('PATCH', `/transcriptions/${id}`, body),
  remove: (id: string) => request<void>('DELETE', `/transcriptions/${id}`),
};
