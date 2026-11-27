export class AudioCache {
  #entries = new Map();
  #pending = new Map();
  #bytes = 0;

  constructor(maxBytes = 32 * 1024 * 1024) {
    this.maxBytes = maxBytes;
  }

  async get(key, generate) {
    const hit = this.#entries.get(key);
    if (hit) {
      this.#entries.delete(key);
      this.#entries.set(key, hit);
      return hit;
    }
    const inFlight = this.#pending.get(key);
    if (inFlight) return inFlight.result;

    const abort = new AbortController();
    const result = Promise.resolve().then(() => {
      abort.signal.throwIfAborted();
      return generate(abort.signal);
    }).then(audio => {
      abort.signal.throwIfAborted();
      if (!audio?.size) throw new Error('Synthesis returned empty audio.');
      if (audio.size <= this.maxBytes) {
        this.#entries.set(key, audio);
        this.#bytes += audio.size;
        while (this.#bytes > this.maxBytes) {
          const [oldest, entry] = this.#entries.entries().next().value;
          this.#entries.delete(oldest);
          this.#bytes -= entry.size;
        }
      }
      return audio;
    }).finally(() => {
      if (this.#pending.get(key)?.abort === abort) this.#pending.delete(key);
    });
    this.#pending.set(key, { result, abort });
    return result;
  }

  cancelPendingExcept(keep) {
    for (const [key, pending] of this.#pending) {
      if (!keep.has(key)) {
        this.#pending.delete(key);
        pending.abort.abort();
      }
    }
  }

  clear() {
    this.cancelPendingExcept(new Set());
    this.#entries.clear();
    this.#bytes = 0;
  }

  delete(key) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#bytes -= entry.size;
    this.#entries.delete(key);
  }
}
