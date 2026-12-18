#!/usr/bin/env node
/**
 * One-time setup for the default speech engine (whisper.cpp + Whisper large-v3-turbo).
 *
 *   pnpm setup:whisper                 install whisper.cpp if needed, download the model, test it
 *   pnpm setup:whisper --yes           same, without asking before installing
 *   pnpm setup:whisper --model=large-v3-turbo-q5_0   a smaller download (see MODELS below)
 *   pnpm setup:whisper --skip-check    do not run the test transcription at the end
 *
 * What it does, step by step:
 *  1. Looks for the `whisper-server` program (WHISPER_CPP_BIN, ./vendor, PATH, Homebrew).
 *     If it is missing it asks, then installs it: `brew install whisper-cpp` on a Mac
 *     with Homebrew, otherwise it builds it from source into ./vendor/whisper.cpp
 *     (needs git, cmake and a C++ compiler).
 *  2. Downloads the model file from huggingface.co/ggerganov/whisper.cpp into ./models
 *     (about 870 MB for the default), unless it is already there.
 *  3. Starts whisper-server and transcribes test/fixtures/hi.wav and mixed.wav as a check.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import readline from 'node:readline/promises';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { loadConfig } from '../src/config.js';
import { findWhisperServer } from '../src/stt/providers/whisper-cpp.js';

const MODELS = {
  'large-v3-turbo-q8_0': { file: 'ggml-large-v3-turbo-q8_0.bin', size: '874 MB', note: 'default: best balance of accuracy and speed' },
  'large-v3-turbo': { file: 'ggml-large-v3-turbo.bin', size: '1.6 GB', note: 'full precision, slightly more accurate, slower' },
  'large-v3-turbo-q5_0': { file: 'ggml-large-v3-turbo-q5_0.bin', size: '574 MB', note: 'smaller, for machines with little memory' },
  'large-v3': { file: 'ggml-large-v3.bin', size: '3.1 GB', note: 'most accurate, needs a fast GPU for live use' },
  medium: { file: 'ggml-medium.bin', size: '1.5 GB', note: 'older, weaker at Hindi than turbo' },
  small: { file: 'ggml-small.bin', size: '488 MB', note: 'fast but weak at Hindi' },
};
const MODEL_BASE = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
const REPO = 'https://github.com/ggml-org/whisper.cpp';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const assumeYes = flag('yes') || flag('y');

const cfg = loadConfig().stt.whisperCpp;
const say = (msg) => console.log(msg);
const step = (n, msg) => console.log(`\n\x1b[1m${n}. ${msg}\x1b[0m`);

async function ask(question) {
  if (assumeYes) return true;
  if (!process.stdin.isTTY) {
    say(`${question} (no terminal to ask; re-run with --yes to allow)`);
    return false;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`${question} [Y/n] `)).trim().toLowerCase();
  rl.close();
  return answer === '' || answer === 'y' || answer === 'yes';
}

const has = (cmd) => spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' }).status === 0;
const run = (cmd, cmdArgs, opts = {}) => {
  say(`$ ${cmd} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} failed (exit code ${r.status})`);
};

/** Homebrew's brew, even when its shellenv is not on PATH (common on Apple Silicon). */
function findBrew() {
  if (has('brew')) return 'brew';
  return ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'].find((p) => fs.existsSync(p)) ?? null;
}

async function ensureBinary() {
  step(1, 'whisper.cpp server');
  let bin = findWhisperServer(cfg.bin);
  if (bin) {
    say(`Found ${bin}`);
    return bin;
  }
  say('whisper-server is not installed yet.');

  const brew = process.platform === 'darwin' ? findBrew() : null;
  if (brew) {
    if (await ask('Install it with Homebrew now (brew install whisper-cpp)?')) {
      run(brew, ['install', 'whisper-cpp']);
      bin = findWhisperServer(cfg.bin);
      if (!bin) {
        // Some Homebrew versions keep the extra programs outside bin/.
        const prefix = (spawnSync(brew, ['--prefix', 'whisper-cpp'], { encoding: 'utf8' }).stdout ?? '').trim();
        bin = ['bin/whisper-server', 'libexec/bin/whisper-server', 'libexec/whisper-server']
          .map((p) => path.join(prefix, p))
          .find((p) => fs.existsSync(p));
      }
      if (bin) {
        say(`Installed: ${bin}`);
        if (!findWhisperServer(undefined)) say(`Add this line to .env so the app finds it:\n  WHISPER_CPP_BIN=${bin}`);
        return bin;
      }
      say('Homebrew installed whisper.cpp without whisper-server; building it from source instead.');
    }
  }

  const missing = ['git', 'cmake'].filter((c) => !has(c));
  if (missing.length) {
    throw new Error(
      `Building whisper.cpp needs ${missing.join(' and ')}.` +
        (process.platform === 'darwin' ? ' Install them with "brew install cmake git" (or Xcode command line tools: xcode-select --install).' : ' Install them with your package manager, for example "sudo apt install git cmake build-essential".'),
    );
  }
  if (!(await ask(`Download whisper.cpp from ${REPO} and build whisper-server in ./vendor/whisper.cpp?`))) {
    throw new Error('Skipped. Install whisper.cpp yourself and set WHISPER_CPP_BIN in .env, or run whisper-server elsewhere and set WHISPER_CPP_URL.');
  }
  const dir = path.resolve('vendor/whisper.cpp');
  if (!fs.existsSync(dir)) run('git', ['clone', '--depth', '1', REPO, dir]);
  run('cmake', ['-B', 'build', '-DCMAKE_BUILD_TYPE=Release'], { cwd: dir });
  run('cmake', ['--build', 'build', '--config', 'Release', '-j', '--target', 'whisper-server'], { cwd: dir });
  bin = findWhisperServer(undefined);
  if (!bin) throw new Error('The build finished but build/bin/whisper-server was not found.');
  say(`Built ${bin}`);
  return bin;
}

async function download(url, dest) {
  const tmp = `${dest}.part`;
  // Carry on from an interrupted download instead of starting over.
  const have = fs.existsSync(tmp) ? fs.statSync(tmp).size : 0;
  const res = await fetch(url, { redirect: 'follow', headers: have ? { Range: `bytes=${have}-` } : {} });
  if (res.status === 416) {
    fs.rmSync(tmp, { force: true }); // the partial file is not usable; start again next time
    throw new Error('The partly downloaded model could not be resumed. Run the command again to download it from the start.');
  }
  if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status} for ${url}`);
  const resumed = res.status === 206;
  if (have && resumed) say(`Resuming from ${(have / 1e6).toFixed(0)} MB`);
  const start = resumed ? have : 0;
  const total = (Number(res.headers.get('content-length')) || 0) + start;
  let done = start;
  let last = 0;
  const progress = new TransformStream({
    transform(chunk, controller) {
      done += chunk.byteLength;
      if (Date.now() - last > 500) {
        last = Date.now();
        const mb = (n) => (n / 1e6).toFixed(0);
        process.stdout.write(`\r  ${mb(done)} MB${total ? ` of ${mb(total)} MB (${Math.floor((done / total) * 100)}%)` : ''}   `);
      }
      controller.enqueue(chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body.pipeThrough(progress)), fs.createWriteStream(tmp, { flags: resumed ? 'a' : 'w' }));
  process.stdout.write('\n');
  const size = fs.statSync(tmp).size;
  if (total && size !== total) {
    throw new Error(`The download stopped early (${(size / 1e6).toFixed(0)} of ${(total / 1e6).toFixed(0)} MB). Run the command again to resume it.`);
  }
  fs.renameSync(tmp, dest);
}

async function ensureModel() {
  step(2, 'Speech model');
  const choice = option('model');
  let modelPath = path.resolve(cfg.model);
  let file = path.basename(cfg.model);
  if (choice) {
    const m = MODELS[choice];
    if (!m) throw new Error(`Unknown model "${choice}". Choose one of:\n${Object.entries(MODELS).map(([k, v]) => `  ${k.padEnd(22)} ${v.size.padStart(7)}  ${v.note}`).join('\n')}`);
    file = m.file;
    modelPath = path.resolve('models', file);
  }
  if (fs.existsSync(modelPath)) {
    say(`Found ${path.relative(process.cwd(), modelPath)}`);
  } else {
    const known = Object.values(MODELS).find((m) => m.file === file);
    if (!known) throw new Error(`${modelPath} does not exist, and it is not a model this script knows how to download.`);
    say(`Downloading ${file} (${known.size}) from huggingface.co ...`);
    fs.mkdirSync(path.dirname(modelPath), { recursive: true });
    await download(`${MODEL_BASE}/${file}`, modelPath);
    say(`Saved ${path.relative(process.cwd(), modelPath)}`);
  }
  if (path.resolve(cfg.model) !== modelPath) say(`Add this line to .env to use it:\n  WHISPER_CPP_MODEL=./${path.relative(process.cwd(), modelPath)}`);
  return modelPath;
}

async function check(modelPath, bin) {
  step(3, 'Test transcription');
  const { createWhisperCppProvider } = await import('../src/stt/providers/whisper-cpp.js');
  const { decodeWav, int16ToFloat32 } = await import('../src/stt/audio.js');
  const stt = loadConfig().stt;
  // Its own port, so a running app (and its server) is left alone.
  const whisperCpp = { ...stt.whisperCpp, model: modelPath, bin, url: undefined, port: stt.whisperCpp.port + 1 };
  const provider = createWhisperCppProvider({ ...stt, whisperCpp });
  try {
    say('Starting whisper-server and loading the model (the first start can take a minute) ...');
    await provider.warmup();
    for (const name of ['hi.wav', 'mixed.wav']) {
      const pcm = decodeWav(fs.readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url)));
      const started = Date.now();
      const { text } = await provider.engine.transcribe(int16ToFloat32(pcm), { language: 'hi', partial: false, prompt: stt.prompts.hi, stylePrompt: stt.prompts.hi });
      say(`  ${name} (${(pcm.length / 16000).toFixed(1)}s audio, ${((Date.now() - started) / 1000).toFixed(1)}s): ${text || '(nothing recognised)'}`);
    }
    say('  (These clips are robotic text-to-speech, so a few wrong words are normal; real voices do better.)');
  } finally {
    provider.close();
  }
}

try {
  const bin = await ensureBinary();
  const modelPath = await ensureModel();
  if (!flag('skip-check')) await check(modelPath, bin);
  say('\n\x1b[32mwhisper.cpp is ready.\x1b[0m Start the app with "pnpm start" and open http://localhost:3000');
} catch (err) {
  console.error(`\n\x1b[31m${err.message}\x1b[0m`);
  process.exit(1);
}
