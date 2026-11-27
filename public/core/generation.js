import { AudioCache } from './cache.js';
import { segmentSource } from './segmentation.js';

// A provider supplies a stable id, listVoices(), and synthesize({ text, voice, signal }) -> Blob.
export class AudioGeneration {
  #invalidations = new Map();
  #measuredProvider;
  #latencyMs;
  constructor(provider, cache = new AudioCache()) {
    this.provider = provider;
    this.cache = cache;
  }

  get latencyMs() {
    return this.provider === this.#measuredProvider ? this.#latencyMs : undefined;
  }

  #request(document, index, voice) {
    const text = segmentSource(document, index);
    return { text, voice, key: JSON.stringify([this.provider.id, voice, text]) };
  }

  get(document, index, voice) {
    const { key, ...request } = this.#request(document, index, voice);
    const provider = this.provider;
    return this.cache.get(key, async signal => {
      await this.#invalidations.get(key);
      signal.throwIfAborted();
      const started = performance.now();
      const audio = await provider.synthesize({ ...request, signal });
      if (provider === this.provider && !signal.aborted) {
        const elapsed = performance.now() - started;
        this.#latencyMs = this.latencyMs === undefined ? elapsed : this.latencyMs * 0.75 + elapsed * 0.25;
        this.#measuredProvider = provider;
      }
      return audio;
    });
  }

  keepPending(document, index, voice, ahead = 1) {
    const keep = new Set();
    for (let offset = 0; offset <= ahead && document?.segments[index + offset]; offset++) {
      keep.add(this.#request(document, index + offset, voice).key);
    }
    this.cache.cancelPendingExcept(keep);
  }

  invalidate(document, index, voice) {
    const { key, ...request } = this.#request(document, index, voice);
    this.cache.delete(key);
    if (this.provider.invalidate) {
      const invalidation = this.provider.invalidate(request).catch(() => {})
        .finally(() => { if (this.#invalidations.get(key) === invalidation) this.#invalidations.delete(key); });
      this.#invalidations.set(key, invalidation);
    }
  }
}
