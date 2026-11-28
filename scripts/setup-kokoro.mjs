import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, lstat, mkdir, realpath, rename, rm, symlink } from 'node:fs/promises';
import { release } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { KOKORO_ASSETS, kokoroPaths } from '../server/kokoro-paths.js';

const target = kokoroPaths();
const base = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/';
const MAX_ASSET_BYTES = 400 * 1024 * 1024;
const requirements = fileURLToPath(new URL('./kokoro-requirements.txt', import.meta.url));

async function matches(path, digest) {
  const hash = createHash('sha256');
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest('hex') === digest;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function uv(...args) {
  await new Promise((resolve, reject) => {
    const child = spawn('uv', ['--no-config', ...args], { stdio: 'inherit' });
    child.once('error', error => reject(error.code === 'ENOENT' ? new Error('Install uv, then rerun Kokoro setup.') : error));
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('uv could not prepare the Kokoro environment.')));
  });
}

async function download(asset, path, digest) {
  if (await matches(path, digest)) return;
  const part = `${path}.${process.pid}.part`;
  try {
    const response = await fetch(new URL(asset, base), { signal: AbortSignal.timeout(300000) });
    if (!response.ok || !response.body) throw new Error(`Download failed for ${asset} (HTTP ${response.status}).`);
    let downloaded = 0;
    const limit = new Transform({
      transform(chunk, _encoding, done) {
        downloaded += chunk.length;
        if (downloaded > MAX_ASSET_BYTES) done(new Error('Kokoro asset exceeds its download limit.'));
        else done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(part, { flags: 'wx', mode: 0o600 }));
    if (!await matches(part, digest)) throw new Error(`Checksum failed for ${asset}.`);
    await rename(part, path);
  } finally {
    await rm(part, { force: true });
  }
}

async function verifyKit(kit) {
  await access(kit.python);
  for (const [, name, digest] of KOKORO_ASSETS) {
    if (!await matches(join(kit.directory, name), digest)) throw new Error(`Missing or unverified ${name} in the supplied kit.`);
  }
}

async function main([operation, kit, ...rest]) {
  if (operation === '--verify' && !kit) {
    await verifyKit(target);
    console.log('Kokoro model and voice pack checksums verified.');
    return;
  }
  if (operation === '--download' && !kit) {
    if (process.platform !== 'darwin' || process.arch !== 'arm64' || Number(release().split('.')[0]) < 23) {
      throw new Error('The pinned Kokoro wheels require macOS 14 or later on Apple Silicon.');
    }
    const existing = await lstat(target.directory).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing?.isSymbolicLink()) throw new Error('The Kokoro location points to a reused kit. Verify it or select a separate PROMPTREADER_KOKORO_DIR.');
    await mkdir(target.directory, { recursive: true, mode: 0o700 });
    for (const [asset, name, digest] of KOKORO_ASSETS) await download(asset, join(target.directory, name), digest);
    await uv('venv', '--python', '3.12', '--allow-existing', join(target.directory, 'venv'));
    await uv('pip', 'sync', '--python', target.python, '--require-hashes', '--only-binary', ':all:', '--default-index', 'https://pypi.org/simple', requirements);
  } else if (operation === '--reuse' && kit && !rest.length) {
    const source = kokoroPaths(await realpath(resolve(kit)));
    await verifyKit(source);
    await mkdir(join(target.directory, '..'), { recursive: true, mode: 0o700 });
    const linked = await realpath(target.directory).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (linked && linked !== source.directory) throw new Error('The Kokoro installation directory already exists. Keep it or choose a different PROMPTREADER_KOKORO_DIR.');
    if (!linked) await symlink(source.directory, target.directory, 'dir');
  } else {
    console.log('Use npm run setup:kokoro -- --download, --verify, or --reuse /path/to/a/trusted/kit.');
    return;
  }
  console.log(`Kokoro installation ready in ${target.directory}. Select Kokoro in PromptReader and check the service.`);
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
