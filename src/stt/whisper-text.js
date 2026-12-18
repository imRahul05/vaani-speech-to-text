/**
 * Clean-up for Whisper output. Whisper is a great transcriber but it has a few
 * well-known habits on silence, noise and very short clips: it invents
 * "Thank you." or "धन्यवाद", writes tags like [BLANK_AUDIO], repeats a phrase
 * in a loop, or echoes the prompt it was given. Shared by every Whisper engine.
 */

const HALLUCINATIONS = new Set([
  'thank you', 'thank you.', 'thanks for watching', 'thanks for watching!', 'thanks for watching.',
  'you', 'bye', 'bye.', 'okay.', '...', '.', 'subscribe', 'please subscribe',
  'धन्यवाद', 'धन्यवाद।', 'शुक्रिया', 'शुक्रिया।', 'नमस्ते', 'नमस्ते।',
  'subtitles by the amara.org community',
]);

// [BLANK_AUDIO], (music), [Music], *laughs*, ♪ ... ♪
const TAGS = /\[[^\]]*\]|\((?:music|applause|laughs?|silence|inaudible|noise|speaking[^)]*|foreign[^)]*)\)|\*[^*]{1,30}\*|♪[^♪]*♪?/gi;

const norm = (s) => s.toLowerCase().replace(/[\s.,!?।]+/g, ' ').trim();

/** Collapse a phrase of 1..8 words that repeats more than three times in a row. */
export function collapseRepeats(text) {
  const words = text.split(/\s+/).filter(Boolean);
  for (let n = 1; n <= 8; n++) {
    for (let i = 0; i + n * 4 <= words.length; i++) {
      const unit = norm(words.slice(i, i + n).join(' '));
      let reps = 1;
      while (i + (reps + 1) * n <= words.length && norm(words.slice(i + reps * n, i + (reps + 1) * n).join(' ')) === unit) reps++;
      if (reps > 3) {
        words.splice(i + n, (reps - 1) * n);
      }
    }
  }
  return words.join(' ');
}

/**
 * @param {string} raw
 * @param {{ seconds: number, prompt?: string }} ctx  prompt: the style prompt only,
 *   never the transcript history (repeating yourself is not an echo)
 */
export function cleanWhisperText(raw, { seconds, prompt = '' }) {
  let text = String(raw ?? '').replace(TAGS, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  text = collapseRepeats(text);
  const n = norm(text);
  if (!n) return '';
  if (seconds < 3 && HALLUCINATIONS.has(text.toLowerCase())) return '';
  // Whisper sometimes "hears" its style prompt in near-silence. Only treat it
  // as an echo when a short clip returns most of the prompt; a person saying
  // a few of the same words ("let's start", "next steps") is real speech.
  if (prompt && n.length >= 8) {
    const p = norm(prompt);
    if (n === p || (seconds < 4 && p.includes(n) && n.length >= p.length * 0.5)) return '';
  }
  return text;
}
