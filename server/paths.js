import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { chmod, lstat, mkdir } from 'node:fs/promises';

export const defaultDataDirectory = home => join(home, 'Library', 'Application Support', 'PromptReader');
export function dataDirectory() {
  return resolve(process.env.PROMPTREADER_DATA_DIR || defaultDataDirectory(homedir()));
}

export async function privateDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid()) throw new Error('Use a private PromptReader data directory that you own.');
  if (info.mode & 0o077) await chmod(path, 0o700);
}

export function kokoroIdleSeconds(value = process.env.PROMPTREADER_KOKORO_IDLE_SECONDS ?? '180') {
  if (!/^\d+$/.test(String(value)) || Number(value) > 86400) {
    throw new Error('Kokoro idle time must be an integer from 0 to 86400 seconds (0 keeps the model loaded).');
  }
  return Number(value);
}
