import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { pairedRequest, PairingError } from '../extension/pairing.js';
import { pairingKey } from '../public/core/paired-channel.js';
import { extensionOrigin } from '../server/extension-origin.js';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { storeIdentity } from '../server/extension-origin.js';
import { click, startChrome, until } from './chrome.mjs';

test('upgrading the v1.2.2 Store-ID package preserves preferences and Browser TTS', { timeout: 45000 }, async t => {
  const binary = process.env.CHROME_FOR_TESTING_BIN;
  assert.ok(binary, 'Set CHROME_FOR_TESTING_BIN to Chrome for Testing.');
  const folder = await mkdtemp(join(tmpdir(), 'promptreader-upgrade-'));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }));
  const unpacked = join(folder, 'package');
  const profile = join(folder, 'profile');
  const base = 'chrome-extension://' + storeIdentity.id + '/extension/';
  const prefs = {
    rate: 3.75, theme: 'light', corner: 'top-left', minimized: true,
    provider: 'browser-tts', browserVoice: '', browserNetwork: false,
    onboarding: 'completed', youtube: { autoOpen: false, defaultMode: 'transcriptReader' },
  };
  function extract(version) {
    execFileSync('unzip', ['-q', resolve('release-output', `PromptReader-${version}-chrome.zip`), '-d', unpacked]);
  }
  extract('1.2.2');
  const old = await startChrome(resolve(binary), profile, unpacked);
  try {
    const worker = await old.find(base + 'worker.js', 'v1.2.2 worker');
    await until(() => worker.evaluate("globalThis.chrome?.runtime?.getManifest().version === '1.2.2'"), 'v1.2.2 initialized');
    const welcome = await old.find(base + 'welcome.html', 'v1.2.2 onboarding');
    await until(() => welcome.evaluate('document.querySelector("#browser-status")?.textContent?.includes("local /")'),
      'v1.2.2 welcome handlers and local voices');
    await click(welcome, '#skip');
    await until(() => worker.evaluate("chrome.storage.local.get('onboarding').then(x => x.onboarding === 'skipped')"), 'welcome dismissed');
    await worker.evaluate(`chrome.storage.local.set(${JSON.stringify(prefs)})`);
  } finally {
    await old.close();
  }

  await rm(unpacked, { recursive: true });
  extract('1.2.3');
  const chrome = await startChrome(resolve(binary), profile, unpacked, { standardAutoplay: true });
  t.after(() => chrome.close());
  const worker = await chrome.find(base + 'worker.js', 'v1.2.3 worker');
  await until(() => worker.evaluate("globalThis.chrome?.runtime?.getManifest().version === '1.2.3'"), 'v1.2.3 initialized');
  assert.deepEqual(await worker.evaluate(`chrome.storage.local.get(${JSON.stringify(Object.keys(prefs))})`), prefs);
  assert.equal(await worker.evaluate(`chrome.tabs.query({}).then(tabs => tabs.some(tab => tab.url === ${JSON.stringify(base + 'welcome.html')}))`), false);
  const options = await chrome.extensionPage(base + 'options.html');
  await until(() => options.evaluate("document.querySelector('#pairing-status')?.textContent === 'Service not paired.'"), 'upgrade starts unpaired');
  // Exercise the shipped Browser TTS engine. The final speech call is intercepted in this disposable profile.
  await chrome.extensionPage(base + 'welcome.html');
  const page = await chrome.page('https://chatgpt.com/c/upgrade',
    '<main><article data-turn="assistant" data-status="completed"><div data-message-author-role="assistant"><p>Synthetic upgrade sentence.</p></div></article></main>');
  const engine = await chrome.find(base + 'offscreen.html', 'upgraded offscreen engine');
  await engine.evaluate(`(() => {
    globalThis.upgradeSpeech = [];
    speechSynthesis.speak = item => {
      upgradeSpeech.push({text:item.text,rate:item.rate,local:item.voice?.localService});
      item.onstart?.();
    };
  })()`);
  await click(page, '[data-promptreader="speaker"]');
  await until(() => engine.evaluate("upgradeSpeech.some(item => item.text.includes('Synthetic upgrade sentence') && item.local === true)"),
    'local Browser TTS after update');
  assert.equal(await engine.evaluate('upgradeSpeech.at(-1).rate'), 3.75);
});

test('the upgraded client fails closed against the archived v1.2.2 backend', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'promptreader-legacy-backend-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  execFileSync('tar', ['-xzf', resolve('release-output/PromptReader-1.2.2.tar.gz'), '-C', folder]);
  const { createReaderServer } = await import(pathToFileURL(join(folder, 'PromptReader-1.2.2/server/http.js')));
  const calls = [];
  const legacy = createReaderServer({ listVoices: async () => [] }).listen(0, '127.0.0.1');
  legacy.on('request', request => calls.push(request.url));
  t.after(() => new Promise(resolve => { legacy.close(resolve); legacy.closeAllConnections(); }));
  await once(legacy, 'listening');
  const key = await pairingKey(randomBytes(32).toString('base64url'));
  await assert.rejects(pairedRequest('http://127.0.0.1:' + legacy.address().port, extensionOrigin, key, 'synthesize',
    { text: 'Synthetic private reading.' }, AbortSignal.timeout(2500)), PairingError);
  assert.deepEqual(calls, ['/api/extension/pair']);
});
