import { createHash, randomUUID } from 'node:crypto';
import { lstat, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { privateDirectory, readPrivateFile } from './paths.js';
import { wavDuration } from './macos-provider.js';

export const DEFAULT_LIMITS = {
  cacheEnabled: true, cacheMiB: 128, cacheMaxAgeDays: 7, monthlyCredits: 10000, sessionCredits: 5000, confirmAbove: 2000,
};

export function normalizedLimits(input, previous = DEFAULT_LIMITS) {
  const result = { ...previous };
  if (typeof input?.cacheEnabled === 'boolean') result.cacheEnabled = input.cacheEnabled;
  for (const [key, max] of [['cacheMiB', 2048], ['cacheMaxAgeDays', 365], ['monthlyCredits', 1_000_000], ['sessionCredits', 1_000_000],
    ['confirmAbove', 1_000_000]]) {
    const value = input?.[key];
    if (Number.isSafeInteger(value) && value >= (key === 'cacheMiB' ? 1 : 0) && value <= max) result[key] = value;
  }
  return result;
}

export function serial() {
  let tail = Promise.resolve();
  return operation => {
    const result = tail.then(operation);
    tail = result.catch(() => {});
    return result;
  };
}

export async function atomicWrite(path, data) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, data, { mode: 0o600, flag: 'wx' });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function loadJson(path, fallback) {
  try {
    return JSON.parse(await readPrivateFile(path, 8 * 1024 * 1024));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

const digest = data => createHash('sha256').update(data).digest();
export const audioKey = data => digest(JSON.stringify(data)).toString('hex');

const expiration = settings => (settings.cacheMaxAgeDays || Infinity) * 86400000;

export class DiskAudioCache {
  #serial = serial();
  #epoch = 0;
  #hits = 0;
  #misses = 0;

  constructor(directory) {
    this.directory = directory;
  }

  get epoch() { return this.#epoch; }

  async #entries() {
    await privateDirectory(this.directory);
    const names = (await readdir(this.directory, { withFileTypes: true })).filter(entry =>
      entry.isFile() && /^[a-f0-9]{64}\.wav$/.test(entry.name));
    return Promise.all(names.map(async ({ name }) => {
      const path = join(this.directory, name);
      const info = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (info?.isFile() && info.nlink === 1) return { path, size: info.size, mtimeMs: info.mtimeMs };
    })).then(entries => entries.filter(Boolean));
  }

  async #evict(maxBytes, maxAgeMs = Infinity) {
    const entries = await this.#entries();
    let size = entries.reduce((total, entry) => total + entry.size, 0);
    const expiresBefore = Date.now() - maxAgeMs;
    for (const entry of entries.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      if (size <= maxBytes && entry.mtimeMs >= expiresBefore) break;
      await rm(entry.path, { force: true });
      size -= entry.size;
    }
    return size;
  }

  get(key, settings) {
    if (!settings.cacheEnabled) return;
    return this.#serial(async () => {
      await privateDirectory(this.directory);
      const path = join(this.directory, `${key}.wav`);
      try {
        const file = await readPrivateFile(path, 6 * 1024 * 1024, { touch: true, maxAgeMs: expiration(settings) });
        const wav = file.subarray(32);
        if (!digest(wav).equals(file.subarray(0, 32)) || !wavDuration(wav)) throw new Error('Corrupt audio.');
        this.#hits++;
        return wav;
      } catch (error) {
        if (error.code !== 'ENOENT') await rm(path, { force: true });
        this.#misses++;
      }
    });
  }

  put(key, wav, settings, epoch) {
    return this.#serial(async () => {
      const limit = settings.cacheMiB * 1024 * 1024;
      if (!settings.cacheEnabled || epoch !== this.#epoch || wav.length + 32 > limit || !wavDuration(wav)) return;
      await privateDirectory(this.directory);
      await atomicWrite(join(this.directory, `${key}.wav`), Buffer.concat([digest(wav), wav]));
      await this.#evict(limit, expiration(settings));
    });
  }

  configure(settings) {
    return this.#serial(async () => {
      if (!settings.cacheEnabled) this.#epoch++;
      await this.#evict(settings.cacheEnabled ? settings.cacheMiB * 1024 * 1024 : 0, expiration(settings));
    });
  }

  clear() {
    return this.#serial(async () => {
      this.#epoch++;
      await this.#evict(0);
      this.#hits = this.#misses = 0;
    });
  }

  delete(key) {
    return this.#serial(async () => {
      await privateDirectory(this.directory);
      await rm(join(this.directory, `${key}.wav`), { force: true });
    });
  }

  stats(settings) {
    return this.#serial(async () => {
      if (settings) await this.#evict(settings.cacheEnabled ? Infinity : 0, expiration(settings));
      const entries = await this.#entries();
      return { entries: entries.length, bytes: entries.reduce((total, entry) => total + entry.size, 0),
        hits: this.#hits, misses: this.#misses };
    });
  }
}
