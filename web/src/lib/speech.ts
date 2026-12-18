/** Read text aloud with the browser's built-in voices (text to speech). */
export function speak(text: string, language: string, onEnd?: () => void) {
  const synth = window.speechSynthesis;
  if (!synth) return false;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const wanted = language === 'en' ? 'en' : 'hi';
  u.lang = wanted === 'hi' ? 'hi-IN' : 'en-IN';
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith(wanted));
  if (voice) u.voice = voice;
  u.rate = 1;
  u.onend = () => onEnd?.();
  u.onerror = () => onEnd?.();
  synth.speak(u);
  return true;
}

export const stopSpeaking = () => window.speechSynthesis?.cancel();

// ---------------------------------------------------------------------------
// Optional instant preview with the browser's own speech recognition.
// Chrome and Edge send this audio to their speech service (Google or
// Microsoft), so it is off unless the person turns it on. It only fills the
// live line; the saved transcript always comes from the selected engine.

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}

type RecognitionCtor = new () => RecognitionLike;

export const browserRecognitionAvailable = () =>
  Boolean((window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition);

export function startBrowserPreview(language: string, onText: (text: string) => void) {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) return null;
  let stopped = false;
  const rec = new Ctor();
  rec.lang = language === 'en' ? 'en-IN' : 'hi-IN';
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = (e) => {
    // Show only the words since the last final result: older words are covered by the engine.
    let text = '';
    for (let i = e.resultIndex; i < e.results.length; i++) text += e.results[i][0].transcript;
    onText(text.trim());
  };
  rec.onerror = (e: { error?: string }) => {
    // Blocked or unavailable: do not restart in a loop.
    if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed' || e?.error === 'audio-capture') stopped = true;
  };
  rec.onend = () => {
    if (!stopped) {
      try {
        rec.start(); // Chrome stops after a pause; keep it going.
      } catch {
        /* already started */
      }
    }
  };
  try {
    rec.start();
  } catch {
    return null;
  }
  return () => {
    stopped = true;
    rec.stop();
  };
}
