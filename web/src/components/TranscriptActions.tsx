import { useEffect, useState } from 'react';
import { Check, Copy, FileText, Subtitles, Volume2, VolumeX } from 'lucide-react';
import { download, safeFileName, toSrt } from '../lib/format';
import { speak, stopSpeaking } from '../lib/speech';
import { toast } from '../lib/toast';
import type { Segment } from '../lib/types';
import { Button } from './ui';

/** Copy, download (.txt and .srt) and read aloud. */
export function TranscriptActions({ title, text, segments, language, compact }: { title: string; text: string; segments: Segment[]; language: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => stopSpeaking(), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast('The browser blocked copying. Select the text and copy it instead.', 'error');
    }
  };
  const read = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    if (speak(text, language, () => setSpeaking(false))) setSpeaking(true);
    else toast('This browser has no text to speech voices.', 'error');
  };
  const label = (s: string) => (compact ? <span className="sr-only">{s}</span> : <span>{s}</span>);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button onClick={copy} disabled={!text} title="Copy text">
        {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
        {label(copied ? 'Copied' : 'Copy')}
      </Button>
      <Button onClick={() => download(`${safeFileName(title)}.txt`, text)} disabled={!text} title="Download as text">
        <FileText className="size-4" />
        {label('.txt')}
      </Button>
      <Button onClick={() => download(`${safeFileName(title)}.srt`, toSrt(segments), 'application/x-subrip')} disabled={!segments.length} title="Download subtitles with timestamps">
        <Subtitles className="size-4" />
        {label('.srt')}
      </Button>
      <Button onClick={read} disabled={!text} title="Read aloud with the browser's voice">
        {speaking ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        {label(speaking ? 'Stop' : 'Listen')}
      </Button>
    </div>
  );
}
