import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { privateDirectory } from '../server/paths.js';

// LaunchAgents must be able to start independently of the source checkout and its volume.
export async function stageService(checkout, directory) {
  const root = join(directory, 'installed-service');
  await privateDirectory(root);
  const stage = await mkdtemp(join(root, '.stage-'));
  const digest = createHash('sha256');
  async function copy(relative) {
    const source = join(checkout, relative);
    const info = await lstat(source);
    if (info.isDirectory()) {
      for (const name of (await readdir(source)).filter(name => !name.startsWith('.')).sort()) {
        await copy(join(relative, name));
      }
      return;
    }
    if (!info.isFile() || !/\.(?:js|py|json|html|css|png)$/.test(relative)) {
      throw new Error('The local service source contains an unexpected file. Install from a clean release archive.');
    }
    const bytes = await readFile(source);
    digest.update(JSON.stringify([relative, bytes.length])).update(bytes);
    const target = join(stage, relative);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, bytes, { flag: 'wx', mode: 0o600 });
  }
  try {
    for (const name of ['manifest.json', 'package.json', 'public', 'server']) await copy(name);
    const installed = join(root, digest.digest('hex'));
    try {
      await rename(stage, installed);
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      const info = await lstat(installed);
      if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077) throw error;
    }
    return installed;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
