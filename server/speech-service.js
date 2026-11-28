import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_SEGMENT_LENGTH } from '../public/core/segmentation.js';
import { premiumSpeechText } from '../public/core/speech-text.js';
import { ELEVEN, KOKORO, MACOS, MODELS, voiceSettings } from '../public/core/voices.js';
import { ElevenLabsProvider, SpeechError } from './elevenlabs.js';
import { atomicWrite, audioKey, DEFAULT_LIMITS, DiskAudioCache, loadJson, normalizedLimits, serial } from './speech-storage.js';

const blankUsage = () => ({ characters: 0, credits: 0, reportedCredits: 0, estimatedCredits: 0 });
const validSession = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);

export class SpeechService {
  #ledgerLock = serial();
  #pending = new Map();
  #uncertain = new Map();
  #running = new Map();
  #date;
  #voiceList;

  constructor(mac, { directory, eleven = new ElevenLabsProvider(), elevenEnabled = false, kokoro, date = () => new Date() }) {
    this.mac = mac;
    this.eleven = eleven;
    this.elevenEnabled = elevenEnabled;
    this.kokoro = kokoro;
    this.directory = directory;
    this.cache = new DiskAudioCache(join(directory, 'audio-v1'));
    this.limitsPath = join(directory, 'limits.json');
    this.usagePath = join(directory, 'usage.json');
    this.#date = date;
  }

  async #limits() {
    return normalizedLimits(await loadJson(this.limitsPath, DEFAULT_LIMITS));
  }

  async #usage() {
    // Local UTC calendar-month policy. This is independent of account billing periods.
    const month = this.#date().toISOString().slice(0, 7);
    const saved = await loadJson(this.usagePath, null);
    return saved?.month === month ? saved : { month, monthly: blankUsage(), sessions: {} };
  }

  #requireElevenLabs() {
    if (!this.elevenEnabled) throw new SpeechError(403, 'Experimental ElevenLabs is disabled in the local service. Enable it explicitly in setup or select a local provider.');
  }

  voices(provider, signal, refresh = false) {
    signal?.throwIfAborted();
    if (provider === MACOS) return this.mac.listVoices();
    if (provider === KOKORO) {
      if (!this.kokoro) throw new SpeechError(503, 'Kokoro is unavailable. Restart the updated local service.');
      return this.kokoro.listVoices();
    }
    if (provider === ELEVEN) {
      this.#requireElevenLabs();
      if (!refresh && this.#voiceList?.expires > Date.now()) return this.#voiceList.result;
      const inventory = { expires: Date.now() + 60000 };
      inventory.result = this.eleven.listVoices(AbortSignal.timeout(12000)).catch(error => {
        if (this.#voiceList === inventory) this.#voiceList = undefined;
        throw error;
      });
      this.#voiceList = inventory;
      return inventory.result;
    }
    throw new SpeechError(400, 'Unknown speech provider.');
  }

  kokoroStatus() {
    return this.kokoro?.status() ?? { state: 'missing', message: 'Restart the updated local service to enable Kokoro.' };
  }

  status(session) {
    return this.#ledgerLock(async () => {
      const limits = await this.#limits();
      const [usage, cache] = await Promise.all([this.#usage(), this.cache.stats(limits)]);
      return { limits, cache, month: usage.month, monthly: usage.monthly,
        session: validSession(session) ? usage.sessions[session] ?? blankUsage() : blankUsage() };
    });
  }

  configure(input) {
    return this.#ledgerLock(async () => {
      const limits = normalizedLimits(input, await this.#limits());
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      await atomicWrite(this.limitsPath, JSON.stringify(limits));
      await this.cache.configure(limits);
      return limits;
    });
  }

  async quote({ characters, session }) {
    this.#requireElevenLabs();
    if (!Number.isSafeInteger(characters) || characters < 0 || characters > 10_000_000 || !validSession(session)) {
      throw new SpeechError(400, 'Invalid speech estimate.');
    }
    const limits = await this.#limits();
    return { characters, estimatedCredits: characters, confirmationRequired: characters > limits.confirmAbove };
  }

  #key({ provider, voice, model, settings, text }, scope) {
    return audioKey([scope === 'standalone' ? 'standalone-v1' : 3, provider, model, voice, settings, text]);
  }

  #parse(input) {
    const { text, voice, provider, model } = input ?? {};
    if (typeof text !== 'string' || !text.trim() || text.trim().length > MAX_SEGMENT_LENGTH ||
        typeof voice !== 'string' || !voice.trim() || voice.length > 128 || ![MACOS, KOKORO, ELEVEN].includes(provider)) {
      throw new SpeechError(400, 'Provide a valid voice and a single speech segment.');
    }
    if (provider === ELEVEN) this.#requireElevenLabs();
    if (provider === ELEVEN && (!Object.hasOwn(MODELS, model) || !validSession(input.session) ||
        !/^[A-Za-z0-9_-]+$/.test(voice))) throw new SpeechError(400, 'Provide a supported ElevenLabs voice, model and session.');
    const spoken = provider === MACOS ? text.trim() : premiumSpeechText(text);
    if (provider === ELEVEN && model === 'eleven_v3' && spoken.length > 5000) {
      throw new SpeechError(422, 'This segment exceeds the v3 limit after pronunciation expansion. Select Flash or macOS speech.');
    }
    return { provider, voice, model: provider === ELEVEN ? model : null,
      settings: provider === ELEVEN ? voiceSettings(model, input.voiceSettings) : null,
      text: spoken, session: input.session, approved: input.approved === true };
  }

  async invalidate(input, scope) {
    await this.cache.delete(this.#key(this.#parse(input), scope));
  }

  // Reserve the conservative estimate on disk before dispatch. A crash or ambiguous upstream
  // failure leaves the reservation counted. Only a definitive rejection releases it.
  #reserve(request, signal) {
    return this.#ledgerLock(async () => {
      const limits = await this.#limits();
      const usage = await this.#usage();
      const characters = request.text.length;
      const session = usage.sessions[request.session] ??= blankUsage();
      if (!request.approved && session.characters + characters > limits.confirmAbove) {
        throw new SpeechError(409, 'This session crossed the large-request threshold. Select Approve & resume or use macOS speech.');
      }
      if (session.credits + characters > limits.sessionCredits || usage.monthly.credits + characters > limits.monthlyCredits) {
        throw new SpeechError(402, 'PromptReader credit limit reached. Adjust the limit in advanced settings or select macOS speech.');
      }
      signal.throwIfAborted();
      for (const counter of [session, usage.monthly]) {
        counter.characters += characters;
        counter.credits += characters;
        counter.estimatedCredits += characters;
      }
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      await atomicWrite(this.usagePath, JSON.stringify(usage));
      return async ({ credits, rejected = false }) => {
        if (!Number.isFinite(credits) && !rejected) return;
        await this.#ledgerLock(async () => {
          const current = await this.#usage();
          const recorded = current.sessions[request.session];
          if (current.month !== usage.month || !recorded) return;
          for (const counter of [recorded, current.monthly]) {
            counter.estimatedCredits -= characters;
            counter.credits += (rejected ? 0 : credits) - characters;
            if (rejected) counter.characters -= characters;
            else counter.reportedCredits += credits;
          }
          await atomicWrite(this.usagePath, JSON.stringify(current));
        });
      };
    });
  }

  async #generate(request, key, settings, signal, getMacVoices) {
    const cached = await this.cache.get(key, settings);
    signal.throwIfAborted();
    if (cached) return { wav: cached, cache: 'hit' };
    while (this.#running.size >= 2) {
      const releasing = [...this.#running].filter(([active]) => active.aborted).map(([, released]) => released);
      if (!releasing.length) throw new SpeechError(503, 'The local speech service is busy. Retry in a moment.');
      await Promise.race(releasing);
      signal.throwIfAborted();
    }
    let release;
    this.#running.set(signal, new Promise(resolve => { release = resolve; }));
    const epoch = this.cache.epoch;
    try {
      let wav;
      if (request.provider === MACOS) {
        const voices = await getMacVoices();
        if (!voices.some(voice => voice.id === request.voice)) throw new SpeechError(400, 'Select an installed macOS voice.');
        signal.throwIfAborted();
        wav = await this.mac.synthesize({ ...request, signal });
      } else if (request.provider === KOKORO) {
        if (!this.kokoro) throw new SpeechError(503, 'Kokoro is unavailable. Restart the updated local service.');
        wav = await this.kokoro.synthesize({ ...request, signal });
      } else {
        const now = Date.now();
        for (const [id, expires] of this.#uncertain) if (expires <= now) this.#uncertain.delete(id);
        if (this.#uncertain.has(key) || this.#uncertain.size >= 4096) {
          throw new SpeechError(409, 'Billing for this request may still be unresolved. Check usage before requesting it again.');
        }
        const finish = await this.#reserve(request, signal);
        let result;
        try {
          result = await this.eleven.synthesize({ ...request, signal });
        } catch (error) {
          const rejected = error instanceof SpeechError && !error.uncertain;
          if (!rejected) this.#uncertain.set(key, Date.now() + 120_000);
          await finish({ credits: error.credits, rejected });
          throw error;
        }
        if (signal.aborted) this.#uncertain.set(key, Date.now() + 120_000);
        await finish({ credits: result.credits });
        wav = result.wav;
      }
      signal.throwIfAborted();
      await this.cache.put(key, wav, await this.#limits(), epoch).catch(() => {});
      return { wav, cache: 'miss' };
    } finally {
      this.#running.delete(signal);
      release();
    }
  }

  async synthesize(input, signal, getMacVoices, scope) {
    const request = this.#parse(input);
    signal.throwIfAborted();
    const key = this.#key(request, scope);
    let pending = this.#pending.get(key);
    if (!pending || request.provider !== ELEVEN && pending.controller.signal.aborted) {
      const controller = new AbortController();
      const entry = { controller, clients: 0 };
      const result = this.#limits().then(limits => this.#generate(request, key, limits, controller.signal, getMacVoices))
        .finally(() => { if (this.#pending.get(key) === entry) this.#pending.delete(key); });
      entry.result = result;
      pending = entry;
      this.#pending.set(key, pending);
    }
    pending.clients++;
    return new Promise((resolve, reject) => {
      function release() {
        signal.removeEventListener('abort', abort);
        if (--pending.clients === 0) pending.controller.abort();
      }
      function abort() {
        release();
        reject(signal.reason);
      }
      signal.addEventListener('abort', abort, { once: true });
      pending.result.then(
        value => { if (!signal.aborted) { release(); resolve(value); } },
        error => { if (!signal.aborted) { release(); reject(error); } },
      );
      if (signal.aborted) abort();
    });
  }
}
