import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { constants } from 'node:fs';
import { lstat, mkdir, open } from 'node:fs/promises';

export const defaultDataDirectory = home => join(home, 'Library', 'Application Support', 'PromptReader');
export function dataDirectory() {
  return resolve(process.env.PROMPTREADER_DATA_DIR || defaultDataDirectory(homedir()));
}

export async function privateDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid()) throw new Error('Use a private PromptReader data directory that you own.');
  const dir = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    if ((await dir.stat()).uid !== process.getuid()) throw new Error('Use a private PromptReader data directory that you own.');
    if ((await dir.stat()).mode & 0o077) await dir.chmod(0o700);
  } finally {
    await dir.close();
  }
}

export function kokoroIdleSeconds(value = process.env.PROMPTREADER_KOKORO_IDLE_SECONDS ?? '180') {
  if (!/^\d+$/.test(String(value)) || Number(value) > 86400) {
    throw new Error('Kokoro idle time must be an integer from 0 to 86400 seconds (0 keeps the model loaded).');
  }
  return Number(value);
}

export async function readPrivateFile(path, max, { touch = false, maxAgeMs = Infinity } = {}) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1 || info.size > max ||
        Date.now() - info.mtimeMs > maxAgeMs) throw new Error('Invalid or expired local reading file.');
    if (info.mode & 0o077) await file.chmod(0o600);
    const data = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < data.length) {
      const { bytesRead } = await file.read(data, length, data.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > info.size) throw new Error('Local reading file changed during read.');
    if (touch) {
      const now = new Date();
      await file.utimes(now, now);
    }
    return data.subarray(0, length);
  } finally {
    await file.close();
  }
}
