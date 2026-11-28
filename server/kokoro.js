import { spawn } from 'node:child_process';
import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createInterface } from 'node:readline';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { SpeechError } from './elevenlabs.js';
import { kokoroPaths } from './kokoro-paths.js';
import { wavDuration } from './macos-provider.js';

const WORKER = fileURLToPath(new URL('./kokoro-worker.py', import.meta.url));
const SETUP = 'Run npm run setup:kokoro -- --download from the PromptReader repository, then select Check service or use macOS speech.';
const MAX_WAV_BYTES = 5 * 1024 * 1024;
const MAX_FRAME_BYTES = Math.ceil(MAX_WAV_BYTES / 3) * 4 + 128;
const voiceDescriptions = {
  af_heart: 'Recommended starting point for technical narration',
  af_bella: 'American English narration alternative',
  am_fenrir: 'American English narration alternative',
  bf_emma: 'British English narration alternative',
};

function workerError(message, status = 503) {
  return new SpeechError(status, message);
}

export class KokoroProvider {
  #session;
  #failure;
  #queue = Promise.resolve();
  #id = 0;
  #idle;
  #active = 0;
  peakMiB;

  constructor({ directory, worker = WORKER, startupMs = 12000, requestMs = 20000, idleMs = 180000 } = {}) {
    this.paths = kokoroPaths(directory);
    this.worker = worker;
    this.startupMs = startupMs;
    this.requestMs = requestMs;
    this.idleMs = idleMs;
  }

  get workerPid() { return this.#session?.child?.pid; }

  async #use(operation) {
    clearTimeout(this.#idle);
    this.#active++;
    try {
      return await operation();
    } finally {
      if (--this.#active === 0 && this.#session && this.idleMs > 0) {
        this.#idle = setTimeout(() => this.close(), this.idleMs);
        this.#idle.unref();
      }
    }
  }

  async #installed() {
    try {
      await access(this.paths.python, constants.X_OK);
      const files = await Promise.all([stat(this.paths.model), stat(this.paths.voices)]);
      return files.every(info => info.isFile() && info.size > 0);
    } catch {
      return false;
    }
  }

  async status() {
    if (this.#session) return { state: this.#session.voices ? 'ready' : 'loading' };
    if (!await this.#installed()) return { state: 'missing', message: `Kokoro runtime or model files are missing. ${SETUP}` };
    if (this.#failure) return { state: 'error', message: this.#failure.message };
    return { state: 'installed' };
  }

  #start() {
    if (this.#session) return this.#session.ready;
    const session = {};
    this.#session = session;
    session.ready = this.#launch(session).catch(error => {
      if (this.#session === session) this.#session = undefined;
      throw error;
    });
    return session.ready;
  }

  async #launch(session) {
    if (!await this.#installed()) throw workerError(`Kokoro runtime or model files are missing. ${SETUP}`);
    if (this.#session !== session) throw workerError('Kokoro was closed. Select Retry to start it again.');
    const child = spawn(this.paths.python, ['-I', '-u', this.worker, this.paths.model, this.paths.voices], {
      env: { ...process.env, ORT_DISABLE_TELEMETRY: '1', HF_HUB_OFFLINE: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    session.child = child;
    child.stderr.resume();
    let lineBytes = 0;
    const bounded = new Transform({
      transform(chunk, _encoding, done) {
        let start = 0;
        while (start < chunk.length) {
          const end = chunk.indexOf(10, start);
          lineBytes += (end < 0 ? chunk.length : end) - start;
          if (lineBytes > MAX_FRAME_BYTES) return done(new Error('Oversized worker frame.'));
          if (end < 0) break;
          lineBytes = 0;
          start = end + 1;
        }
        done(null, chunk);
      },
    });
    const lines = createInterface({ input: bounded });
    child.stdout.pipe(bounded);
    return new Promise((resolve, reject) => {
      const fail = error => {
        if (this.#session !== session) return;
        this.#session = undefined;
        this.#failure = error;
        clearTimeout(startup);
        lines.close();
        child.kill('SIGKILL');
        session.pending?.reject(error);
        reject(error);
      };
      session.fail = fail;
      const exited = () => fail(workerError('The Kokoro worker stopped. Select Retry to restart it or use macOS speech.'));
      const startup = setTimeout(() => fail(workerError(`Kokoro did not finish loading. ${SETUP}`)), this.startupMs);
      child.on('error', () => fail(workerError(`Kokoro could not start Python. ${SETUP}`)));
      child.on('close', exited);
      child.stdin.on('error', exited);
      lines.on('error', () => fail(workerError('The Kokoro worker returned an oversized response.')));
      lines.on('line', line => {
        let frame;
        try {
          frame = JSON.parse(line);
          if (!frame || typeof frame !== 'object') throw new Error();
        } catch {
          fail(workerError('The Kokoro worker returned invalid data. Select Retry to restart it.'));
          return;
        }
        if (!session.voices) {
          const voices = Array.isArray(frame.voices) && frame.voices.filter(voice =>
            typeof voice?.id === 'string' && /^[a-z][fm]_[a-z0-9_]{1,24}$/.test(voice.id) &&
            typeof voice.language === 'string' && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(voice.language));
          if (!voices?.length) {
            const reason = frame.error === 'dependencies' ? 'Kokoro Python dependencies are missing or incompatible.'
              : 'Kokoro could not load the model or voice pack.';
            fail(workerError(`${reason} ${SETUP}`));
            return;
          }
          clearTimeout(startup);
          this.#failure = undefined;
          session.voices = voices.map(({ id, language }) => ({
            id, language, name: id.slice(3).replace(/(^|_)([a-z])/g, (_, prefix, first) => `${prefix ? ' ' : ''}${first.toUpperCase()}`),
            description: voiceDescriptions[id] ?? '',
          }));
          resolve(session);
          return;
        }
        if (!session.pending || session.pending.id !== frame.id) {
          fail(workerError('The Kokoro worker returned an unexpected reply. Select Retry to restart it.'));
          return;
        }
        session.pending.resolve(frame);
      });
    });
  }

  listVoices() {
    return this.#use(async () => (await this.#start()).voices);
  }

  synthesize({ text, voice, signal }) {
    const operation = this.#use(() => this.#queue.then(async () => {
      signal.throwIfAborted();
      const session = await this.#start();
      signal.throwIfAborted();
      if (!session.voices.some(item => item.id === voice)) throw workerError('Select a Kokoro voice from the voice list.', 400);
      const id = ++this.#id;
      const result = new Promise((resolve, reject) => { session.pending = { id, resolve, reject }; });
      const timeout = setTimeout(() => session.fail(workerError('Kokoro timed out. Select Retry to restart it.')), this.requestMs);
      try {
        session.child.stdin.write(`${JSON.stringify({ id, text, voice })}\n`);
        const frame = await result;
        signal.throwIfAborted();
        if (frame.error) throw workerError('Kokoro could not synthesize this segment. Try another voice or use macOS speech.', 422);
        const wav = typeof frame.wav === 'string' && Buffer.from(frame.wav, 'base64');
        if (!wav || wav.length > MAX_WAV_BYTES || !wavDuration(wav)) {
          throw workerError('Kokoro returned invalid WAV audio. Select Retry or use macOS speech.');
        }
        if (Number.isFinite(frame.peakMiB)) this.peakMiB = frame.peakMiB;
        return wav;
      } finally {
        clearTimeout(timeout);
        session.pending = undefined;
      }
    }));
    this.#queue = operation.catch(() => {});
    return operation;
  }

  close() {
    clearTimeout(this.#idle);
    const session = this.#session;
    if (session?.fail) session.fail(workerError('Kokoro was closed. Select Retry to start it again.'));
    this.#session = this.#failure = undefined;
  }
}
