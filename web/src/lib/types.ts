export type EngineState = 'idle' | 'starting' | 'ready' | 'needs-setup' | 'error';

export interface Engine {
  id: string;
  name: string;
  kind: 'local' | 'cloud' | 'self-hosted' | 'test' | string;
  blurb: string;
  model: string | null;
  streaming: boolean;
  default: boolean;
  available: boolean;
  state: EngineState;
  detail: string;
}

export interface Language {
  code: string;
  label: string;
}

export interface AppConfig {
  defaultEngine: string;
  engines: Engine[];
  languages: Language[];
  defaultLanguage: string;
  sampleRate: number;
}

export interface Segment {
  position?: number;
  text: string;
  startMs: number;
  endMs: number;
  language?: string | null;
}

export interface Transcription {
  id: string;
  title: string;
  text: string;
  language: string;
  provider: string;
  model: string | null;
  durationMs: number | null;
  createdAt: string;
  updatedAt: string;
  segments?: Segment[];
}

export interface TranscriptionList {
  items: Transcription[];
  total: number;
  limit: number;
  offset: number;
}

export interface Stats {
  total: number;
  totalDurationMs: number;
}
