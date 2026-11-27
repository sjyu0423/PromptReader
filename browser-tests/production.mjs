import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import metadata from '../package.json' with { type: 'json' };
import { storeIdentity } from '../server/extension-origin.js';
import { click, read, startChrome, until } from './chrome.mjs';

test('the unmodified release ZIP installs, reads with Browser TTS and uninstalls in a fresh Chrome profile', { timeout: 45_000 }, async t => {
  const binary = process.env.CHROME_FOR_TESTING_BIN;
  assert.ok(binary, 'Set CHROME_FOR_TESTING_BIN to the Chrome for Testing executable.');
  const folder = await mkdtemp(join(tmpdir(), 'promptreader-store-smoke-'));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }));
  const unpacked = join(folder, 'package');
  const archive = resolve(process.env.PROMPTREADER_CHROME_ZIP ?? `release-output/PromptReader-${metadata.version}-chrome.zip`);
  execFileSync('unzip', ['-q', archive, '-d', unpacked]);
  const chrome = await startChrome(resolve(binary), join(folder, 'profile'), unpacked, { standardAutoplay: true, installThroughDevTools: true });
  t.after(() => chrome.close());
  const worker = await chrome.find(url => /^chrome-extension:\/\/[a-p]{32}\/extension\/worker\.js$/.test(url),
    'the packaged extension worker');
  const identity = await until(() => worker.evaluate('globalThis.chrome?.runtime?.id'), 'production worker initialized');
  const base = 'chrome-extension://' + identity + '/extension/';
  const manifest = await worker.evaluate('chrome.runtime.getManifest()');
  assert.equal(manifest.version, metadata.version);
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.key, storeIdentity?.publicKey);
  if (storeIdentity) assert.equal(identity, storeIdentity.id);
  const welcome = await chrome.find(base + 'welcome.html', 'production first-install welcome');
  await until(() => welcome.evaluate('document.querySelector("#browser-status")?.textContent?.includes("local /")'), 'real installed local voices');
  assert.equal(await read(welcome, 'mac-status', false), 'Service not checked');
  await click(welcome, '#skip');
  await until(() => worker.evaluate("chrome.storage.local.get(['provider','onboarding']).then(x => x.provider === 'browser-tts' && x.onboarding === 'skipped')"), 'first install defaults');
  const page = await chrome.page('https://notes.example/reviewer', '<!doctype html><title>Field notes</title><main><article><h1>Field notes</h1><p>A journey begins at low tide. Bring a map.</p></article></main>', { toolbar: true });
  await chrome.triggerAction(page, identity);
  const popup = await chrome.find(base + 'popup.html', 'production toolbar');
  await click(popup, '[data-mode="open"]', { bringToFront: false, scroll: false });
  await until(() => page.evaluate('Boolean(document.querySelector(\'[data-promptreader="web-player"]\'))'), 'production page player');
  const engine = await chrome.find(base + 'offscreen.html', 'real production offscreen engine');
  // Intercept output in this disposable browser before anything is spoken. All installed files stay intact.
  await engine.evaluate(`(() => {
    globalThis.spoken = [];
    speechSynthesis.speak = utterance => {
      spoken.push({ text: utterance.text, local: utterance.voice?.localService });
      utterance.onstart?.();
    };
  })()`);
  const providerUrlWrites = [];
  await engine.command('Network.enable');
  engine.on('Network.requestWillBeSent', async ({ request }) => providerUrlWrites.push(request.url));
  await click(page, '#article', { shadow: 'web' });
  await until(() => engine.evaluate("spoken.some(item => item.text.includes('Field notes') && item.local === true)"), 'local browser utterance');
  assert.deepEqual(providerUrlWrites.filter(url => url.startsWith('http')), []);
  await click(page, '#close', { shadow: 'web' });
  assert.ok((await chrome.listExtensions()).some(item => item.id === identity));
  await chrome.uninstallExtension(identity);
  await until(async () => !(await chrome.listExtensions()).some(item => item.id === identity), 'extension removed');
  assert.equal(await readFile(join(unpacked, 'manifest.json'), 'utf8').then(JSON.parse).then(value => value.key), storeIdentity?.publicKey);
});
