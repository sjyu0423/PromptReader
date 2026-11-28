import { atomicWrite } from './speech-storage.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { link, open as openFile, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { join } from 'node:path';
import { privateDirectory } from './paths.js';
import { CHANNEL_WINDOW_MS, decodeJson, nonce, open, pairingKey, requestContext } from '../public/core/paired-channel.js';

export async function servicePairingCode(directory, { rotate = false } = {}) {
  await privateDirectory(directory);
  const path = join(directory, 'extension-pairing');
  if (rotate) {
    await atomicWrite(path, randomBytes(32).toString('base64url') + '\n');
  } else {
    const pending = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(pending, randomBytes(32).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 });
      await link(pending, path);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    } finally {
      await rm(pending, { force: true });
    }
  }
  // A concurrent installer can see the published file while its temporary link is being removed.
  for (let attempt = 0; attempt < 10; attempt++) {
    const file = await openFile(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.uid !== process.getuid() || info.mode & 0o077 || info.size !== 44) break;
      if (info.nlink === 1) {
        const code = (await file.readFile('utf8')).trim();
        if (!/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('Invalid local pairing file. Rotate the pairing code.');
        return code;
      }
      if (info.nlink !== 2) break;
    } finally {
      await file.close();
    }
    await wait(15);
  }
  throw new Error('The local pairing file must be a private regular file. Rotate the pairing code.');
}

export async function createPairing(code) {
  const key = await pairingKey(code);
  const seen = new Map();
  const instance = randomBytes(16).toString('hex');
  return {
    key, instance,
    async verify(origin, path, packet) {
      const context = requestContext(origin, path);
      const value = decodeJson(await open(key, packet, context));
      const now = Date.now();
      if (!Number.isSafeInteger(value?.time) || Math.abs(value.time - now) > CHANNEL_WINDOW_MS ||
          !value.body || typeof value.body !== 'object' || Array.isArray(value.body) ||
          path !== '/api/extension/pair' && value.instance !== instance) throw new Error('Invalid protected request.');
      for (const [id, expiration] of seen) if (expiration < now) seen.delete(id);
      const id = nonce(packet);
      if (seen.has(id) || seen.size >= 4096) throw new Error('Protected request rejected.');
      seen.set(id, value.time + CHANNEL_WINDOW_MS);
      return { body: value.body, context, id };
    },
  };
}
