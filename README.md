# Vaani — Real-Time Multilingual Speech-to-Text

A real-time Speech-to-Text web application supporting **Hindi**, **English**, and **Hinglish** (code-mixed) transcription with PostgreSQL persistence and a full CRUD dashboard.

## Features

- **Real-Time Transcription:** Streams microphone audio over WebSockets and transcribes live every 0.5s with settled vs. tentative word feedback.
- **Multilingual & Hinglish Support:** Uses OpenAI Whisper `large-v3-turbo` via `whisper.cpp` (Apple Silicon Metal GPU) by default; pluggable support for Gemini Live, Deepgram Nova-3, and local Node Whisper.
- **Transcription History (CRUD):** Search, create, edit, and delete transcripts in the Library dashboard backed by PostgreSQL.
- **Try it without a mic:** "Try a sample" streams bundled Hindi, English and Hinglish clips (`test/fixtures`, served at `/api/samples/`) through the same live pipeline, and **Upload file** does the same for any audio file the browser can decode.
- **Live events tab:** Shows the WebSocket messages (`start`, `ready`, `partial`, `final`, `saved`) as they arrive, next to the transcript.
- **Extras:** Export `.txt` / `.srt`, browser Text-to-Speech read-aloud, dark/light themes.

## Design

The interface takes its cues from leading speech-to-text sites: the live transcript card sits on a textured colour stage with a player bar (ElevenLabs), headings are set in a serif with small monospace labels on a warm off-white page (AssemblyAI) under a soft blurred colour mesh in the same peach, violet and teal as the stage, and a live event log sits beside the transcript (Deepgram's playground). Fonts (Instrument Serif, Inter, JetBrains Mono, Noto Sans Devanagari) are bundled through Fontsource, so nothing is loaded from the internet at runtime.

## Tech Stack

- **Backend:** Node.js 22+, Express 5, `ws` (WebSockets), `pg` (PostgreSQL), Zod
- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS v4, Motion, Fontsource fonts
- **STT Engine:** `whisper.cpp` (`ggml-large-v3-turbo-q8_0.bin`), `@huggingface/transformers`, Gemini Live, Deepgram

## Architecture

**Local:**
```mermaid
flowchart LR
    B["Browser"] <-->|"WebSockets + UI"| N["Node.js (:3000)"]
    N <-->|"SQL"| DB["Neon PostgreSQL"]
    N <-->|"HTTP (:8178)"| W["whisper-server (Whisper Turbo)"]
```

**Deployed (Hybrid Free Tier):**
```mermaid
flowchart LR
    B["Browser"] <-->|"WebSockets + UI"| R["Render Web Service"]
    R <-->|"SQL"| DB["Neon PostgreSQL"]
    R <-->|"HTTPS (WHISPER_CPP_URL)"| CF["Cloudflare Tunnel"]
    CF <-->|"localhost:8178"| W["Local Mac: whisper-server"]
```

## Quick Start

```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment
cp .env.example .env
# Set DATABASE_URL in .env (local Postgres or Neon)

# 3. Setup Whisper model & server (once)
pnpm setup:whisper

# 4. Run the app
pnpm start
```

Open <http://localhost:3000>.

## Scripts

| Command | Description |
|---|---|
| `pnpm start` | Run migrations, start `whisper-server`, and serve app on port `3000` |
| `pnpm dev` | Start backend in watch mode |
| `pnpm build` | Build frontend (`web/dist`) |
| `pnpm test` | Run automated tests |
| `pnpm migrate` | Run database migrations |
