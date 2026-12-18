import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import type { AppConfig, Engine } from './types';

const stored = (key: string) => {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
};

/** Server config plus the engine and language the person picked (remembered in localStorage). */
export function useConfig() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [engines, setEngines] = useState<Engine[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [engineId, setEngineId] = useState<string | undefined>(() => stored('vaani-engine'));
  const [language, setLanguageState] = useState<string | undefined>(() => stored('vaani-language'));

  useEffect(() => {
    api
      .config()
      .then((c) => {
        setConfig(c);
        setEngines(c.engines);
      })
      .catch((e) => setFailed(e.message));
  }, []);

  const refresh = useCallback(() => api.engines().then((r) => setEngines(r.engines)).catch(() => {}), []);

  // Poll quickly while a model is loading, slowly otherwise.
  const loading = engines.some((e) => e.state === 'starting');
  useEffect(() => {
    if (!config) return;
    const id = setInterval(refresh, loading ? 1500 : 20000);
    return () => clearInterval(id);
  }, [config, loading, refresh]);

  const known = engines.find((e) => e.id === engineId && e.available);
  const engine = known ?? engines.find((e) => e.default) ?? engines[0];
  const lang = config?.languages.some((l) => l.code === language) ? language! : (config?.defaultLanguage ?? 'hi');

  const selectEngine = (id: string) => {
    setEngineId(id);
    store('vaani-engine', id);
    const e = engines.find((x) => x.id === id);
    if (e && e.available && e.state !== 'ready') api.warmup(id).then(refresh).catch(() => {});
  };
  const setLanguage = (code: string) => {
    setLanguageState(code);
    store('vaani-language', code);
  };

  return { config, engines, engine, language: lang, selectEngine, setLanguage, refresh, failed };
}
