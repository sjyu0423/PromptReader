import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { storeIdentity } from '../server/extension-origin.js';

const source = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(process.argv[2] ?? join(source, 'release-output'));
const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
const { version } = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
if (manifest.manifest_version !== 3 || manifest.version !== version || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error('Chrome and source versions must match a valid Manifest V3 release.');
}
delete manifest.key;
if (storeIdentity) manifest.key = storeIdentity.publicKey;

const entries = [
  'LICENSE', 'THIRD_PARTY_NOTICES.md', 'manifest.json',
  ...[
    'auto-read-settings.js', 'browser-speech.js', 'engine.js', 'extension-provider.js', 'offscreen.html',
    'pairing.js', 'options.css', 'options.html', 'options.js', 'popup.html', 'popup.js', 'recovery.js', 'settings.js',
    'setup.css', 'welcome.html', 'welcome.js', 'worker.js',
    'content/auto-read.js', 'content/content.js', 'content/extraction.js', 'content/host.css',
    'content/player.js', 'content/shortcuts.js', 'web/access.js', 'web/content.js', 'web/extraction.js',
    'youtube/content.js', 'youtube/transcript.js',
  ].map(file => 'extension/' + file),
  ...[16, 32, 48, 128].map(size => `public/brand/icon-${size}.png`),
  ...[
    'browser-audio.js', 'cache.js', 'generation.js', 'ingestion.js', 'paired-channel.js', 'playback.js', 'preferences.js',
    'segmentation.js', 'speech-text.js', 'state.js', 'timeline.js', 'voices.js',
  ].map(file => 'public/core/' + file),
].sort();
const reference = (file, target) => {
  if (!entries.includes(target)) throw new Error(`${file} references an asset outside the allowlist: ${target}`);
};
const icons = { ...manifest.icons, ...manifest.action.default_icon };
for (const file of [
  manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page,
  ...Object.values(icons), ...manifest.content_scripts.flatMap(({ js, css }) => [...js, ...css]),
]) reference('manifest.json', file);

const stage = await mkdtemp(join(tmpdir(), 'promptreader-chrome-package-'));
try {
  const name = `PromptReader-${version}-chrome.zip`;
  const archive = join(stage, name);
  const inventory = ['SHA-256  Bytes  Path'];
  const fixedDate = new Date('2000-01-01T00:00:00Z');
  for (const file of entries) {
    const target = join(stage, file);
    await mkdir(dirname(target), { recursive: true });
    if (file === 'manifest.json') await writeFile(target, JSON.stringify(manifest, null, 2) + '\n');
    else {
      const from = join(source, file);
      if (!(await lstat(from)).isFile()) throw new Error(`Expected a regular source file: ${file}`);
      await copyFile(from, target);
    }
    const content = await readFile(target);
    if (/\.(?:js|html|css|json)$/.test(file)) {
      const code = content.toString('utf8');
      if (/(?:\/Users\/|\/Volumes\/|\/private\/|BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_[a-z\d]{30,}|sk_(?:live|test)_[a-z\d]{16,}|\beval\s*\(|\bnew Function\s*\(|<script[^>]+src=["'](?:https?:)?\/\/)/i.test(code)) {
        throw new Error(`Release audit failed for ${file}`);
      }
      const paths = /(?:\bfrom\s*['"]|\bimport\s*(?:\(\s*)?['"]|\b(?:src|href)=['"]|\burl\(['"]?)(\.\.?\/[^'"()\s>]+)/g;
      for (const [, relative] of code.matchAll(paths)) reference(file, posix.normalize(posix.join(posix.dirname(file), relative.split(/[?#]/, 1)[0])));
      for (const [, rootPath] of code.matchAll(/['"]((?:extension|public)\/[^'"\s]+\.(?:js|css|html|png))['"]/g)) reference(file, rootPath);
    }
    const checksum = createHash('sha256').update(content).digest('hex');
    inventory.push(`${checksum}  ${content.length}  ${file}`);
    await chmod(target, 0o644);
    await utimes(target, fixedDate, fixedDate);
  }
  // Fixed order, timestamp and modes. Stored entries avoid differences between compressors.
  const env = { ...process.env, TZ: 'UTC', ZIPOPT: '' };
  execFileSync('zip', ['-q', '-0', '-X', '-D', archive, ...entries], { cwd: stage, env });
  const checksum = createHash('sha256').update(await readFile(archive)).digest('hex');
  await writeFile(join(stage, name + '.sha256'), `${checksum}  ${name}\n`);
  await writeFile(join(stage, name + '.contents.txt'), inventory.join('\n') + '\n');
  await mkdir(output, { recursive: true });
  for (const file of [name, name + '.sha256', name + '.contents.txt']) {
    const target = join(output, file);
    // The staging directory and output may be on different volumes.
    const pending = target + '.part';
    await copyFile(join(stage, file), pending);
    await rename(pending, target);
    console.log(target);
  }
} finally {
  await rm(stage, { recursive: true, force: true });
}
