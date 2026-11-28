import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createPairing } from '../server/pairing.js';
import { pairedRequest, pairingKey } from '../extension/pairing.js';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { longText } from '../bench/fixtures.js';
import { segmentSource, segmentText } from '../public/core/segmentation.js';
import { extensionOrigin as developmentOrigin, extensionOrigins, idFromPublicKey, storeIdentity } from '../server/extension-origin.js';
import { createReaderServer } from '../server/http.js';
import { ElevenLabsProvider } from '../server/elevenlabs.js';
import { SpeechService } from '../server/speech-service.js';
import { MacOSProvider } from '../server/macos-provider.js';
import { KokoroProvider } from '../server/kokoro.js';
import { click, key, read, startChrome, until } from './chrome.mjs';

const ROOT = new URL('../', import.meta.url);
const fixture = await readFile(new URL('./fixtures/chatgpt.html', import.meta.url), 'utf8');
const rolloutFixture = await readFile(new URL('./fixtures/chatgpt-live-rollout.html', import.meta.url), 'utf8');
const uiFixture = await readFile(new URL('./fixtures/ui-preview.html', import.meta.url), 'utf8');
const screenshots = process.env.PROMPTREADER_SCREENSHOTS;
const storeScreenshots = process.env.PROMPTREADER_STORE_SCREENSHOTS;
const extractor = await readFile(new URL('../extension/content/extraction.js', import.meta.url), 'utf8');
const testSpeech = await readFile(new URL('./silent-speech.js', import.meta.url), 'utf8');
const testAudio = await readFile(new URL('./silent-audio.js', import.meta.url), 'utf8');
const speaker = '[data-promptreader="speaker"]';
const nativeTest = process.env.PROMPTREADER_TEST_NATIVE === '1';
const nativeKokoro = process.env.PROMPTREADER_TEST_KOKORO === '1';
const storeNative = process.env.PROMPTREADER_TEST_STORE_NATIVE === '1';
const releaseZip = process.env.PROMPTREADER_CHROME_ZIP && resolve(process.env.PROMPTREADER_CHROME_ZIP);
const packagedManifest = releaseZip && JSON.parse(execFileSync('unzip', ['-p', releaseZip, 'manifest.json'], { encoding: 'utf8' }));
const extensionOrigin = packagedManifest?.key ? `chrome-extension://${idFromPublicKey(packagedManifest.key)}` : developmentOrigin;
assert.ok(extensionOrigins.includes(extensionOrigin), 'The tested identity must be authorized by the local service.');

// Valid short PCM frames, decoded without an audio device by the offscreen test adapter.
const wav = Buffer.alloc(44 + 440);
wav.write('RIFF', 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(22050, 24);
wav.writeUInt32LE(44100, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(440, 40);

async function extensionCopy(directory, port) {
  if (releaseZip) {
    await mkdir(directory, { recursive: true });
    execFileSync('unzip', ['-q', releaseZip, '-d', directory]);
    if (!packagedManifest.key) {
      const development = JSON.parse(await readFile(new URL('manifest.json', ROOT), 'utf8'));
      await writeFile(join(directory, 'manifest.json'), JSON.stringify({ ...packagedManifest, key: development.key }));
    }
  } else {
    for (const file of ['manifest.json', 'extension', 'public/core', 'public/brand']) {
      await cp(new URL(file, ROOT), join(directory, file), { recursive: true });
    }
  }
  for (const file of ['manifest.json', 'extension/extension-provider.js']) {
    const path = join(directory, file);
    const original = await readFile(path, 'utf8');
    await writeFile(path, original.replaceAll('127.0.0.1:4173', `127.0.0.1:${port}`));
  }
  const page = join(directory, 'extension/offscreen.html');
  const html = (await readFile(page, 'utf8')).replace('<body>', '<body><script src="./silent-audio.js"></script><script src="./silent-speech.js"></script>');
  await writeFile(page, html);
  await writeFile(join(directory, 'extension/silent-audio.js'), testAudio);
  await writeFile(join(directory, 'extension/silent-speech.js'), testSpeech);
}

function testResponse(id, paragraphs, attributes = 'data-status="completed"') {
  return `<article id="${id}" data-turn="assistant" ${attributes}><div data-message-author-role="assistant" data-message-id="${id}">${paragraphs}</div></article>`;
}

async function expectText(tab, id, expected) {
  let value;
  try {
    await until(async () => {
      value = await read(tab, id);
      return expected instanceof RegExp ? expected.test(value) : value === expected;
    }, `${id} to match ${expected}`);
  } catch (error) {
    throw new Error(`${error.message} Last value: ${value}. Player error: ${await read(tab, 'error')}`, { cause: error });
  }
}
const control = (tab, id) => click(tab, `#${id}`, { shadow: true });
const countButtons = tab => tab.evaluate(`document.querySelectorAll('${speaker}').length`);

test('Manifest V3 extension with simulated ChatGPT in headless Chrome', { timeout: 180_000 }, async t => {
  const binary = process.env.CHROME_FOR_TESTING_BIN;
  assert.ok(binary, 'Set CHROME_FOR_TESTING_BIN to the Chrome for Testing executable.');
  const directory = await mkdtemp(join(tmpdir(), 'promptreader-m1-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }));
  const requested = [];
  const premiumRequests = [];
  let libraryOnly = false;
  const mockedPCM = Buffer.alloc(12000);
  mockedPCM.writeInt16LE(4000, 6000);
  const eleven = new ElevenLabsProvider({
    getKey: async () => 'disposable-browser-test-key',
    fetchImpl: async (url, options) => {
      assert.equal(url.origin, 'https://api.elevenlabs.io');
      assert.equal(options.headers['xi-api-key'], 'disposable-browser-test-key');
      if (url.pathname === '/v2/voices') {
        const library = [
          { voice_id: 'coral01', name: 'Coral', category: 'professional', is_bookmarked: true, sharing: { free_users_allowed: true } },
          { voice_id: '6WwXjDDEMyNmFG95zycZ', name: 'Eldrin', category: 'professional' },
        ];
        return Response.json({ has_more: false, voices: libraryOnly ? library : [
          { voice_id: 'alba01', name: 'Alba', category: 'premade', labels: { language: 'en' } },
          { voice_id: 'bryn01', name: 'Bryn', category: 'premade', labels: { language: 'en' } },
          ...library,
        ] });
      }
      const request = { ...JSON.parse(options.body), voice: url.pathname.split('/').at(-1) };
      premiumRequests.push(request);
      if (request.text.startsWith('Cloud recovery') && premiumRequests.filter(item =>
        item.text.startsWith('Cloud recovery')).length === 1) return Response.json({
        detail: { status: 'paid_plan_required', message: 'Free users cannot use library voices via the API. xi-api-key: disposable-browser-test-key' },
      }, { status: 402 });
      return new Response(mockedPCM, { headers: { 'Content-Type': 'audio/pcm', 'character-cost': '3' } });
    },
  });
  const code = randomBytes(32).toString('base64url');
  const clientKey = await pairingKey(code);
  let service;
  let modelMissing = false;
  let emptyVoiceInventory = false;
  let visualFailure;
  const native = nativeTest ? new MacOSProvider() : undefined;
  const fixtureVoices = [{ id: 'Samantha', language: 'en_US' }, { id: 'Daniel', language: 'en_GB' }];
  const kokoroRequests = [];
  const residentKokoro = nativeKokoro || storeNative ? new KokoroProvider() : undefined;
  const nativeAudio = new Map();
  t.after(() => residentKokoro?.close());
  const kokoro = {
    listVoices: () => nativeKokoro ? residentKokoro.listVoices() : [
      { id: 'af_heart', language: 'en-US', name: 'Heart' }, { id: 'bf_emma', language: 'en-GB', name: 'Emma' },
    ],
    status: () => modelMissing ? { state: 'missing' } : residentKokoro?.status() ?? { state: 'ready' },
    async synthesize(request) {
      kokoroRequests.push(request);
      if (storeNative && request.text.startsWith('Store identity Kokoro probe')) {
        const audio = await residentKokoro.synthesize(request);
        nativeAudio.set('kokoro', audio);
        return audio;
      }
      return nativeKokoro ? residentKokoro.synthesize(request) : wav;
    },
  };
  const provider = {
    listVoices: async () => emptyVoiceInventory ? [] : native ? native.listVoices() : fixtureVoices,
    async synthesize(request) {
      requested.push({ text: request.text, voice: request.voice });
      if (visualFailure && request.text.startsWith('This sentence is waiting')) {
        await visualFailure;
        throw new Error('The local voice service could not synthesize this sentence.');
      }
      if (storeNative && request.text.startsWith('Store identity native probe')) {
        const audio = await native.synthesize(request);
        nativeAudio.set('macos', audio);
        return audio;
      }
      if (native && request.text.includes('Native probe')) return native.synthesize(request);
      return wav;
    },
  };
  async function startService(port = 0) {
    const speech = new SpeechService(provider, { eleven, elevenEnabled: true, kokoro, directory: join(directory, 'speech') });
    service = createReaderServer(provider, speech, { pairing: await createPairing(code) }).listen(port, '127.0.0.1');
    await once(service, 'listening');
    return service.address().port;
  }
  async function stopService() {
    if (service?.listening) await new Promise(resolve => service.close(resolve));
  }
  t.after(stopService);
  const port = await startService();
  const unpacked = join(directory, 'unpacked');
  await extensionCopy(unpacked, port);
  const chrome = await startChrome(resolve(binary), join(directory, 'profile'), unpacked);
  t.after(() => chrome.close());
  const tab = await chrome.page('https://chatgpt.com/c/fixture', fixture);
  let worker = await chrome.find(`${extensionOrigin}/extension/worker.js`, 'registered extension service worker');
  await until(async () => (await countButtons(tab)) === 2, 'two initial speaker buttons');

  const pairingPage = await chrome.extensionPage(extensionOrigin + '/extension/options.html');
  await until(() => pairingPage.evaluate("document.querySelector('#pairing-status')?.textContent === 'Service not paired.'"),
    'no default local pairing');
  await pairingPage.evaluate(`document.querySelector('[name=code]').value = ${JSON.stringify(code)}`);
  await click(pairingPage, '#service-pairing button[type=submit], #service-pairing button:not([type])');
  await until(() => pairingPage.evaluate("document.querySelector('#pairing-status')?.textContent === 'Local service authenticated and paired.'"),
    'real extension pairing');
  const extensionStorage = await worker.evaluate('chrome.storage.local.get(null).then(JSON.stringify)');
  assert.ok(!extensionStorage.includes(code), 'pairing material is absent from exportable chrome.storage settings');

  async function toolbar(page, mode = 'open', { restricted = false, screenshot } = {}) {
    await chrome.triggerAction(page, new URL(extensionOrigin).hostname);
    const popup = await chrome.find(extensionOrigin + '/extension/popup.html', 'PromptReader toolbar popup');
    if (screenshot) await capture(popup, screenshot, false);
    await click(popup, `[data-mode="${mode}"]`, { bringToFront: false, scroll: false });
    if (restricted) await until(() => popup.evaluate("document.querySelector('#toolbar-status').textContent.includes('Chrome pages')"), 'restricted popup message');
  }

  await t.test('fresh installation opens welcome once and Skip preserves setup defaults', async () => {
    const welcome = await chrome.find(extensionOrigin + '/extension/welcome.html', 'first-install welcome');
    await until(() => welcome.evaluate("document.querySelector('#browser-status')?.textContent === '2 local / 3 discovered'"), 'local browser voice count');
    assert.equal(await welcome.evaluate("document.querySelector('#mac-status').textContent"), 'Service not checked');
    await welcome.command('Emulation.setDeviceMetricsOverride', { width: 1050, height: 910, deviceScaleFactor: 1, mobile: false });
    await capture(welcome, 'm42-welcome');
    await click(welcome, '#preview');
    const engine = await chrome.find(extensionOrigin + '/extension/offscreen.html', 'welcome browser preview');
    await until(() => engine.evaluate("silentSpeech.current?.voice.name === 'Fixture English'"), 'preview requested explicitly');
    await click(welcome, '#skip');
    await until(() => worker.evaluate("chrome.storage.local.get('onboarding').then(x => x.onboarding === 'skipped')"), 'stored dismissal');
    await until(() => engine.evaluate('!silentSpeech.current'), 'dismissal stops the preview');
  });

  await t.test('welcome can be reopened, refreshed after an empty inventory, and completed with preferences', async () => {
    const welcome = await chrome.extensionPage(extensionOrigin + '/extension/welcome.html');
    await until(() => welcome.evaluate("document.querySelector('#preview')?.disabled === false"), 'local choices');
    const engine = await chrome.find(extensionOrigin + '/extension/offscreen.html', 'browser voice inventory');
    await engine.evaluate('silentSpeech.empty = true');
    await click(welcome, '#check-voices');
    await until(() => welcome.evaluate("document.querySelector('#browser-status')?.textContent === 'No local voices'"), 'empty Browser TTS inventory');
    await engine.evaluate('silentSpeech.empty = false');
    await click(welcome, '#check-voices');
    await until(() => welcome.evaluate("document.querySelector('#voice')?.disabled === false"), 'refreshed Browser TTS inventory');
    await welcome.evaluate("document.querySelector('#voice').selectedIndex = 1; document.querySelector('#voice').dispatchEvent(new Event('change'));");
    await welcome.evaluate("document.querySelector('#speed').value = '3'; document.querySelector('#speed').dispatchEvent(new Event('change'));");
    await click(welcome, '#complete');
    await until(() => worker.evaluate("chrome.storage.local.get('onboarding').then(x => x.onboarding === 'completed')"), 'completed onboarding');
    const saved = await worker.evaluate("chrome.storage.local.get(['rate','browserVoice'])");
    assert.equal(saved.rate, 3);
    assert.match(saved.browserVoice, /fixture-french/);
    await worker.evaluate("chrome.storage.local.set({ rate: 2, browserVoice: '' })");
    await tab.command('Page.bringToFront');
  });


  await t.test('fresh install discovers browser voices and reads with the local backend completely stopped', async () => {
    await stopService();
    try {
      const installed = await until(() => worker.evaluate("typeof chrome === 'undefined' ? null : chrome.storage.local.get('provider').then(x => x.provider)"), 'initial provider stored');
      assert.equal(installed, 'browser-tts');
      const noService = await chrome.page('https://chatgpt.com/c/browser-first-run', '<main>' +
        testResponse('browser-first', '<p>Browser first sentence. The browser advances.</p><p>A new paragraph starts here.</p>') + '</main>');
      await click(noService, '#browser-first ' + speaker);
      await expectText(noService, 'status', /Playing · 2×[\s\S]*Browser voices ready/);
      const engine = await chrome.find(extensionOrigin + '/extension/offscreen.html', 'browser speech offscreen page');
      assert.equal(await engine.evaluate('silentSpeech.current.voice.name'), 'Fixture English');
      await control(noService, 'settings');
      assert.equal(await read(noService, 'error'), '');
      await control(noService, 'settings');
      await control(noService, 'replayParagraph');
      await expectText(noService, 'status', /Playing · 1\.5× · Segment 1\/3/);
      await engine.evaluate('silentSpeech.finish()');
      await expectText(noService, 'status', /Playing · 1\.5× · Segment 2\/3/);
      await engine.evaluate('silentSpeech.finish()');
      await expectText(noService, 'status', /Playing · 2× · Segment 3\/3/);
      await control(noService, 'brainRot');
      await until(() => engine.evaluate('silentSpeech.current?.rate === 4'), 'active utterance issued at 4×');
      await control(noService, 'toggle');
      await expectText(noService, 'status', /Paused · 4×/);
      const pointer = await timelinePointer(noService, 'estimated Browser TTS seek');
      await pointer('mouseMoved', .1);
      await expectText(noService, 'timeline-preview', /Est\..*Start of sentence/);
      await pointer('mousePressed', .1, true);
      await pointer('mouseReleased', .1);
      await expectText(noService, 'segment', 'Browser first sentence.');
      assert.equal(await engine.evaluate('silentSpeech.current === undefined'), true);
      await control(noService, 'toggle');
      await expectText(noService, 'status', /Playing · 4× · Segment 1\/3/);
      await engine.evaluate('silentSpeech.fail()');
      await expectText(noService, 'error', /Playback failed at segment 1/);
      await control(noService, 'toggle');
      await expectText(noService, 'status', /Playing · 4× · Segment 1\/3/);
      await control(noService, 'close');
      assert.equal(await engine.evaluate('silentSpeech.maximum'), 1);
      assert.equal(requested.length, 0);
    } finally {
      await worker.evaluate('chrome.storage.local.set({provider:"macos-say-wav-v1",rate:2,brainRotPreviousRate:null})');
      await startService(port);
    }
  });


  async function capture(page, name, bringToFront = true) {
    if (!screenshots) return;
    await mkdir(screenshots, { recursive: true });
    if (bringToFront) await page.command('Page.bringToFront');
    const { data } = await page.command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(join(screenshots, name + '.png'), Buffer.from(data, 'base64'));
  }

  async function storeCapture(page, name, zoom) {
    if (!storeScreenshots) return;
    await mkdir(storeScreenshots, { recursive: true });
    await page.command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    try {
      await page.command('Page.bringToFront');
      if (zoom) await page.evaluate(`document.documentElement.style.zoom = '${zoom}'`);
      const { data } = await page.command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      await writeFile(join(storeScreenshots, name + '.png'), Buffer.from(data, 'base64'));
    } finally {
      if (zoom) await page.evaluate("document.documentElement.style.zoom = ''");
      await page.command('Emulation.setDeviceMetricsOverride', { width: 1180, height: 900, deviceScaleFactor: 1, mobile: false });
    }
  }

  await t.test('extracts semantically ordered content while excluding interface and duplicate math', async () => {
    const result = await tab.evaluate(`(() => { ${extractor}
      return promptReaderExtraction.extract(promptReaderExtraction.responses(document)[0]);
    })()`);
    const tokens = ['## Benchmark report', 'Dr. Rivera measured 3.14 volts. Another sentence follows.',
      'Formula $x^2 + y^2$ is inline.', '- Alpha', '- Beta', '  - Nested bullet', '3. Third step', '8. Eighth step',
      'Run results', '| Name | Value |', '| Hz | 2 \\| 3 |', '```js\nif (result) {\n  console.log("Keep indentation.");\n}\n```',
      '$$\nE=mc^2\n$$', 'Last line is meaningful.'];
    let cursor = 0;
    for (const token of tokens) {
      const index = result.indexOf(token, cursor);
      assert.ok(index >= cursor, `Missing or out of order: ${token}\n${result}`);
      cursor = index + token.length;
    }
    assert.doesNotMatch(result, /Copy|Duplicate|duplicate|Invisible|Hidden|Unrelated/);
    const document = segmentText(result);
    const segments = document.segments.map((_, index) => segmentSource(document, index));
    assert.equal(segments.join(''), result);
    assert.ok(segments.some(segment => segment.trim() === 'Dr. Rivera measured 3.14 volts.'));
    assert.ok(segments.some(segment => segment.trim() === 'Another sentence follows.'));
  });

  await t.test('adds one button per dynamic turn and gates explicit and composer-indicated streaming', async () => {
    await tab.command('Page.bringToFront');
    const partial = testResponse('partial', '<p>Partial response text.</p>', 'data-is-streaming="true"');
    await tab.evaluate(`document.querySelector('main').insertAdjacentHTML('beforeend', ${JSON.stringify(partial)})`);
    await until(async () => (await countButtons(tab)) === 3, 'dynamic speaker');
    await click(tab, `#partial ${speaker}`);
    await expectText(tab, 'status', /Wait for the assistant/);
    assert.equal(requested.length, 0);
    await tab.evaluate(`(() => {
      document.querySelector('#partial').dataset.isStreaming = 'false';
      const stop = document.createElement('button');
      stop.dataset.testid = 'stop-button';
      stop.textContent = 'Stop generating';
      document.body.append(stop);
    })()`);
    await tab.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    assert.equal(await tab.evaluate(`document.querySelector('#partial ${speaker}').getAttribute('aria-disabled')`), 'true');
    await click(tab, `#partial ${speaker}`);
    await expectText(tab, 'status', /Wait for the assistant/);
    assert.equal(requested.length, 0);
    await control(tab, 'close');
    await tab.evaluate(`document.querySelector('main').insertAdjacentHTML('beforeend',
      '<article id="next-user" data-turn="user"><p>A new user turn.</p></article>')`);
    await until(() => tab.evaluate(`document.querySelector('#partial ${speaker}').getAttribute('aria-disabled') === 'false'`),
      'older answer is completed while the next response has not mounted');
    await tab.evaluate(`document.querySelector('#next-user').remove(); document.querySelector('[data-testid="stop-button"]').remove()`);
    await until(() => tab.evaluate(`document.querySelector('#partial ${speaker}').getAttribute('aria-disabled') === 'false'`),
      'completed dynamic response');
    await tab.evaluate(`document.querySelector('#partial p').append(document.createTextNode(' Final text.'))`);
    await delay(120);
    assert.equal(await countButtons(tab), 3);
    assert.equal(requested.length, 0, 'a closed panel must not autoplay');
    await tab.evaluate(`document.querySelector('#partial').remove()`);
  });

  await t.test('speaks a selected response through the authenticated loopback route and restores replay speed', async () => {
    await click(tab, `#rich ${speaker}`);
    await expectText(tab, 'status', /Playing · 2×.*Segment 1\//);
    await expectText(tab, 'segment', '## Benchmark report');
    assert.ok(requested.some(item => item.text.trim() === '## Benchmark report'));
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'offscreen audio document');
    await until(() => engine.evaluate('silentMedia.tracks.at(-1)?.decoded?.duration > 0'), 'WAV decode');
    assert.equal(await engine.evaluate('silentMedia.tracks.at(-1).preservesPitch'), true);
    await control(tab, 'replaySentence');
    await expectText(tab, 'status', /Playing · 1\.5×.*Segment 1\//);
    assert.equal(await engine.evaluate('silentMedia.tracks.at(-1).playbackRate'), 1.5);
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(tab, 'status', /Playing · 2×.*Segment 2\//);
    await control(tab, 'replayParagraph');
    await expectText(tab, 'status', /Playing · 1\.5×.*Segment 2\//);
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(tab, 'status', /Playing · 1\.5×.*Segment 3\//);
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(tab, 'status', /Playing · 2×.*Segment 4\//);
    assert.equal(requested.filter(item => item.text.trim() === '## Benchmark report').length, 1);
  });

  await t.test('reads latest by shortcut, ignores typing and routes an explicit text selection', async () => {
    await tab.evaluate('document.querySelector("#composer").focus()');
    await key(tab, 'KeyR', { alt: true, value: 'r' });
    await delay(100);
    assert.match(await read(tab, 'status'), /Segment 4\//);
    await tab.evaluate('document.querySelector("#composer").blur()');
    await key(tab, 'KeyR', { alt: true, value: 'r' });
    await expectText(tab, 'segment', 'Latest completed answer.');
    await expectText(tab, 'status', /Playing · 2×/);
    await key(tab, 'Space', { alt: true, value: ' ' });
    await expectText(tab, 'status', /Paused · 2×/);
    await key(tab, 'Space', { alt: true, value: ' ' });
    await expectText(tab, 'status', /Playing · 2×/);
    await key(tab, 'ArrowRight', { alt: true });
    await expectText(tab, 'segment', 'Its second sentence.');

    const selection = 'Explicit highlighted sample.';
    await worker.evaluate(`(async () => {
      const [target] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.sendMessage(target.id, { type: 'selection', text: ${JSON.stringify(selection)} }, { frameId: 0 });
    })()`);
    await expectText(tab, 'segment', selection);
    assert.ok(requested.some(item => item.text === selection));
  });

  await t.test('recovers the same segment after disconnecting and restarting the service', async () => {
    await stopService();
    const response = testResponse('offline', '<p>Offline probe, retry this sentence. A second sentence follows.</p><p>Mid-session retry anchor.</p>');
    await tab.evaluate(`document.querySelector('main').insertAdjacentHTML('beforeend', ${JSON.stringify(response)})`);
    await click(tab, `#offline ${speaker}`);
    await expectText(tab, 'status', /Local service unavailable/);
    await expectText(tab, 'error', /npm run service -- start/);
    await expectText(tab, 'segment', 'Offline probe, retry this sentence.');
    await startService(port);
    await control(tab, 'retry');
    await expectText(tab, 'status', /Playing · 2×.*Segment 1\//);
    await expectText(tab, 'segment', 'Offline probe, retry this sentence.');

    await stopService();
    await control(tab, 'nextParagraph');
    await expectText(tab, 'error', /Synthesis failed at segment 3/);
    await expectText(tab, 'segment', 'Mid-session retry anchor.');
    await startService(port);
    await control(tab, 'toggle');
    await expectText(tab, 'status', /Playing · 2×.*Segment 3\//);
    await expectText(tab, 'segment', 'Mid-session retry anchor.');

    await tab.evaluate(`document.querySelector('#offline p').textContent = 'Native probe. A newly uncached sentence.'`);
    await click(tab, `#offline ${speaker}`);
    await expectText(tab, 'status', /Playing · 2×.*Segment 1\//);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'offscreen audio after reconnect');
    await until(() => engine.evaluate('silentMedia.tracks.at(-1)?.decoded?.duration > 0'), 'reconnected WAV decode');
    if (nativeTest) assert.ok(await engine.evaluate('silentMedia.tracks.at(-1).decoded.duration > 0.1'));
  });

  await t.test('handles SPA navigation and does not bind stale responses to the new conversation', async () => {
    await tab.evaluate('history.pushState({}, "", "/c/navigated")');
    await until(async () => (await countButtons(tab)) === 0, 'old speakers removed on navigation');
    assert.equal(await tab.evaluate('document.querySelector(\'[data-promptreader="player"]\').hidden'), false);
    await expectText(tab, 'toggle', 'Read latest');
    const next = testResponse('new-turn', '<p>New conversation answer. A fresh second sentence.</p>');
    await tab.evaluate(`document.querySelector('main').innerHTML = ${JSON.stringify(next)}`);
    await until(async () => (await countButtons(tab)) === 1, 'new conversation speaker');
    await click(tab, `#new-turn ${speaker}`);
    await expectText(tab, 'segment', 'New conversation answer.');
  });

  const second = await chrome.page('https://chatgpt.com/c/second-tab', fixture);
  await t.test('replaces the previous tab session without overlapping audio and handles rapid controls', async () => {
    await click(second, `#latest ${speaker}`);
    await expectText(second, 'status', /Playing · 2×/);
    await expectText(tab, 'status', /Playback moved/);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'shared audio document');
    assert.equal(await engine.evaluate('silentMedia.maxActive'), 1);
    await key(second, 'ArrowRight', { alt: true });
    await key(second, 'ArrowLeft', { alt: true });
    await key(second, 'ArrowDown', { alt: true });
    await expectText(second, 'segment', 'Another paragraph ends here.');
    await expectText(second, 'status', /Playing · 2×/);
    await control(second, 'stop');
    await expectText(second, 'status', /Ready · 2× · Segment 1\//);
    assert.equal(await engine.evaluate('silentMedia.tracks.some(track => track.active)'), false);
  });

  await t.test('restores the selected sentence after Chrome closes the idle audio document', async () => {
    await control(second, 'nextSentence');
    await expectText(second, 'status', /Paused · 2× · Segment 2\//);
    await worker.evaluate('chrome.offscreen.closeDocument()');
    await control(second, 'toggle');
    await expectText(second, 'status', /Playing · 2× · Segment 2\//);
    await expectText(second, 'segment', 'Its second sentence.');
    await control(second, 'stop');
  });

  await t.test('persists voice, speed, minimize state and configurable key bindings', async () => {
    await second.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#rate').focus()`);
    await key(second, 'Digit3', { value: '3', text: '3' });
    await expectText(second, 'status', /3×/);
    await control(second, 'replaySentence');
    await expectText(second, 'status', /Playing · 1\.5×/);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'audio for preference replay');
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(second, 'status', /Playing · 3×/);
    await second.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#voice').focus()`);
    await key(second, 'KeyD', { value: 'd', text: 'd' });
    const voice = await until(() => worker.evaluate('chrome.storage.local.get("voice").then(x => x.voice)'), 'stored voice');
    await second.evaluate('document.documentElement.classList.add("dark")');
    await until(() => second.evaluate(`getComputedStyle(document.querySelector('[data-promptreader="player"]')).colorScheme === 'dark'`),
      'player follows the ChatGPT theme');
    await control(second, 'position');
    await control(second, 'minimize');
    const settings = await worker.evaluate('chrome.storage.local.get(["voice","rate","replayRate","minimized","corner"])');
    assert.deepEqual(settings, { voice, rate: 3, replayRate: 1.5, minimized: true, corner: 'bottom-left' });

    const options = await chrome.extensionPage(`${extensionOrigin}/extension/options.html`);
    await until(() => options.evaluate('document.querySelectorAll("#shortcuts select").length === 7'), 'shortcut settings');
    await options.evaluate(`document.querySelector('[name="latest"]').value = 'KeyL';
      document.querySelector('[name="brainRot"]').value = 'KeyG';
      document.querySelector('form').addEventListener('submit', event => event.preventDefault(), {once:true});
      document.querySelector('form').requestSubmit();`);
    await until(() => worker.evaluate('chrome.storage.local.get("shortcuts").then(x => x.shortcuts?.latest === "KeyL" && x.shortcuts?.brainRot === "KeyG")'),
      'custom shortcut saved');
    const fresh = await chrome.page('https://chatgpt.com/c/preferences', fixture);
    await until(async () => (await countButtons(fresh)) === 2, 'fresh tab speakers');
    await key(fresh, 'KeyL', { alt: true, value: 'l' });
    await expectText(fresh, 'status', /Playing · 3×/);
    assert.equal(await fresh.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('main').hidden`), true);
    assert.equal(await fresh.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#voice').value`), voice);
    assert.equal(await fresh.evaluate(`document.querySelector('[data-promptreader="player"]').dataset.corner`), 'bottom-left');
    await control(fresh, 'minimize');
    await control(fresh, 'close');
  });

  await t.test('plays every sentence of a 10,000-word simulated response in the shared engine', async () => {
    const long = await chrome.page('https://chatgpt.com/c/long', '<!doctype html><main></main>');
    const paragraphs = longText.split('\n\n').map(value => `<p>${value}</p>`).join('');
    await long.evaluate(`document.querySelector('main').innerHTML = ${JSON.stringify(testResponse('long', paragraphs))}`);
    await click(long, `#long ${speaker}`);
    await expectText(long, 'status', /Playing · 3× · Segment 1\/1000/);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'offscreen audio for long response');
    const result = await engine.evaluate(`(async () => {
      let endCount = 0;
      for (; endCount < 1000; ++endCount) {
        for (let waits = 0; !silentMedia.tracks.at(-1)?.active || !silentMedia.tracks.at(-1)?.decoded; waits++) {
          if (waits > 500) throw new Error('Playback stopped at segment ' + (endCount + 1));
          await new Promise(resolve => setTimeout(resolve, 2));
        }
        silentMedia.tracks.at(-1).end();
        await Promise.resolve();
      }
      return { endCount, maxActive: silentMedia.maxActive };
    })()`);
    assert.deepEqual(result, { endCount: 1000, maxActive: 1 });
    await expectText(long, 'status', /Complete · 3× · Segment 1000\/1000/);
  });
  await t.test('recognizes the signed-in rollout markup and waits for both turn and composer completion', async () => {
    const rollout = await chrome.page('https://chatgpt.com/c/rollout', rolloutFixture);
    await until(async () => (await countButtons(rollout)) === 2, 'one speaker per rollout assistant');
    const initial = requested.length;
    const markup = await rollout.evaluate(`(() => { ${extractor}
      const responses = promptReaderExtraction.responses(document);
      return responses.map(response => ({
        status: promptReaderExtraction.status(response, responses, document),
        text: promptReaderExtraction.extract(response),
      }));
    })()`);
    assert.deepEqual(markup.map(item => item.status), ['complete', 'streaming']);
    assert.match(markup[0].text, /Completed rollout answer/);
    assert.doesNotMatch(markup[0].text, /ChatGPT said|Unrelated prompt|Listen/);
    await click(rollout, `#rollout-streaming ${speaker}`);
    await expectText(rollout, 'status', /Wait for the assistant/);
    assert.equal(requested.length, initial);
    await control(rollout, 'diagnostics');
    await expectText(rollout, 'diagnostics-output', /Detected assistant responses: 2\s+Completed responses: 1\s+Streaming responses: 1/);
    await control(rollout, 'toggle');
    await expectText(rollout, 'segment', 'Completed rollout answer.');
    await expectText(rollout, 'status', /Playing/);
    await rollout.evaluate(`document.querySelector('#rollout-streaming').dataset.talvtTurnState = 'complete'`);
    await rollout.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    assert.equal(await rollout.evaluate(`document.querySelector('#rollout-streaming ${speaker}').getAttribute('aria-disabled')`), 'true');
    await rollout.evaluate(`document.querySelector('#rollout-streaming p').textContent = 'The rollout answer is now complete.';
      document.querySelector('#rollout-stop').hidden = true`);
    await expectText(rollout, 'diagnostics-output', /Completed responses: 2\s+Streaming responses: 0/);
    assert.equal(await rollout.evaluate(`document.querySelector('#rollout-streaming ${speaker}').getAttribute('aria-disabled')`), 'false');
    await expectText(rollout, 'segment', 'The rollout answer is now complete.');
    await expectText(rollout, 'status', /Playing/);
  });

  await t.test('probes voices without a readable turn and distinguishes offline and empty inventory', async () => {
    const empty = await chrome.page('https://chatgpt.com/c/empty', '<!doctype html><main></main>');
    await until(() => empty.evaluate(`!!document.querySelector('[data-promptreader="player"]')`), 'installed player');
    const initial = requested.length;
    await worker.evaluate(`(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.sendMessage(tab.id, { type: 'diagnostics' }, { frameId: 0 });
    })()`);
    await expectText(empty, 'diagnostics-output', /Service: Local service connected\s+Detected assistant responses: 0\s+Completed responses: 0\s+Streaming responses: 0\s+Available voices: [1-9]/);
    assert.equal(await empty.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#voice').disabled`), false);
    assert.equal(await read(empty, 'toggle'), 'Read latest');
    await control(empty, 'toggle');
    await expectText(empty, 'status', /No assistant responses detected/);
    await stopService();
    await control(empty, 'checkService');
    await expectText(empty, 'diagnostics-output', /Service: Local service unavailable[\s\S]+Available voices: 0[\s\S]+npm run service -- start/);
    emptyVoiceInventory = true;
    await startService(port);
    await control(empty, 'retry');
    await expectText(empty, 'diagnostics-output', /Local service connected · No voices available[\s\S]+Accessibility/);
    await stopService();
    emptyVoiceInventory = false;
    await startService(port);
    await control(empty, 'retry');
    await expectText(empty, 'diagnostics-output', /Service: Local service connected\s+[\s\S]+Available voices: [1-9]/);
    assert.equal(requested.length, initial);
  });

  const autoFixture = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Listening study · Auto-read fixture</title><style>
    :root { color-scheme: dark; font: 16px/1.6 system-ui; background: #212121; color: #e8e8e8; }
    body { margin: 0; }
    header { padding: 15px 28px; border-bottom: 1px solid #404040; font-weight: 600; }
    main, form { margin: 32px 28px; width: min(42rem, 54%); }
    article { margin: 1rem 0; padding: 1rem; background: #292929; border: 1px solid #414141; border-radius: 14px; }
    article p { margin-block: .4rem; }
    form { display: flex; gap: .5rem; align-items: center; }
    textarea { flex: 1; min-width: 0; border-color: #555; border-radius: 12px; padding: .65rem; }
    </style></head><body><header>Listening study · Synthetic conversation</header><main>
    ${testResponse('original-history', '<p>Auto-read historical answer.</p>')}
    </main><form data-chatgpt-composer><textarea aria-label="Prompt"></textarea>
    <button type="button" aria-label="Send prompt">Send</button></form></body></html>`;

  async function openAutoPanel(page, expectLocal = true, serviceLabel = /Service: Local service connected/) {
    await page.command('Page.bringToFront');
    await until(() => page.evaluate(`!!document.querySelector('[data-promptreader="player"]')`), 'auto-read player-mounted');
    await worker.evaluate(`(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.sendMessage(tab.id, { type: 'diagnostics' }, { frameId: 0 });
    })()`);
    await expectText(page, 'diagnostics-output', serviceLabel);
    if (expectLocal) await until(() => page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#autoRead').checked`), 'default local Auto-read setting');
  }

  async function addAnswer(page, id, content, status = 'streaming') {
    const html = testResponse(id, `<p>${content}</p>`, `data-is-streaming="${status === 'streaming'}"`);
    await page.evaluate(`document.querySelector('main').insertAdjacentHTML('beforeend', ${JSON.stringify(html)})`);
    await until(() => page.evaluate(`!!document.querySelector('#${id} ${speaker}')`), `speaker for ${id}`);
  }

  const finishAutoTurn = (page, ...ids) => page.evaluate(`for (const id of ${JSON.stringify(ids)}) {
    document.getElementById(id).dataset.isStreaming = 'false';
  }`);
  const requestedText = phrase => requested.filter(item => item.text.trim().startsWith(phrase));
  const field = (page, id) => page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#${id}').value`);
  const highlighted = page => page.evaluate(`[...(CSS.highlights.get('promptreader-current-sentence') ?? [])]
    .map(range => range.toString()).join('')`);

  async function timelinePointer(page, selector, shadow = true) {
    const input = shadow ? `document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#progress')`
      : 'document.querySelector("#progress")';
    await page.command('Page.bringToFront');
    const bounds = await until(() => page.evaluate(`(() => {
      const input = ${input};
      if (!input || input.disabled) return;
      input.scrollIntoView({ block: 'center' });
      const rect = input.getBoundingClientRect();
      if (rect.width && rect.height) return { left: rect.left, width: rect.width, y: rect.top + rect.height / 2 };
    })()`), `seekable timeline for ${selector}`);
    return async (type, fraction, dragging = false) => {
      const x = bounds.left + 7 + fraction * (bounds.width - 14);
      const button = type === 'mouseMoved' ? 'none' : 'left';
      await page.command('Input.dispatchMouseEvent', {
        type, x, y: bounds.y, button, buttons: dragging ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1,
      });
    };
  }

  await t.test('timeline previews during a drag and seeks on release with synced 4× playback', async t => {
    t.after(() => worker.evaluate('chrome.storage.local.set({rate:3,brainRotPreviousRate:null,minimized:false})'));
    const answer = testResponse('timeline-answer',
      '<p>Timeline alpha begins. Timeline bravo follows.</p><p>Timeline charlie follows. Timeline delta follows. Timeline echo follows. Timeline foxtrot ends.</p>');
    const page = await chrome.page('https://chatgpt.com/c/timeline-seek', `<!doctype html><main>${answer}</main>`);
    await until(async () => await countButtons(page) === 1, 'timeline response speaker');
    await click(page, `#timeline-answer ${speaker}`);
    await expectText(page, 'status', /Playing · 3× · Segment 1\/6/);
    await control(page, 'brainRot');
    await expectText(page, 'status', /Playing · 4× · Segment 1\/6/);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'timeline audio');
    await engine.evaluate(`(() => {
      const track = silentMedia.tracks.at(-1);
      track.duration = 12;
      track.currentTime = 0;
      track.dispatchEvent(new Event('loadedmetadata'));
    })()`);
    const pointer = await timelinePointer(page, 'ChatGPT');
    await pointer('mouseMoved', .08);
    await expectText(page, 'timeline-preview', /Est\. .*Sentence 1\/6.*Clip .*\(audio\).*Timeline alpha begins/);
    await pointer('mousePressed', .08, true);
    await pointer('mouseReleased', .08);
    await until(() => engine.evaluate('silentMedia.tracks.at(-1).currentTime > 5'), 'native clip position updated');

    await pointer('mousePressed', .08, true);
    for (const fraction of [.92, .21, .95, .39, .74, .9]) await pointer('mouseMoved', fraction, true);
    await key(page, 'ArrowRight');
    await expectText(page, 'timeline-preview', /Est\. .*Sentence 6\/6.*Start of sentence.*Timeline foxtrot ends/);
    assert.match(await read(page, 'status'), /Playing · 4× · Segment 1\/6/);
    assert.equal(requestedText('Timeline foxtrot').length, 0, 'dragging does not synthesize the uncached preview');
    assert.equal(await highlighted(page), 'Timeline alpha begins.');
    await pointer('mouseReleased', .9);
    await expectText(page, 'status', /Playing · 4× · Segment 6\/6 · Paragraph 2\/2/);
    assert.equal(await highlighted(page), 'Timeline foxtrot ends.');
    assert.equal(requestedText('Timeline foxtrot').length, 1);

    await control(page, 'toggle');
    await expectText(page, 'status', /Paused · 4×/);
    const trackCount = await engine.evaluate('silentMedia.tracks.length');
    const pausedPointer = await timelinePointer(page, 'paused ChatGPT');
    await pausedPointer('mousePressed', .08, true);
    await pausedPointer('mouseReleased', .08);
    await expectText(page, 'status', /Paused · 4× · Segment 1\/6 · Paragraph 1\/2/);
    assert.equal(await highlighted(page), 'Timeline alpha begins.');
    assert.equal(await engine.evaluate('silentMedia.tracks.length'), trackCount);
    await key(page, 'ArrowRight');
    await expectText(page, 'status', /Paused · 4× · Segment 2\/6/);
    assert.equal(await highlighted(page), 'Timeline bravo follows.');
    await key(page, 'Home');
    await expectText(page, 'status', /Paused · 4× · Segment 1\/6/);
    await control(page, 'replaySentence');
    await expectText(page, 'status', /Playing · 1\.5× · Segment 1\/6/);
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(page, 'status', /Playing · 4× · Segment 2\/6/);
    assert.equal(requestedText('Timeline alpha').length, 1);
    await control(page, 'brainRot');
    await expectText(page, 'status', /Playing · 3×/);
    await control(page, 'toggle');
    await expectText(page, 'status', /Paused · 3×/);
    const requestsBefore = requested.length;
    await worker.evaluate('chrome.offscreen.closeDocument()');
    await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#progress').focus()`);
    await key(page, 'End');
    await expectText(page, 'status', /Paused · 3× · Segment 6\/6/);
    assert.equal(requested.length, requestsBefore, 'restoring a paused seek after media document shutdown does not synthesize');
    await control(page, 'close');
  });

  await t.test('Brain Rot Mode persists, drives 4× Auto-read and highlighting, and restores the previous rate', async () => {
    const page = await chrome.page('https://chatgpt.com/c/brain-rot', autoFixture);
    await openAutoPanel(page);
    await until(async () => await field(page, 'rate') === '3', 'previous saved rate');
    await control(page, 'brainRot');
    await until(async () => await field(page, 'rate') === '4', '4× preset');
    assert.deepEqual(await worker.evaluate('chrome.storage.local.get(["rate","brainRotPreviousRate"])'),
      { rate: 4, brainRotPreviousRate: 3 });
    const fresh = await chrome.page('https://chatgpt.com/c/brain-rot-fresh', autoFixture);
    await openAutoPanel(fresh);
    await until(async () => await field(fresh, 'rate') === '4', 'preset speed restored in a new tab');
    await control(fresh, 'close');
    await page.command('Page.bringToFront');
    await addAnswer(page, 'extreme-auto', 'Extreme speed starts here. The highlight moves here next.');
    await finishAutoTurn(page, 'extreme-auto');
    await expectText(page, 'status', /Playing · 4× · Segment 1\/2/);
    await until(async () => await highlighted(page) === 'Extreme speed starts here.', '4× first sentence highlight');
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, '4× audio document');
    await control(page, 'replaySentence');
    await expectText(page, 'status', /Playing · 1\.5× · Segment 1\/2/);
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(page, 'status', /Playing · 4× · Segment 2\/2/);
    await until(async () => await highlighted(page) === 'The highlight moves here next.', '4× next sentence highlight');
    assert.equal(requestedText('Extreme speed starts here').length, 1);
    await key(page, 'KeyG', { alt: true, value: 'g' });
    await expectText(page, 'status', /Playing · 3× · Segment 2\/2/);
    assert.equal(await engine.evaluate('silentMedia.tracks.at(-1).playbackRate'), 3);
    assert.equal(await read(page, 'brainRot'), 'Brain Rot Mode');
    await control(page, 'close');
  });
  await t.test('auto-reads consecutive completed responses, replaces replay and deduplicates remounts', async () => {
    if (screenshots) await worker.evaluate('chrome.storage.local.set({corner:"bottom-right"})');
    const page = await chrome.page('https://chatgpt.com/c/auto-consecutive', autoFixture);
    await openAutoPanel(page);
    await delay(350);
    assert.equal(requestedText('Auto-read historical answer').length, 0);
    await addAnswer(page, 'auto-one', 'The playback speed stays independent of the voice. You can replay a sentence without changing your usual pace.');
    await delay(350);
    assert.equal(requestedText('The playback speed stays independent of the voice').length, 0);
    await capture(page, 'demo-auto-waiting');
    await finishAutoTurn(page, 'auto-one');
    await expectText(page, 'segment', 'The playback speed stays independent of the voice.');
    await expectText(page, 'status', /Playing · 3× · Segment 1\/2/);
    await capture(page, 'demo-auto-playing');
    if (storeScreenshots) {
      await control(page, 'diagnostics');
      await page.evaluate(`document.querySelector('header').textContent = 'Listening study / Sample conversation';
        document.getElementById('original-history').querySelector('p').textContent = 'Why does the reading speed stay steady after I change voices?'`);
      await storeCapture(page, '01-chatgpt-auto-read');
    }
    const selected = await worker.evaluate('chrome.storage.local.get("voice").then(x => x.voice)');
    assert.equal(requestedText('The playback speed stays independent of the voice')[0].voice, selected);
    await control(page, 'replaySentence');
    await expectText(page, 'status', /Playing · 1\.5×/);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'auto-read engine');
    await engine.evaluate(`(() => {
      const track = silentMedia.tracks.at(-1);
      track.duration = 1;
      track.currentTime = 0.75;
      track.dispatchEvent(new Event('timeupdate'));
    })()`);
    await until(() => page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#progress').value > 0`),
      'previous response progress');

    await addAnswer(page, 'auto-two', 'Automatic answer two.');
    await finishAutoTurn(page, 'auto-two');
    await expectText(page, 'segment', 'Automatic answer two.');
    await expectText(page, 'status', /Playing · 3× · Segment 1\/1/);
    assert.equal(await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#progress').valueAsNumber`), 0);
    const playCount = await engine.evaluate('silentMedia.tracks.length');
    await page.evaluate(`(() => {
      const item = document.querySelector('#auto-two');
      const replaced = item.cloneNode(true);
      replaced.querySelector('[data-promptreader]').remove();
      item.replaceWith(replaced);
      replaced.setAttribute('class', 'layout-changed');
    })()`);
    await delay(550);
    assert.equal(await engine.evaluate('silentMedia.tracks.length'), playCount);
    assert.equal(await countButtons(page), 3);
  });

  await t.test('keeps an open panel through new and existing conversations without reading loaded history', async () => {
    const page = await chrome.page('https://chatgpt.com/c/auto-route', autoFixture);
    await openAutoPanel(page);
    await page.evaluate('history.pushState({}, "", "/")');
    await until(async () => (await countButtons(page)) === 0, 'stale route suppressed');
    assert.equal(await page.evaluate(`document.querySelector('[data-promptreader="player"]').hidden`), false);
    await page.evaluate('document.querySelector("main").replaceChildren()');
    await click(page, 'button[aria-label="Send prompt"]');
    await page.evaluate('history.pushState({}, "", "/c/local-chatgpt%3A01920bb1-49c3-4bed-8a17-b9716038bb67")');
    await page.evaluate('history.replaceState({}, "", "/c/01920bb2-51bb-4357-9f44-5083451ed693")');
    await addAnswer(page, 'instant-first', 'First answer in the new conversation.', 'complete');
    await expectText(page, 'segment', 'First answer in the new conversation.');
    await expectText(page, 'status', /Playing · 3×/);

    await page.evaluate('history.pushState({}, "", "/c/auto-history")');
    await until(async () => (await countButtons(page)) === 0, 'leaving the first answer');
    await expectText(page, 'toggle', 'Read latest');
    await page.evaluate('document.querySelector("main").replaceChildren()');
    await delay(350);
    await addAnswer(page, 'loaded-history', 'Delayed historical answer.', 'complete');
    await delay(500);
    assert.equal(requestedText('Delayed historical answer').length, 0);
    await addAnswer(page, 'after-switch', 'Fresh answer after switching.');
    await finishAutoTurn(page, 'after-switch');
    await expectText(page, 'segment', 'Fresh answer after switching.');
    await page.command('Page.navigate', { url: 'https://chatgpt.com/c/auto-hard-navigation' });
    await until(() => page.evaluate(`location.pathname === '/c/auto-hard-navigation' &&
      document.querySelector('[data-promptreader="player"]')?.hidden === false`), 'panel restored after full navigation');
    await expectText(page, 'toggle', 'Read latest');
    assert.equal(requestedText('Auto-read historical answer').length, 0);
  });

  await t.test('keeps Auto-read active when minimized and suppresses replies while disabled or closed', async () => {
    const page = await chrome.page('https://chatgpt.com/c/auto-visibility', autoFixture);
    await openAutoPanel(page);
    await control(page, 'autoRead');
    await until(() => worker.evaluate('chrome.storage.local.get("autoReadByProvider").then(x => x.autoReadByProvider?.["macos-say-wav-v1"] === false)'),
      'persisted Auto-read off');
    await addAnswer(page, 'disabled-auto', 'Answer while Auto-read is off.');
    await finishAutoTurn(page, 'disabled-auto');
    await delay(450);
    assert.equal(requestedText('Answer while Auto-read is off').length, 0);

    await control(page, 'autoRead');
    await until(() => worker.evaluate('chrome.storage.local.get("autoReadByProvider").then(x => x.autoReadByProvider?.["macos-say-wav-v1"] === true)'),
      'persisted Auto-read on');
    await delay(400);
    assert.equal(requestedText('Answer while Auto-read is off').length, 0);
    await control(page, 'minimize');
    assert.equal(await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('main').hidden`), true);
    await addAnswer(page, 'minimized-auto', 'Answer while the player is minimized.');
    await finishAutoTurn(page, 'minimized-auto');
    await expectText(page, 'segment', 'Answer while the player is minimized.');
    await addAnswer(page, 'after-close', 'Answer that finishes after close.');
    await control(page, 'close');
    await finishAutoTurn(page, 'after-close');
    await delay(450);
    assert.equal(requestedText('Answer that finishes after close').length, 0);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'stopped Auto-read engine');
    assert.equal(await engine.evaluate('silentMedia.tracks.some(track => track.active)'), false);
    await openAutoPanel(page);
    await delay(450);
    assert.equal(requestedText('Answer that finishes after close').length, 0);
  });

  await t.test('handles rapid completions and same-turn regeneration without replaying stale generations', async () => {
    const page = await chrome.page('https://chatgpt.com/c/auto-rapid', autoFixture);
    await openAutoPanel(page);
    await addAnswer(page, 'rapid-first', 'An older reply completed in the same batch.');
    await addAnswer(page, 'rapid-second', 'The newest reply in the batch.');
    await finishAutoTurn(page, 'rapid-first', 'rapid-second');
    await expectText(page, 'segment', 'The newest reply in the batch.');
    assert.equal(requestedText('An older reply completed in the same batch').length, 0);
    await page.evaluate(`document.querySelector('#rapid-second').dataset.isStreaming = 'true';
      document.querySelector('#rapid-second p').textContent = 'A regenerated answer replaces the previous version.'`);
    await until(() => page.evaluate(`document.querySelector('#rapid-second ${speaker}').getAttribute('aria-disabled') === 'true'`),
      'streaming regeneration observed');
    await finishAutoTurn(page, 'rapid-second');
    await expectText(page, 'segment', 'A regenerated answer replaces the previous version.');
    await until(() => requestedText('A regenerated answer replaces the previous version').length > 0,
      'regenerated answer accepted by the authenticated service');
    assert.equal(requestedText('A regenerated answer replaces the previous version').length, 1);
  });

  const selectByLetter = async (page, id, letter) => {
    await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#${id}').focus()`);
    await key(page, /[0-9]/.test(letter) ? `Digit${letter}` : `Key${letter.toUpperCase()}`, { value: letter, text: letter });
  };
  const configure = async body => {
    const result = await pairedRequest(`http://127.0.0.1:${port}`, extensionOrigin, clientKey, 'speech/configure',
      body, AbortSignal.timeout(10000));
    assert.equal(result.status, 200);
  };

  await t.test('ElevenLabs leaves playback idle when only restricted voices are listed', async () => {
    libraryOnly = true;
    try {
      const page = await chrome.page('https://chatgpt.com/c/library-only', autoFixture);
      await openAutoPanel(page);
      await selectByLetter(page, 'provider', 'e');
      await expectText(page, 'error', /Choose an ElevenLabs voice/);
      assert.equal(await field(page, 'voice'), '');
      await control(page, 'freeApiOnly');
      await expectText(page, 'voice', 'No Free API candidates');
      await addAnswer(page, 'library-answer', 'The list alone cannot grant synthesis access.', 'complete');
      await control(page, 'toggle');
      await expectText(page, 'error', /Choose an ElevenLabs voice/);
      assert.equal(premiumRequests.length, 0);
      await selectByLetter(page, 'provider', 'm');
      await until(async () => await field(page, 'voice') !== '', 'restored macOS inventory');
      await control(page, 'close');
    } finally {
      libraryOnly = false;
    }
  });

  await t.test('ElevenLabs voice search, favorites, model, preview, replay, highlighting, and paid Auto-read opt-in', async () => {
    const page = await chrome.page('https://chatgpt.com/c/premium', autoFixture);
    await openAutoPanel(page);
    await selectByLetter(page, 'provider', 'e');
    await until(async () => await field(page, 'voice') === 'alba01', 'mocked ElevenLabs voice inventory and selection');
    await expectText(page, 'cloud-disclosure', /receives the text/);
    assert.equal(await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#autoRead').checked`), false);
    await expectText(page, 'voice', /Alba · en · Pre-made default · Free API candidate/);
    await expectText(page, 'voice', /Coral · Community \(Voice Library\) · Professional clone · Free API restricted/);
    await expectText(page, 'voice', /Eldrin · Infinity \(Voice Library\) · Free API restricted/);
    await selectByLetter(page, 'voice', 'c');
    await until(async () => await field(page, 'voice') === 'coral01', 'explicit community voice selection');
    await control(page, 'freeApiOnly');
    await expectText(page, 'filtered-voice', /Current playback voice: Coral/);
    assert.equal(await field(page, 'voice'), '');
    assert.doesNotMatch(await read(page, 'voice'), /Coral|Eldrin/);
    assert.equal(await worker.evaluate(`chrome.storage.local.get('elevenVoice').then(x => x.elevenVoice)`), 'coral01');
    assert.equal(premiumRequests.length, 0);

    await page.evaluate(`(() => {
      const query = document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#voiceSearch');
      query.value = 'bryn';
      query.dispatchEvent(new Event('input'));
    })()`);
    assert.equal(await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#voice option[value="coral01"]')`), null);
    await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#voiceSearch').focus()`);
    await key(page, 'Enter');
    await until(async () => await field(page, 'voice') === 'bryn01', 'new paid voice');
    await control(page, 'freeApiOnly');
    await expectText(page, 'voice', /Coral · Community/);
    await control(page, 'favorite');
    await until(() => worker.evaluate(`chrome.storage.local.get('favorites').then(x => x.favorites?.elevenlabs?.includes('bryn01'))`),
      'persisted favorite');
    await selectByLetter(page, 'model', 'm');
    await until(async () => await field(page, 'model') === 'eleven_multilingual_v2', 'Multilingual selected');
    await selectByLetter(page, 'rate', '2');
    await until(async () => await field(page, 'rate') === '2', 'preview speed 2×');

    await addAnswer(page, 'paid-disabled', 'Paid Auto-read should stay off before consent.');
    await finishAutoTurn(page, 'paid-disabled');
    await delay(400);
    assert.equal(premiumRequests.length, 0);
    await control(page, 'preview');
    await expectText(page, 'preview', 'Stop preview');
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'premium audio document');
    await until(() => engine.evaluate('silentMedia.tracks.at(-1)?.decoded?.duration > 0'), 'mock premium WAV decode');
    assert.equal(await engine.evaluate('silentMedia.tracks.at(-1).playbackRate'), 2);
    assert.equal(premiumRequests.length, 1);
    assert.equal(premiumRequests[0].voice, 'bryn01');
    assert.equal(premiumRequests[0].model_id, 'eleven_multilingual_v2');
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await control(page, 'autoRead');
    await until(() => worker.evaluate(`chrome.storage.local.get('autoReadByProvider').then(x => x.autoReadByProvider?.elevenlabs === true)`),
      'explicit paid opt-in');
    assert.equal(premiumRequests.length, 1, 'enabling Auto-read does not backfill completed turns');

    await page.evaluate(`document.querySelector('form button').click();
      document.querySelector('form').addEventListener('submit', event => event.preventDefault(), {once:true});
      document.querySelector('form').requestSubmit();
      document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#preview').click();`);
    await addAnswer(page, 'paid-dom-only', 'DOM changes cannot initiate paid synthesis.');
    await finishAutoTurn(page, 'paid-dom-only');
    await delay(425);
    assert.equal(premiumRequests.length, 1, 'untrusted clicks, submit and mutations do not spend credits');
    await click(page, 'form button');
    await addAnswer(page, 'paid-reading', 'Premium <strong>first sentence.</strong> Another premium sentence.');
    await finishAutoTurn(page, 'paid-reading');
    await expectText(page, 'status', /Playing · 2× · Segment 1\/2/);
    await until(async () => await highlighted(page) === 'Premium first sentence.', 'first sentence highlighted across nodes');
    assert.equal(premiumRequests.length, 2, 'paid lookahead is off by default');
    const pointer = await timelinePointer(page, 'ElevenLabs');
    await pointer('mousePressed', .1, true);
    await pointer('mouseMoved', .9, true);
    await expectText(page, 'timeline-preview', /Another premium sentence/);
    assert.equal(premiumRequests.length, 2, 'previewing an uncached paid sentence sends no request');
    await key(page, 'Escape');
    await pointer('mouseReleased', .9);
    assert.match(await read(page, 'status'), /Playing · 2× · Segment 1\/2/);
    await control(page, 'toggle');
    await expectText(page, 'status', /Paused/);
    const pausedPointer = await timelinePointer(page, 'paused ElevenLabs');
    await pausedPointer('mousePressed', .9, true);
    await pausedPointer('mouseReleased', .9);
    await expectText(page, 'status', /Paused · 2× · Segment 2\/2/);
    assert.equal(premiumRequests.length, 2, 'committing a paused paid seek still sends no request');
    await key(page, 'Home');
    await expectText(page, 'status', /Paused · 2× · Segment 1\/2/);
    await control(page, 'toggle');
    await expectText(page, 'status', /Playing · 2× · Segment 1\/2/);
    assert.equal(premiumRequests.length, 2, 'resuming a cached paid sentence sends no request');
    await selectByLetter(page, 'rate', '3');
    await expectText(page, 'status', /Playing · 3×/);
    await control(page, 'replaySentence');
    await expectText(page, 'status', /Playing · 1\.5× · Segment 1\/2/);
    assert.equal(premiumRequests.length, 2);
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(page, 'status', /Playing · 3× · Segment 2\/2/);
    await until(async () => await highlighted(page) === 'Another premium sentence.', 'second sentence synchronized');
    assert.equal(premiumRequests.length, 3);
    await control(page, 'replayParagraph');
    await expectText(page, 'status', /Playing · 1\.5× · Segment 1\/2/);
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(page, 'status', /Playing · 1\.5× · Segment 2\/2/);
    assert.equal(premiumRequests.length, 3);
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(page, 'status', /Complete · 3×/);

    await selectByLetter(page, 'provider', 'm');
    await until(async () => await field(page, 'provider') === 'macos-say-wav-v1' &&
      (await field(page, 'voice')) !== 'bryn01', 'local voice restored');
    assert.equal(premiumRequests.length, 3);
    await control(page, 'close');
  });

  await t.test('a large paid answer needs confirmation and a failed request waits for explicit Retry', async () => {
    const page = await chrome.page('https://chatgpt.com/c/premium-recovery', autoFixture);
    await openAutoPanel(page, false);
    if (await field(page, 'provider') !== 'elevenlabs') await selectByLetter(page, 'provider', 'e');
    await until(async () => await field(page, 'voice') === 'bryn01', 'saved provider-specific voice');
    await configure({ confirmAbove: 1 });
    await click(page, 'form button');
    await addAnswer(page, 'paid-fetch-error', 'Cloud recovery requires an explicit retry.');
    await finishAutoTurn(page, 'paid-fetch-error');
    await expectText(page, 'error', /exceeds your confirmation threshold/);
    assert.equal(premiumRequests.filter(request => request.text.startsWith('Cloud recovery')).length, 0);
    await control(page, 'approve');
    await expectText(page, 'error', /restricted this selection on your plan/);
    await expectText(page, 'diagnostics-output', /ElevenLabs synthesis: HTTP 402 · paid_plan_required/);
    await control(page, 'checkService');
    await expectText(page, 'diagnostics-output', /Service: Local service connected[\s\S]*ElevenLabs synthesis: HTTP 402/);
    await delay(400);
    assert.equal(premiumRequests.filter(request => request.text.startsWith('Cloud recovery')).length, 1);
    await control(page, 'toggle');
    await expectText(page, 'status', /Playing · 3× · Segment 1\/1/);
    assert.equal(premiumRequests.filter(request => request.text.startsWith('Cloud recovery')).length, 2);
    await selectByLetter(page, 'provider', 'm');
    await until(async () => await field(page, 'provider') === 'macos-say-wav-v1', 'manual local fallback');
    await control(page, 'close');
  });

  await t.test('Kokoro voice search, preview, saved favorites and cached 4× Auto-read', { timeout: 35_000 }, async () => {
    const page = await chrome.page('https://chatgpt.com/c/kokoro-voices', autoFixture);
    await openAutoPanel(page);
    const paidBefore = premiumRequests.length;
    await selectByLetter(page, 'provider', 'k');
    await expectText(page, 'status', /Kokoro model ready · offline/);
    await until(async () => await field(page, 'voice') === 'af_heart', 'suggested Kokoro voice');
    await page.evaluate(`(() => {
      const query = document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#voiceSearch');
      query.value = 'emma';
      query.dispatchEvent(new Event('input'));
      query.focus();
    })()`);
    await key(page, 'Enter');
    await until(async () => await field(page, 'voice') === 'bf_emma', 'Kokoro search selection');
    await control(page, 'favorite');
    await until(() => worker.evaluate(`chrome.storage.local.get(['favorites', 'kokoroVoice']).then(prefs =>
      prefs.kokoroVoice === 'bf_emma' && prefs.favorites?.['kokoro-v1.0-fp16']?.includes('bf_emma'))`), 'saved Kokoro preferences');
    await control(page, 'preview');
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'Kokoro preview audio');
    await until(() => engine.evaluate('silentMedia.tracks.at(-1)?.active && silentMedia.tracks.at(-1)?.decoded?.duration > 0'), 'decoded Kokoro preview');
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(page, 'preview', 'Preview voice');
    await control(page, 'brainRot');
    await until(async () => await field(page, 'rate') === '4', '4× Kokoro playback');
    await addAnswer(page, 'kokoro-auto', 'Kokoro reads technical prose. The highlight follows this sentence.');
    await finishAutoTurn(page, 'kokoro-auto');
    await expectText(page, 'status', /Playing · 4× · Segment 1\/2/);
    await until(async () => await highlighted(page) === 'Kokoro reads technical prose.', 'Kokoro highlight');
    await control(page, 'replaySentence');
    await expectText(page, 'status', /Playing · 1\.5× · Segment 1\/2/);
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(page, 'status', /Playing · 4× · Segment 2\/2/);
    assert.equal(kokoroRequests.filter(request => request.text.startsWith('Kokoro reads technical')).length, 1);
    await control(page, 'brainRot');
    await selectByLetter(page, 'provider', 'm');
    await until(async () => (await field(page, 'voice')) !== 'bf_emma', 'return to native voice');
    await control(page, 'close');
    assert.equal(premiumRequests.length, paidBefore);
  });

  await t.test('Kokoro traverses 10,000 words at 4× with adaptive buffering and shared audio', { timeout: 50_000 }, async () => {
    const page = await chrome.page('https://chatgpt.com/c/kokoro-long', autoFixture);
    await openAutoPanel(page);
    await selectByLetter(page, 'provider', 'k');
    await expectText(page, 'status', /Kokoro model ready · offline/);
    await until(async () => await field(page, 'voice') === 'bf_emma', 'preferred Kokoro voice restored');
    await control(page, 'brainRot');
    await until(async () => await field(page, 'rate') === '4', 'saved 4× setting before reading');
    const paragraphs = longText.split('\n\n').map(value => `<p>${value}</p>`).join('');
    await page.evaluate(`document.querySelector('main').insertAdjacentHTML('beforeend', ${JSON.stringify(
      testResponse('kokoro-long', paragraphs, 'data-is-streaming="true"'))})`);
    await until(() => page.evaluate(`!!document.querySelector('#kokoro-long ${speaker}')`), 'streaming long Kokoro answer');
    const initial = kokoroRequests.length;
    await finishAutoTurn(page, 'kokoro-long');
    await expectText(page, 'status', /Playing · 4× · Segment 1\/1000/);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'Kokoro long response');
    await engine.evaluate(`(async () => {
      for (let index = 0; index < 1000; index++) {
        for (let waits = 0; !silentMedia.tracks.at(-1)?.active || !silentMedia.tracks.at(-1)?.decoded; waits++) {
          if (waits > 1500) throw new Error('Kokoro stalled at segment ' + (index + 1));
          await new Promise(resolve => setTimeout(resolve, 2));
        }
        if (silentMedia.tracks.at(-1).playbackRate !== 4) throw new Error('Speed changed unexpectedly');
        silentMedia.tracks.at(-1).end();
        await Promise.resolve();
      }
    })()`);
    await expectText(page, 'status', /Complete · 4× · Segment 1000\/1000/);
    assert.ok(kokoroRequests.length > initial && kokoroRequests.length - initial <= 3);
    await control(page, 'brainRot');
    await selectByLetter(page, 'provider', 'm');
    await control(page, 'close');
  });

  await t.test('the standalone reader can switch between both local providers', async () => {
    const page = await chrome.extensionPage(`http://127.0.0.1:${port}/`);
    await until(() => page.evaluate('document.querySelector("#status")?.textContent === "Ready"'), 'standalone macOS voices');
    await page.evaluate('document.querySelector("#provider").focus()');
    await key(page, 'KeyK', { value: 'k', text: 'k' });
    await until(() => page.evaluate('document.querySelector("#status")?.textContent === "Kokoro model ready · offline"'), 'standalone Kokoro model');
    assert.equal(await page.evaluate('document.querySelector("#voice").value'), 'af_heart');
    assert.equal(await page.evaluate('document.querySelector("#voice-search").hidden'), false);
    await page.evaluate(`(() => {
      const provider = document.querySelector('#provider');
      provider.value = 'macos-say-wav-v1';
      provider.dispatchEvent(new Event('change'));
    })()`);
    await until(() => page.evaluate('document.querySelector("#status")?.textContent === "Ready"'), 'standalone macOS restored');
  });

  await t.test('the standalone timeline seeks and highlights in a long response', async () => {
    const page = await chrome.extensionPage(`http://127.0.0.1:${port}/`);
    await until(() => page.evaluate('document.querySelector("#status")?.textContent === "Ready"'), 'standalone ready');
    const passage = longText;
    const document = segmentText(passage);
    const last = document.segments.length - 1;
    await page.evaluate(`(() => {
      const input = document.querySelector('#source');
      input.value = ${JSON.stringify(passage)};
      input.dispatchEvent(new Event('input'));
    })()`);
    await click(page, '#play');
    await click(page, '#stop');
    const pointer = await timelinePointer(page, 'standalone reader', false);
    await pointer('mouseMoved', .999);
    await until(() => page.evaluate('!document.querySelector("#timeline-preview").hidden'), 'standalone hover preview');
    await pointer('mousePressed', .999, true);
    await pointer('mouseReleased', .999);
    await key(page, 'End');
    await until(() => page.evaluate(`document.querySelector("#reader mark")?.textContent === ${JSON.stringify(segmentSource(document, last))}`),
      'last sentence highlighted after seeking');
    assert.match(await page.evaluate('document.querySelector("#status").textContent'), /Paused/);
    await key(page, 'Home');
    await until(() => page.evaluate(`document.querySelector("#reader mark")?.textContent === ${JSON.stringify(segmentSource(document, 0))}`),
      'first sentence highlighted after seeking backward');
  });

  await t.test('the redesign exposes transport, settings, themes, and responsive keyboard navigation', { timeout: 35000 }, async t => {
    await worker.evaluate('chrome.storage.local.set({minimized:false,corner:"bottom-right",theme:"dark",provider:"macos-say-wav-v1",voice:"Samantha (English (US))"})');
    const url = 'https://chatgpt.com/c/ui-preview';
    const page = await chrome.page(url, uiFixture);
    await page.command('Page.bringToFront');
    const tabId = await worker.evaluate('chrome.tabs.query({active:true,currentWindow:true}).then(tabs => tabs[0].id)');
    const root = 'document.querySelector(\'[data-promptreader="player"]\')';
    const element = selector => `${root}.shadowRoot.querySelector(${JSON.stringify(selector)})`;
    const inspect = selector => page.evaluate(`${element(selector)}.getBoundingClientRect().toJSON()`);
    const resized = (width, height, deviceScaleFactor = 1) => page.command('Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor, mobile: false });
    const zoom = factor => worker.evaluate(`chrome.tabs.setZoom(${tabId}, ${factor})`);
    const rates = speed => click(page, `[data-speed="${speed}"]`, { shadow: true });
    const title = selector => page.evaluate(`${element(selector)}.getAttribute('aria-label')`);
    const details = id => click(page, `#${id} summary`, { shadow: true });
    t.after(async () => {
      await zoom(1);
      await worker.evaluate('chrome.storage.local.set({theme:"dark",rate:3,brainRotPreviousRate:null,provider:"macos-say-wav-v1",minimized:false})');
    });
    await resized(1180, 820);
    await until(() => countButtons(page).then(count => count === 1), 'single speaker in visual fixture');
    assert.equal(await page.evaluate(`document.querySelector('[aria-label="Response actions"]').querySelector('${speaker}') !== null`), true);
    await click(page, `#design-turn ${speaker}`);
    await expectText(page, 'status', /Playing/);
    assert.equal(await page.evaluate(`document.querySelector('${speaker}').getAttribute('aria-current')`), 'true');
    await rates(2);
    await expectText(page, 'status', /Playing · 2×/);
    await control(page, 'toggle');
    await expectText(page, 'status', /Paused · 2×/);
    await control(page, 'nextSentence');
    await expectText(page, 'time', /^Est\. \d+:\d\d \/ \d+:\d\d$/);
    assert.equal(await page.evaluate(`getComputedStyle(${root}).colorScheme`), 'dark');
    assert.equal(await page.evaluate(`${element('[data-speed="2"]')}.getAttribute('aria-pressed')`), 'true');
    await capture(page, '01-expanded-dark');

    await control(page, 'minimize');
    await until(() => page.evaluate(`${element('main')}.hidden`), 'compact player after minimizing');
    assert.equal(await title('#minimize'), 'Expand player');
    assert.equal(await read(page, 'compact-speed'), '2×');
    await control(page, 'nextSentence');
    await expectText(page, 'segment', 'The playback speed can change independently of the voice that produced it.');
    assert.ok((await inspect('.player')).height < 70);
    await capture(page, '02-minimized');
    await control(page, 'minimize');
    await selectByLetter(page, 'provider', 'k');
    await expectText(page, 'status', /Kokoro model ready/);
    await page.evaluate(`(() => { const field = ${element('#voiceSearch')}; field.value = 'en-GB'; field.dispatchEvent(new Event('input')); field.focus(); })()`);
    const matches = '[aria-label="Matching voices"] button';
    assert.ok(await page.evaluate(`!!${element(matches)}`));
    await capture(page, '03-voice-selection');
    await click(page, matches, { shadow: true });
    await until(async () => await field(page, 'voice') !== 'af_heart', 'voice chosen from the search results');

    await control(page, 'settings');
    assert.equal(await page.evaluate(`${root}.shadowRoot.activeElement?.textContent`), 'Reader settings');
    await key(page, 'Tab', { value: 'Tab' });
    assert.equal(await page.evaluate(`${root}.shadowRoot.activeElement?.matches(':focus-visible')`), true);
    await details('playback-settings');
    await details('highlight-settings');
    await details('cache-settings');
    assert.equal(await page.evaluate(`${element('#paid-settings')}.hidden`), true);
    await page.evaluate(`${element('main')}.scrollTop = ${element('main')}.scrollHeight`);
    await capture(page, '04-settings');
    await key(page, 'Escape', { value: 'Escape' });
    assert.equal(await page.evaluate(`${element('#reader-settings')}.hidden`), true);
    assert.equal(await page.evaluate(`${root}.shadowRoot.activeElement?.id`), 'settings');

    const paidBefore = premiumRequests.length;
    await selectByLetter(page, 'provider', 'e');
    await until(() => page.evaluate(`!${element('#paid-settings')}.hidden`), 'ElevenLabs selected for settings visibility');
    assert.equal(await page.evaluate(`${element('#model')}.closest('label').hidden`), false);
    assert.equal(premiumRequests.length, paidBefore);
    // Clear Chromium's native select type-ahead buffer before typing a different option.
    await delay(1100);
    await selectByLetter(page, 'provider', 'm');
    await until(() => page.evaluate(`${element('#paid-settings')}.hidden`), 'macOS restored');
    await expectText(page, 'status', /Local service connected/);
    await control(page, 'brainRot');
    await control(page, 'toggle');
    await expectText(page, 'status', /Playing · 4×/);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, '4× visual fixture track');
    await engine.evaluate("const visualTrack = silentMedia.tracks.at(-1); visualTrack.duration = 3; visualTrack.currentTime = 1.4; visualTrack.dispatchEvent(new Event('timeupdate'))");
    await until(() => page.evaluate(`${element('#progress')}.value > 0.15`), 'visible progress');
    await capture(page, '05-playing-4x');
    await storeCapture(page, '02-brain-rot');
    await control(page, 'replaySentence');
    await expectText(page, 'status', /Playing · 1\.5×/);
    await capture(page, 'demo-slow-replay');
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(page, 'status', /Playing · 4×/);
    await capture(page, 'demo-speed-restored');
    await control(page, 'toggle');
    await expectText(page, 'status', /Paused/);
    if (screenshots) {
      const seek = await timelinePointer(page, 'visual fixture');
      await seek('mouseMoved', .6);
      await expectText(page, 'timeline-preview', /Sentence/);
      await capture(page, 'demo-chat-seek');
    }

    await control(page, 'settings');
    if (!await page.evaluate(`${element('#playback-settings')}.open`)) await details('playback-settings');
    await selectByLetter(page, 'theme', 'l');
    await until(() => page.evaluate(`getComputedStyle(${root}).colorScheme === 'light'`), 'manual light theme');
    assert.equal(await worker.evaluate('chrome.storage.local.get("theme").then(x => x.theme)'), 'light');
    await page.evaluate('document.documentElement.className = "light"');
    await control(page, 'settings');
    await page.evaluate(`${element('main')}.scrollTop = 0`);
    await capture(page, '08-light');
    await worker.evaluate('chrome.storage.local.set({theme:"auto"})');
    await page.evaluate('document.documentElement.className = "dark"');
    await until(() => page.evaluate(`getComputedStyle(${root}).colorScheme === 'dark'`), 'follow ChatGPT dark');
    await page.evaluate('document.documentElement.className = "light"');
    await until(() => page.evaluate(`getComputedStyle(${root}).colorScheme === 'light'`), 'follow ChatGPT light');

    for (const [width, height, dpr] of [[300, 560, 1], [800, 1150, 1], [1440, 900, 2]]) {
      await resized(width, height, dpr);
      await until(() => page.evaluate(`innerWidth === ${width} && innerHeight === ${height}`), `${width}×${height} viewport`);
      const { x, y, right, bottom } = await inspect('.player');
      assert.ok(x >= 0 && y >= 0 && right <= width + 1 && bottom <= height + 1,
        `Player bounds in ${width}×${height}: ${JSON.stringify({ x, y, right, bottom })}`);
      assert.equal(await page.evaluate(`${element('main')}.scrollWidth <= ${element('main')}.clientWidth + 1`), true);
      if (width === 300) await capture(page, '10-narrow');
      if (height === 1150) await capture(page, '11-portrait');
      if (dpr === 2) await capture(page, '12-high-dpi');
    }
    await resized(580, 700, 2);
    await zoom(1.5);
    await until(() => page.evaluate('window.innerWidth < 500'), '150 percent Chrome zoom');
    const zoomed = await inspect('.player');
    const viewport = await page.evaluate('({width:innerWidth,height:innerHeight})');
    assert.ok(zoomed.x >= 0 && zoomed.y >= 0 && zoomed.right <= viewport.width + 1 && zoomed.bottom <= viewport.height + 1);
    await capture(page, '13-zoom-150');
    await control(page, 'minimize');
    assert.equal(await page.evaluate(`${element('main')}.hidden`), true);
    assert.ok((await inspect('.player')).width <= await page.evaluate('innerWidth'));
    await control(page, 'close');
  });

  await t.test('buffering and actionable errors remain visible in the redesigned player', async () => {
    await worker.evaluate('chrome.storage.local.set({provider:"macos-say-wav-v1",minimized:false,theme:"dark"})');
    const page = await chrome.page('https://chatgpt.com/c/ui-error', uiFixture);
    await page.evaluate(`document.querySelector('#design-turn [data-message-author-role]').textContent =
      'This sentence is waiting for the voice service. Playback must remain here.'`);
    let release;
    visualFailure = new Promise(resolve => { release = resolve; });
    try {
      await click(page, `#design-turn ${speaker}`);
      if (await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('main').hidden`)) {
        await control(page, 'minimize');
      }
      await expectText(page, 'status', /Buffering.*Segment 1\//);
      await capture(page, '06-buffering');
      release();
      await expectText(page, 'error', /Synthesis failed at segment 1.*Select Retry/);
      await expectText(page, 'segment', 'This sentence is waiting for the voice service.');
      await capture(page, '07-error');
    } finally {
      release();
      visualFailure = undefined;
    }
    await control(page, 'close');
  });

  await t.test('capture the standalone dark workspace', async () => {
    const page = await chrome.extensionPage(`http://127.0.0.1:${port}/`);
    await page.command('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
    await until(() => page.evaluate('!!document.querySelector("#source")'), 'standalone source field');
    const sampleText = 'A cached sentence can play immediately. The playback speed can change independently of the voice.\n\nLookahead prepares the next clip while the current one plays.';
    await page.evaluate(`(() => {
      Audio.prototype.play = () => Promise.resolve();
      const source = document.querySelector('#source');
      source.value = ${JSON.stringify(sampleText)};
      source.dispatchEvent(new Event('input'));
    })()`);
    await click(page, '#play');
    await until(() => page.evaluate('!!document.querySelector("#reader mark")'), 'standalone sentence highlight');
    assert.equal(await page.evaluate('getComputedStyle(document.documentElement).colorScheme'), 'dark');
    await capture(page, '09-standalone');
  });

  await t.test('native Chrome timing and pitch are within tolerance at each extreme rate', { timeout: 40_000 }, async t => {
    const page = await chrome.extensionPage(`${extensionOrigin}/extension/options.html`);
    await page.command('Page.bringToFront');
    await until(() => page.evaluate('location.protocol === "chrome-extension:"'), 'timing page');
    const results = await page.evaluate(`(async () => {
      const { browserAudio } = await import(chrome.runtime.getURL('public/core/browser-audio.js'));
      const sampleRate = 22050;
      const seconds = 8;
      const bytes = new ArrayBuffer(44 + seconds * sampleRate * 2);
      const header = Uint8Array.from(atob(${JSON.stringify(wav.subarray(0, 44).toString('base64'))}), ch => ch.charCodeAt(0));
      new Uint8Array(bytes).set(header);
      const view = new DataView(bytes);
      view.setUint32(4, bytes.byteLength - 8, true);
      view.setUint32(40, bytes.byteLength - 44, true);
      for (let i = 0; i < seconds * sampleRate; i++) {
        view.setInt16(44 + i * 2, 8192 * Math.sin(2 * Math.PI * i * 440 / sampleRate), true);
      }
      const blob = new Blob([bytes], { type: 'audio/wav' });
      const context = new AudioContext();
      const silent = context.createGain();
      silent.gain.value = 0;
      silent.connect(context.destination);
      const RealAudio = window.Audio;
      let element;
      window.Audio = class extends RealAudio {
        constructor() { super(); element = this; }
      };
      const results = [];
      try {
        await context.resume();
        // Start the browser's audio graph before measuring steady-state speed.
        for (const [run, rate] of [4, 2, 3.25, 3.5, 3.75, 4].entries()) {
          let ended, failed;
          const finished = new Promise((resolve, reject) => { ended = resolve; failed = reject; });
          const track = browserAudio.load(blob, { ended: () => ended(performance.now()), progress() {}, error: failed });
          const source = context.createMediaElementSource(element);
          const signal = context.createAnalyser();
          signal.fftSize = 8192;
          signal.smoothingTimeConstant = 0;
          source.connect(signal).connect(silent);
          track.setRate(rate);
          await track.play();
          const start = performance.now();
          await new Promise(resolve => setTimeout(resolve, 400));
          const bins = new Float32Array(signal.frequencyBinCount);
          signal.getFloatFrequencyData(bins);
          const peak = bins.indexOf(bins.reduce((max, value) => Math.max(max, value), -Infinity));
          const wallSeconds = ((await finished) - start) / 1000;
          if (run) results.push({ rate, sourceSeconds: element.duration, wallSeconds,
            peakHz: peak * context.sampleRate / signal.fftSize, peakDb: bins[peak], preservesPitch: element.preservesPitch });
          source.disconnect();
          signal.disconnect();
          track.dispose();
        }
        return results;
      } finally {
        window.Audio = RealAudio;
        await context.close();
      }
    })()`);
    t.diagnostic(JSON.stringify(results));
    for (const { rate, sourceSeconds, wallSeconds, peakHz, peakDb, preservesPitch } of results) {
      assert.equal(sourceSeconds, 8);
      assert.ok(Math.abs(wallSeconds - sourceSeconds / rate) < 0.20, `Unexpected time at ${rate}×: ${wallSeconds}s`);
      assert.ok(peakDb > -60, `Missing decoded signal at ${rate}×: ${peakDb} dB`);
      assert.ok(Math.abs(peakHz - 440) < 20, `Unexpected pitch at ${rate}×: ${peakHz} Hz`);
      assert.equal(preservesPitch, true);
    }
  });

  const youtubeFixture = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Speech Lab · video fixture</title><style>
    :root { color-scheme: dark; font: 16px system-ui; background: #161819; color: #e9eae8; }
    body { margin: 0; }
    header { padding: 19px 32px; border-bottom: 1px solid #313634; font-weight: 650; }
    ytd-watch-flexy { display: block; margin: 42px 32px; width: min(690px, 65vw); }
    #movie_player { position: relative; display: grid; align-items: center; aspect-ratio: 16/9; border-radius: 18px;
      background: radial-gradient(ellipse at 78% 14%, #2c5d4d, #172924 52%, #111716); border: 1px solid #345047; }
    video { position: absolute; width: 100%; height: 100%; opacity: 0; }
    .lesson { padding: 38px; max-width: 520px; }
    .lesson p { color: #b7f4d9; font-size: .82rem; letter-spacing: .12em; text-transform: uppercase; }
    .lesson strong { display: block; font-size: clamp(16px, 4vw, 50px); letter-spacing: -.04em; line-height: 1.08; }
    #captions { margin-top: 1rem; padding: .7rem; border-top: 1px solid #384741; color: #cbd6ce; }
    #captions :is(transcript-segment-view-model,ytd-transcript-segment-renderer) { padding: .3rem; }
    #captions :is(.segment-timestamp,.ytwTranscriptSegmentViewModelTimestamp) { color: #b7f4d9; margin-right: .65rem; }
    </style></head><body><header>Speech Lab · Synthetic video</header><ytd-watch-flexy video-id="Fixture0001">
    <div id="movie_player"><video class="html5-main-video" muted preload="auto"></video>
      <div class="lesson"><p>Audio engineering / 01</p><strong>From sentence to sound</strong></div></div>
    <div id="description"><button aria-label="Show transcript" onclick="document.querySelector('#captions').hidden = false">Show transcript</button></div>
    <aside id="captions" hidden>
      <transcript-segment-view-model style="display:block"><span class="ytwTranscriptSegmentViewModelTimestamp">0:03</span>
        <span role="text">YouTube alpha begins.</span></transcript-segment-view-model>
      <ytd-transcript-segment-renderer style="display:block"><span class="segment-timestamp">0:10</span>
        <span class="segment-text">The transcript stays synchronized with the video.</span></ytd-transcript-segment-renderer>
      <transcript-segment-view-model style="display:block"><span class="ytwTranscriptSegmentViewModelTimestamp">0:24</span>
        <span role="text">YouTube charlie ends.</span></transcript-segment-view-model>
    </aside>
  </ytd-watch-flexy></body></html>`;
  const youtubeURL = 'https://www.youtube.com/watch?v=Fixture0001';
  const youtubeHost = '[data-promptreader="player"]';
  const isYouTubeOpen = page => page.evaluate(`Boolean(document.querySelector('${youtubeHost}:not([hidden])'))`);
  async function attachYouTubeMedia(page) {
    await page.evaluate(`(() => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(wav.subarray(0, 44).toString('base64'))}), ch => ch.charCodeAt(0));
      const samples = new Uint8Array(32 * 44100);
      const header = new DataView(bytes.buffer);
      header.setUint32(4, samples.length + 36, true);
      header.setUint32(40, samples.length, true);
      document.querySelector('video').src = URL.createObjectURL(new Blob([bytes, samples], { type: 'audio/wav' }));
    })()`);
    await until(() => page.evaluate('document.querySelector("video").duration === 32'), '32-second native media fixture');
  }

  async function openYouTube() {
    await worker.evaluate('chrome.storage.local.set({provider:"macos-say-wav-v1",rate:2,brainRotPreviousRate:null,minimized:false,shortcuts:{latest:"KeyL"},youtube:{}})');
    const page = await chrome.page(youtubeURL, youtubeFixture);
    await attachYouTubeMedia(page);
    await expectText(page, 'status', /Paused · 2×/);
    assert.equal(await isYouTubeOpen(page), true, 'direct navigation opens the player without a gesture');
    return page;
  }

  async function navigateYouTube(page, path) {
    await page.evaluate(`(() => {
      const next = new URL(${JSON.stringify(path)}, location.href);
      history.pushState({}, '', next);
      document.querySelector('ytd-watch-flexy').setAttribute('video-id', next.searchParams.get('v') || '');
      document.dispatchEvent(new Event('yt-navigate-finish'));
    })()`);
  }

  await t.test('YouTube Original Video seeks the native player on release and supports 4× playback', async () => {
    const page = await openYouTube();
    const before = requested.length;
    const paidBefore = premiumRequests.length;
    await control(page, 'brainRot');
    await expectText(page, 'status', /Paused · 4×/);
    await capture(page, 'demo-youtube-original');
    assert.equal(await page.evaluate('document.querySelector("video").playbackRate'), 4);
    assert.equal(await page.evaluate('document.querySelector("video").preservesPitch'), true);
    const pointer = await timelinePointer(page, 'YouTube Original Video');
    await pointer('mousePressed', .12, true);
    await pointer('mouseMoved', .75, true);
    await expectText(page, 'timeline-preview', /Video 0:2[34]/);
    await capture(page, 'demo-youtube-seek');
    assert.equal(await page.evaluate('document.querySelector("video").currentTime'), 0);
    await pointer('mouseReleased', .75);
    await until(() => page.evaluate('Math.abs(document.querySelector("video").currentTime - 24) < .15'), 'video seek to 24 seconds');
    assert.equal(await page.evaluate('document.querySelector("video").paused'), true);
    await key(page, 'ArrowLeft');
    await until(() => page.evaluate('Math.abs(document.querySelector("video").currentTime - 19) < .15'), 'five-second keyboard seek');
    await control(page, 'toggle');
    await expectText(page, 'status', /Playing · 4×/);
    const active = await timelinePointer(page, 'playing original video');
    await active('mousePressed', .25, true);
    await active('mouseReleased', .25);
    await until(() => page.evaluate('document.querySelector("video").currentTime < 12 && !document.querySelector("video").paused'),
      'backward seek continues native playback');
    await control(page, 'toggle');
    await page.evaluate('document.querySelector("#movie_player").classList.add("ad-showing")');
    await expectText(page, 'status', /available after the ad/);
    assert.equal(await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#progress').disabled`), true);
    assert.equal(requested.length, before);
    assert.equal(premiumRequests.length, paidBefore);
    await control(page, 'close');
  });

  await t.test('YouTube Transcript Reader syncs both directions, reuses speech cache, and stops on mode change', async () => {
    const page = await openYouTube();
    const paidBefore = premiumRequests.length;
    await control(page, 'brainRot');
    await page.evaluate('document.querySelector("video").currentTime = 12');
    await control(page, 'transcriptReader');
    await expectText(page, 'segment', 'The transcript stays synchronized with the video.');
    await expectText(page, 'status', /Paused · 4× · Segment 2\/3/);
    await capture(page, 'demo-youtube-transcript');
    await storeCapture(page, '03-youtube');
    assert.equal(await page.evaluate('document.querySelector("video").currentTime'), 10);
    assert.equal(requestedText('The transcript stays synchronized with the video').length, 0);
    await control(page, 'toggle');
    await expectText(page, 'status', /Playing · 4× · Segment 2\/3/);
    const engine = await chrome.find(`${extensionOrigin}/extension/offscreen.html`, 'YouTube narration audio');
    await engine.evaluate('silentMedia.tracks.at(-1).end()');
    await expectText(page, 'segment', 'YouTube charlie ends.');
    await until(() => page.evaluate('document.querySelector("video").currentTime === 24'), 'video follows narration to cue');
    assert.equal(await page.evaluate('document.querySelector("video").paused'), true);
    await expectText(page, 'status', /Playing · 4× · Segment 3\/3/);
    await control(page, 'toggle');
    await expectText(page, 'status', /Paused · 4×/);
    const pointer = await timelinePointer(page, 'YouTube Transcript Reader');
    await pointer('mousePressed', .9, true);
    await pointer('mouseMoved', .12, true);
    await expectText(page, 'timeline-preview', /Video cue 0:03.*YouTube alpha begins/);
    await capture(page, 'demo-transcript-seek');
    assert.ok(Number(await field(page, 'progress')) < .2, 'the held pointer moves the timeline thumb');
    assert.equal(await page.evaluate('document.querySelector("video").currentTime'), 24);
    assert.equal(requestedText('YouTube alpha').length, 0);
    await pointer('mouseReleased', .12);
    await expectText(page, 'status', /Paused · 4× · Segment 1\/3/);
    await until(() => page.evaluate('document.querySelector("video").currentTime === 3'), 'video follows committed transcript seek');
    assert.equal(requestedText('YouTube alpha').length, 0);
    await page.evaluate('document.querySelector("video").currentTime = 13');
    await expectText(page, 'status', /Paused · 4× · Segment 2\/3/);
    assert.equal(await page.evaluate('document.querySelector("video").currentTime'), 13);
    await control(page, 'toggle');
    await expectText(page, 'status', /Playing · 4× · Segment 2\/3/);
    assert.equal(requestedText('The transcript stays synchronized with the video').length, 1);
    await control(page, 'originalVideo');
    await expectText(page, 'status', /Paused · 4×/);
    await until(() => engine.evaluate('silentMedia.tracks.every(track => !track.active)'), 'narration stops when switching modes');
    assert.equal(premiumRequests.length, paidBefore);
    await control(page, 'close');
  });

  await t.test('YouTube watch navigation retires stale captions and gives manual recovery instructions', async () => {
    const page = await openYouTube();
    await control(page, 'transcriptReader');
    await expectText(page, 'segment', 'YouTube alpha begins.');
    await page.evaluate(`history.pushState({}, '', '/watch?v=Fixture0002');
      document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'Fixture0002');
      document.dispatchEvent(new Event('yt-navigate-finish'));`);
    await until(() => page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot
      .querySelector('#originalVideo').getAttribute('aria-pressed') === 'true'`), 'original mode restored on watch navigation');
    await control(page, 'transcriptReader');
    await expectText(page, 'error', /No timed captions found.*Show transcript/);
    await page.evaluate(`(() => {
      const row = document.querySelector('transcript-segment-view-model');
      row.querySelector('[role="text"]').textContent = 'New video caption.';
    })()`);
    await control(page, 'loadTranscript');
    await expectText(page, 'segment', 'New video caption.');
    await expectText(page, 'status', /Paused · 2× · Segment 1\/1/);
    await page.evaluate(`history.pushState({}, '', '/'); document.dispatchEvent(new Event('yt-navigate-finish'))`);
    await until(() => page.evaluate(`document.querySelector('[data-promptreader="player"]').hidden`), 'hidden off watch route');
  });

  await t.test('YouTube transcript discovery waits for a late-mounting description expander', async () => {
    const page = await openYouTube();
    await page.evaluate('document.querySelector("#description").replaceChildren()');
    await control(page, 'transcriptReader');
    await expectText(page, 'status', /Opening the YouTube transcript/);
    await page.evaluate(`document.querySelector('#description').innerHTML = \`
      <button id="expand" onclick="document.querySelector('#show-captions').hidden = false">More</button>
      <button id="show-captions" hidden aria-label="Show transcript"
        onclick="document.querySelector('#captions').hidden = false">Show transcript</button>\``);
    await expectText(page, 'segment', 'YouTube alpha begins.');
    await expectText(page, 'status', /Paused · 2× · Segment 1\/3/);
    await control(page, 'close');
  });

  await t.test('YouTube opens on SPA watch navigation and playlist advances without duplicates', async () => {
    await worker.evaluate('chrome.storage.local.set({youtube:{},rate:3.25,minimized:true,corner:"top-left",theme:"light"})');
    const page = await chrome.page('https://www.youtube.com/feed/subscriptions', youtubeFixture);
    await attachYouTubeMedia(page);
    assert.equal(await isYouTubeOpen(page), false);
    await navigateYouTube(page, '/watch?v=Fixture0001&list=FixturePlaylist&index=1');
    await expectText(page, 'status', /Paused · 3.25×/);
    const playerTraits = () => page.evaluate(`(() => {
      const hosts = document.querySelectorAll('${youtubeHost}');
      return [hosts.length, hosts[0].dataset.corner, hosts[0].dataset.theme, hosts[0].hasAttribute('data-compact'),
        document.querySelector('video').paused];
    })()`);
    assert.deepEqual(await playerTraits(), [1, 'top-left', 'light', true, true]);
    await control(page, 'close');
    await navigateYouTube(page, '/watch?v=Fixture0001&list=FixturePlaylist&index=2');
    await delay(200);
    assert.equal(await isYouTubeOpen(page), false);
    await navigateYouTube(page, '/watch?v=Fixture0002&list=FixturePlaylist&index=3');
    await expectText(page, 'status', /Paused · 3.25×/);
    assert.deepEqual(await playerTraits(), [1, 'top-left', 'light', true, true]);
    await navigateYouTube(page, '/feed/subscriptions');
    await until(async () => !await isYouTubeOpen(page), 'reader hidden on an unrelated YouTube route');
  });

  await t.test('YouTube dismissal survives refresh and the toolbar can reopen with auto-open disabled', async () => {
    await worker.evaluate('chrome.storage.local.set({youtube:{},minimized:false,rate:2,corner:"bottom-right",theme:"dark"})');
    const page = await chrome.page(youtubeURL, youtubeFixture, { toolbar: true });
    await until(() => isYouTubeOpen(page), 'automatically open before refresh');
    await page.evaluate('window.beforeReload = true');
    await page.command('Page.reload');
    await until(() => page.evaluate('!window.beforeReload && document.readyState === "complete"'), 'new document after refresh');
    await until(() => isYouTubeOpen(page), 'automatically open after refresh');
    await control(page, 'close');
    await until(async () => !await isYouTubeOpen(page), 'closed reader');
    const options = await chrome.extensionPage(`${extensionOrigin}/extension/options.html`);
    await until(() => options.evaluate("document.querySelector('[name=autoOpen]')?.checked"), 'default YouTube preference rendered');
    await page.evaluate('window.beforeReload = true');
    await page.command('Page.reload');
    await until(() => page.evaluate('!window.beforeReload && document.readyState === "complete"'), 'refreshed document');
    await delay(250);
    assert.equal(await isYouTubeOpen(page), false);
    await click(options, '[name=autoOpen]');
    await until(() => options.evaluate("document.querySelector('#youtube-status').textContent === 'YouTube preferences saved.'"), 'stored YouTube preference');
    const disabled = await chrome.page(youtubeURL, youtubeFixture, { toolbar: true });
    await attachYouTubeMedia(disabled);
    await delay(250);
    assert.equal(await isYouTubeOpen(disabled), false);
    await toolbar(disabled);
    await expectText(disabled, 'status', /Paused · 2×/);
    await control(disabled, 'close');
  });

  await t.test('YouTube can keep speed and position changes local to one video', async () => {
    await worker.evaluate('chrome.storage.local.set({youtube:{rememberRate:false,rememberCorner:false},rate:3,corner:"top-left",minimized:false})');
    const page = await chrome.page(youtubeURL, youtubeFixture);
    await attachYouTubeMedia(page);
    await expectText(page, 'status', /Paused · 1×/);
    await control(page, 'position');
    assert.equal(await page.evaluate(`document.querySelector('${youtubeHost}').dataset.corner`), 'bottom-left');
    await control(page, 'brainRot');
    await expectText(page, 'status', /Paused · 4×/);
    await control(page, 'transcriptReader');
    await expectText(page, 'status', /Paused · 4× · Segment/);
    await control(page, 'originalVideo');
    await navigateYouTube(page, '/watch?v=Fixture0002');
    await expectText(page, 'status', /Paused · 1×/);
    assert.equal(await page.evaluate(`document.querySelector('${youtubeHost}').dataset.corner`), 'bottom-right');
    const stored = await worker.evaluate("chrome.storage.local.get(['rate','corner'])");
    assert.deepEqual(stored, { rate: 3, corner: 'top-left' });
    await control(page, 'close');
  });

  await t.test('YouTube native controls work offline and the default Transcript Reader only connects on request', async () => {
    const paid = premiumRequests.length;
    const synthesis = requested.length;
    await worker.evaluate('chrome.storage.local.set({youtube:{},rate:2,minimized:false,provider:"macos-say-wav-v1"})');
    await stopService();
    try {
      const original = await chrome.page(youtubeURL, youtubeFixture);
      await attachYouTubeMedia(original);
      await expectText(original, 'status', /Paused · 2×/);
      await control(original, 'settings');
      await control(original, 'settings');
      assert.equal(await read(original, 'error'), '');
      await control(original, 'brainRot');
      await expectText(original, 'status', /Paused · 4×/);
      const pointer = await timelinePointer(original, 'native YouTube without the voice service');
      await pointer('mousePressed', .5, true);
      await pointer('mouseReleased', .5);
      await until(() => original.evaluate('Math.abs(document.querySelector("video").currentTime - 16) < .15'), 'native seek offline');
      await control(original, 'close');
      await worker.evaluate('chrome.storage.local.set({youtube:{defaultMode:"transcriptReader"},rate:2,brainRotPreviousRate:null})');
      const transcript = await chrome.page(youtubeURL, youtubeFixture);
      await attachYouTubeMedia(transcript);
      await expectText(transcript, 'status', /Load captions/);
      assert.equal(await transcript.evaluate('document.querySelector("#captions").hidden'), true);
      assert.equal(await transcript.evaluate('document.querySelector("video").paused'), true);
      assert.equal(await read(transcript, 'error'), '');
      await control(transcript, 'loadTranscript');
      await expectText(transcript, 'error', /Cannot reach the local voice service.*npm run service -- start/);
      await startService(port);
      await control(transcript, 'retry');
      await expectText(transcript, 'status', /Playing · 2× · Segment 1\/3/);
      await control(transcript, 'close');
      assert.ok(requested.length > synthesis, 'explicit retry recovered narration');
      assert.equal(premiumRequests.length, paid);
    } finally {
      if (!service?.listening) await startService(port);
      await worker.evaluate('chrome.storage.local.set({youtube:{},rate:2,brainRotPreviousRate:null,corner:"bottom-right"})');
    }
  });

  const ordinary = `<!doctype html><title>Field notes</title>
    <header>Repeated masthead</header><nav>Site navigation</nav>
    <main><article><h1>Field notes</h1><p id="selection">Outside words. A <em>selected</em> sentence. More words.</p>
    <p>The <em>second</em> sentence crosses formatting. The final sentence follows.</p>
    <ol start="3"><li>Check the map.</li><li><p>Pack water.</p></li></ol>
    <table><caption>Inventory</caption><tr><th>Item</th><th>Count</th></tr><tr><td>Notebook</td><td>2</td></tr></table>
    <pre><code>let tide = 2;
  tide += 1;</code></pre>
    <p hidden>Hidden article text</p><p style="display:none">CSS hidden</p><p style="filter:blur(5px)">Blurred paywall text</p>
    <details><summary>Expandable details</summary><p>Closed detail text</p></details>
    <div style="height:20px;overflow:hidden;line-height:20px">Visible preview.<br>Clipped hidden text.</div>
    <button type="button">Share this article</button></article><aside>Only in visible page mode.</aside>
    <table><tr><td><table><tr><td></td><td></td></tr><tr><td></td><td>First layout row.</td></tr><tr><td><div>Second layout row.</div>
    <div>Second row detail.</div></td></tr></table></td></tr></table></main>
    <div class="advertisement">Ad placeholder</div><footer>Repeated footer</footer>`;
  const webOrigin = 'https://notes.example';
  const webHost = '[data-promptreader="web-player"]';
  const webControl = (target, id) => click(target, `#${id}`, { shadow: 'web' });
  const webState = (target, id) => read(target, id, 'web');
  const webText = (target, id, expected) => until(async () => {
    const text = await webState(target, id);
    return expected instanceof RegExp ? expected.test(text) : text === expected;
  }, `web player ${id}: ${expected}`);
  const webProperty = (target, expression) => target.evaluate(
    `(() => { const root = document.querySelector('${webHost}')?.shadowRoot; return root && (${expression}); })()`);
  const activeId = () => worker.evaluate('chrome.tabs.query({active:true,currentWindow:true}).then(tabs => tabs[0]?.id)');
  let web;

  await t.test('ordinary pages require a real toolbar gesture before gaining access', async () => {
    await worker.evaluate(`chrome.storage.local.set({provider:'macos-say-wav-v1', minimized: false, rate: 2,
      brainRotPreviousRate: null})`);
    web = await chrome.page(`${webOrigin}/article`, ordinary, { toolbar: true });
    await web.command('Page.bringToFront');
    const id = await activeId();
    assert.equal(await web.evaluate(`document.querySelector('${webHost}') === null`), true);
    await assert.rejects(worker.evaluate(`chrome.scripting.executeScript({
      target: {tabId: ${id}}, func: () => document.title })`), /Cannot access|permission/i);
    let before = requested.length;
    await toolbar(web, 'open', { screenshot: 'm42-toolbar' });
    await until(() => webProperty(web, `root.querySelector('.webpage-title').textContent === 'Field notes' &&
      !root.querySelector('#selection').disabled`), 'webpage chooser');
    assert.equal(await web.evaluate(`document.querySelectorAll('${webHost}').length`), 1);
    if (storeScreenshots) {
      const article = await chrome.page(`${webOrigin}/coastal-field-guide`, `<!doctype html>
        <title>A field guide to coastal trails</title><style>
        body{margin:0;background:#171719;color:#eee;font:19px/1.65 system-ui}
        header{padding:28px 65px;border-bottom:1px solid #393c3f;color:#9de0c4;font-weight:650}
        main{max-width:640px;margin:55px 65px}h1{font-size:56px;line-height:1.05;letter-spacing:-.045em}
        p{color:#ccc}h2{margin-top:2rem}::highlight(promptreader-current-sentence){background:#417463;color:#fff}
        </style><header>FIELD NOTES &nbsp; / &nbsp; OUTDOORS</header>
        <main><article><h1>A field guide to coastal trails</h1>
        <p>Start at low tide to see the pools before the shoreline fills again. The ridge path offers a wider view in the afternoon.</p>
        <h2>Before you leave</h2><p>Bring a tide chart and a warm layer. Follow marked paths and give nesting birds room.</p>
        <h2>Along the shore</h2><p>Look for rockweed and small anemones near the waterline. Leave shells where you find them.</p></article></main>`, { toolbar: true });
      await toolbar(article, 'article');
      await webText(article, 'status', /Playing/);
      await storeCapture(article, '04-universal-web');
      await webControl(article, 'close');
      before = requested.length;
    }
    await toolbar(web);
    assert.equal(requested.length, before);
    assert.equal(await web.evaluate(`document.querySelectorAll('${webHost}').length`), 1);
    const access = await worker.evaluate('chrome.runtime.getManifest()');
    assert.deepEqual(access.host_permissions, ['http://127.0.0.1/*']);
    assert.ok(!access.permissions.includes('tabs') && !access.permissions.includes('history'));
    const commands = await worker.evaluate('chrome.commands.getAll()');
    assert.ok(commands.find(item => item.name === 'open-reader')?.shortcut);
    for (const mode of ['selection', 'article', 'page']) assert.ok(commands.some(item => item.name === `read-${mode}`));
  });

  await t.test('web extraction preserves ordered structures and excludes hidden or unrelated content', async () => {
    const data = await worker.evaluate(`chrome.scripting.executeScript({ target:{tabId:${await activeId()}}, func: () => {
      const extract = globalThis.promptReaderWebExtraction;
      const article = extract.read(document, 'article');
      return [article.text, extract.read(document, 'page').text];
    }}).then(value => value[0].result)`);
    assert.match(data[0], /# Field notes[\s\S]*A selected sentence\.[\s\S]*3\. Check the map\.[\s\S]*4\. Pack water\.[\s\S]*Item \| Count[\s\S]*Notebook \| 2[\s\S]*~~~\nlet tide = 2;\n  tide \+= 1;\n~~~[\s\S]*Expandable details[\s\S]*Visible preview/);
    assert.doesNotMatch(data[0], /Only in visible page mode/);
    assert.match(data[1], /Only in visible page mode\.\n\nFirst layout row\.\n\nSecond layout row\. Second row detail\./);
    for (const value of data) assert.doesNotMatch(value, /Repeated masthead|Site navigation|Hidden article text|CSS hidden|Blurred paywall|Closed detail text|Clipped hidden text|Share this article|Ad placeholder|Repeated footer/);
  });

  await t.test('web selected text preserves boundaries and highlights active text across inline elements', async () => {
    await web.evaluate(`(() => {
      const p = document.querySelector('#selection');
      const range = document.createRange();
      range.setStart(p.firstChild, 'Outside words. '.length);
      range.setEnd(p.lastChild, ' sentence.'.length);
      getSelection().removeAllRanges(); getSelection().addRange(range);
    })()`);
    await webControl(web, 'selection');
    await webText(web, 'segment', 'A selected sentence.');
    await webText(web, 'status', /Playing · 2× · Segment 1\/1/);
    assert.match(await webProperty(web, "root.querySelector('.webpage-title + p').textContent"), /notes\.example · Selected text/);
    await until(() => web.evaluate(`[...(CSS.highlights.get('promptreader-current-sentence') || [])].map(r => r.toString()).join('') === 'A selected sentence.'`), 'selection range highlight');
    await webControl(web, 'close');
    assert.equal(await web.evaluate(`CSS.highlights.has('promptreader-current-sentence')`), false);
  });

  await t.test('web reader seeks at 4× with matching highlight and survives a tab switch and session handoff', async () => {
    await toolbar(web);
    await webControl(web, 'article');
    await webText(web, 'status', /Playing.*Segment 1\//);
    await webControl(web, 'brainRot');
    await webText(web, 'status', /Playing · 4×/);
    await webControl(web, 'toggle');
    await webText(web, 'status', /Paused · 4×/);
    await webProperty(web, "root.querySelector('input[type=range]').focus()");
    await key(web, 'ArrowRight');
    await webText(web, 'status', /Paused · 4× · Segment 2\//);
    await webText(web, 'segment', 'Outside words.');
    await until(() => web.evaluate(`[...(CSS.highlights.get('promptreader-current-sentence') || [])].map(r => r.toString()).join('') === 'Outside words.'`), 'seek highlight');
    await webControl(web, 'replaySentence');
    await webText(web, 'status', /Playing · 1\.5×/);
    const other = await chrome.page('https://another.example/general', '<title>Another site</title><div>Secondary page reads here.</div>', { toolbar: true });
    await webText(web, 'status', /Playing · 1\.5×/);
    await toolbar(other);
    await webText(web, 'status', /Playing · 1\.5×/);
    await webControl(other, 'article');
    await webText(other, 'status', /Playing · 4×[\s\S]*No main article found/);
    await webText(web, 'status', /Paused[\s\S]*Playback moved to another tab/);
    await webControl(web, 'toggle');
    await webText(web, 'status', /Playing · 4× · Segment 2\//);
    await webText(other, 'status', /Paused[\s\S]*Playback moved to another tab/);
    await webControl(web, 'close');
    await webControl(other, 'close');
  });

  await t.test('long dynamic web pages stay complete, and navigation clears consent and old content', async () => {
    const page = await chrome.page(`${webOrigin}/dynamic`, '<title>Growing article</title><main></main>', { toolbar: true });
    await toolbar(page);
    await page.evaluate(`document.querySelector('main').innerHTML = '<article><h1>Live update</h1>' +
      '<p>Starting content remains intact.</p>'.repeat(2500) + '<p>The unique final sentence remains intact.</p></article>'`);
    await webControl(page, 'page');
    await webText(page, 'status', /Playing.*Segment 1\/2502/);
    await webControl(page, 'toggle');
    await webText(page, 'status', /Paused/);
    await webProperty(page, "root.querySelector('input[type=range]').focus()");
    await key(page, 'End');
    await webText(page, 'segment', 'The unique final sentence remains intact.');
    await page.evaluate(`history.pushState({}, '', '/different'); document.querySelector('main').textContent = 'New route content.'`);
    await until(() => page.evaluate(`!document.querySelector('${webHost}')`), 'old reader closed on SPA navigation');
    await toolbar(page);
    await webControl(page, 'page');
    await webText(page, 'segment', 'New route content.');
    await page.evaluate("document.querySelector('main').textContent = 'x'.repeat(1000001)");
    await webControl(page, 'page');
    await webText(page, 'error', /exceeds 1,000,000 characters.*shorter passage/);
    await webText(page, 'segment', 'New route content.');
    await page.evaluate(`document.body.insertAdjacentHTML('beforeend', '<dialog id="example-paywall">Access requires a subscription</dialog>');
      document.querySelector('dialog').showModal()`);
    await worker.evaluate(`chrome.tabs.sendMessage(${await activeId()}, {type: 'web-activate', mode: 'page'}, {frameId: 0})`);
    await webText(page, 'error', /shows an access restriction/);
    await page.evaluate("document.querySelector('dialog').close()");
    await webControl(page, 'close');
  });

  await t.test('web reader blocks cloud synthesis until consent and Chrome pages show an actionable badge', async () => {
    await worker.evaluate(`chrome.storage.local.set({provider:'elevenlabs', elevenVoice:'alba01', rate:2, brainRotPreviousRate:null})`);
    const before = premiumRequests.length;
    await toolbar(web);
    await webControl(web, 'article');
    await webText(web, 'status', /Allow ElevenLabs/);
    assert.equal(premiumRequests.length, before);
    assert.ok(await webProperty(web, "!root.querySelector('#allowCloud').hidden && root.querySelector('#toggle').disabled"));
    await web.evaluate(`document.querySelector('${webHost}').shadowRoot.querySelector('#allowCloud').click();
      window.postMessage({target:'worker', type:'open', source:'web', allowCloud:true, text:'Synthetic request'}, '*');`);
    const idForFixture = await activeId();
    const invalidRequests = await worker.evaluate(`chrome.scripting.executeScript({
      target:{tabId:${idForFixture}}, func: async () => {
        const invalid = await chrome.runtime.sendMessage({target:'worker',type:123,source:'web'}).catch(() => undefined);
        const seek = await chrome.runtime.sendMessage({target:'worker',type:'control',source:'web',
          session:crypto.randomUUID(),action:'seek',value:{index:-1,offset:2}});
        return {invalid:invalid ?? null,seek:seek?.error};
      }
    }).then(result => result[0].result)`);
    assert.deepEqual(invalidRequests, { invalid: null, seek: 'Invalid playback timeline position.' });
    await webText(web, 'status', /Allow ElevenLabs/);
    assert.equal(premiumRequests.length, before, 'synthetic events and malformed messages cannot grant consent');
    await webControl(web, 'close');
    await worker.evaluate(`chrome.storage.local.set({provider:'macos-say-wav-v1'})`);
    const restricted = await chrome.extensionPage('chrome://version', { toolbar: true });
    await toolbar(restricted, 'open', { restricted: true });
    const id = await activeId();
    await until(() => worker.evaluate(`chrome.action.getBadgeText({tabId:${id}}).then(text => text === '!')`), 'restricted-page badge');
    assert.match(await worker.evaluate(`chrome.action.getTitle({tabId:${id}})`), /Chrome pages.*unavailable/);
    assert.equal(await restricted.evaluate(`document.querySelector('${webHost}') === null`), true);
  });

  await t.test('Browser TTS coordinates Auto-read, webpage modes and YouTube narration across tabs without the backend', async () => {
    await worker.evaluate(`chrome.storage.local.set({provider:'browser-tts', browserVoice:'', browserNetwork:false,
      rate:2, minimized:false, youtube:{}, autoReadByProvider:{'browser-tts':true}})`);
    await stopService();
    try {
      const chat = await chrome.page('https://chatgpt.com/c/browser-auto', autoFixture);
      await openAutoPanel(chat, true, /Service: Browser voices ready/);
      await addAnswer(chat, 'browser-auto', 'Browser automatic answer. It stays on the original turn.');
      await finishAutoTurn(chat, 'browser-auto');
      await expectText(chat, 'status', /Playing · 2×.*Segment 1\/2/);
      const engine = await chrome.find(extensionOrigin + '/extension/offscreen.html', 'shared browser speech');
      const website = await chrome.page('https://speech.example/reader',
        '<title>Test page</title><article><h1>Web speech</h1><p id="target">Read this entire webpage sentence.</p></article>',
        {toolbar:true});
      await toolbar(website);
      await webText(website, 'status', /Browser voices ready/);
      await website.evaluate(`const range = document.createRange(); range.selectNodeContents(document.querySelector('#target'));
        getSelection().addRange(range);`);
      await webControl(website, 'selection');
      await webText(website, 'status', /Playing · 2×/);
      await expectText(chat, 'status', /Playback moved to another/);
      await webControl(website, 'article');
      await webText(website, 'segment', '# Web speech');
      await webControl(website, 'page');
      await webText(website, 'status', /Playing · 2×/);
      const youtube = await chrome.page(youtubeURL, youtubeFixture);
      await attachYouTubeMedia(youtube);
      await expectText(youtube, 'status', /Paused · 2×/);
      await control(youtube, 'transcriptReader');
      await expectText(youtube, 'status', /Paused · 2×.*Segment 1\/3/);
      await control(youtube, 'toggle');
      await expectText(youtube, 'status', /Playing · 2×.*Segment 1\/3/);
      assert.equal(await engine.evaluate('silentSpeech.current.text'), 'YouTube alpha begins.');
      await webText(website, 'status', /Playback moved to another/);
      assert.equal(await engine.evaluate('silentSpeech.maximum'), 1);
      await control(youtube, 'close');
      await webControl(website, 'close');
      await control(chat, 'close');
    } finally {
      await startService(port);
    }
  });

  await t.test('Browser TTS requires consent for network speech and offers a one-click offline fallback', async () => {
    await worker.evaluate(`chrome.storage.local.set({provider:'macos-say-wav-v1',browserNetwork:false,browserVoice:''})`);
    await stopService();
    try {
      const page = await chrome.page('https://chatgpt.com/c/browser-fallback', '<main>' +
        testResponse('backend-down', '<p>Never send this automatically to a network voice.</p>') + '</main>');
      await click(page, '#backend-down ' + speaker);
      await expectText(page, 'error', /Cannot reach the local voice service/);
      await control(page, 'browserFallback');
      await expectText(page, 'status', /Browser voices ready/);
      assert.equal(await field(page, 'provider'), 'browser-tts');
      const optionText = () => page.evaluate(`[...document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#voice').options].map(o => o.text)`);
      assert.ok((await optionText()).some(label => label.includes('Fixture English · en-US · Local')));
      assert.ok(!(await optionText()).some(label => label.includes('Fixture Network')));
      await control(page, 'browserNetwork');
      await until(async () => (await optionText()).some(label => label.includes('Fixture Network · en-GB · Network')), 'network consent applied');
      await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#voiceSearch').focus()`);
      for (const letter of 'network') await key(page, 'Key' + letter.toUpperCase(), { value: letter, text: letter });
      await key(page, 'Enter');
      await until(() => worker.evaluate('chrome.storage.local.get("browserVoice").then(c => c.browserVoice.startsWith("network:"))'), 'chosen network voice saved');
      assert.equal(await page.evaluate(`document.querySelector('[data-promptreader="player"]').shadowRoot.querySelector('#autoRead').disabled`), true);
      const engine = await chrome.find(extensionOrigin + '/extension/offscreen.html', 'browser voice engine');
      const count = await engine.evaluate('silentSpeech.history.filter(item => item.voice === "Fixture Network").length');
      await control(page, 'preview');
      await until(async () => await engine.evaluate('silentSpeech.history.filter(item => item.voice === "Fixture Network").length') === count + 1,
        'explicitly permitted network preview');
      await control(page, 'browserNetwork');
      await until(() => engine.evaluate('silentSpeech.current === undefined'), 'revocation stops pending network speech');
      assert.ok(!(await optionText()).some(label => label.includes('Fixture Network')));
      await control(page, 'close');
    } finally {
      await worker.evaluate(`chrome.storage.local.set({provider:'macos-say-wav-v1', browserNetwork:false, browserVoice:''})`);
      await startService(port);
    }
  });

  await t.test('reconnects after a network event and distinguishes an installed service from a missing model', async () => {
    const providerView = await chrome.extensionPage(extensionOrigin + '/extension/welcome.html#providers');
    await until(() => providerView.evaluate("document.querySelector('#browser-status')?.textContent.includes('discovered')"), 'provider page ready');
    let workerVersion;
    providerView.on('ServiceWorker.workerVersionUpdated', async ({ versions }) => {
      workerVersion = versions.find(item => item.scriptURL === extensionOrigin + '/extension/worker.js')?.versionId ?? workerVersion;
    });
    await providerView.command('ServiceWorker.enable');
    modelMissing = true;
    try {
      await click(providerView, '#check-service');
      await until(() => providerView.evaluate(`document.querySelector('#mac-status').textContent === 'Service connected' &&
        document.querySelector('#kokoro-status').textContent === 'Model or runtime missing'`), 'separate model and backend states');
      await providerView.command('Emulation.setDeviceMetricsOverride', { width: 1050, height: 910, deviceScaleFactor: 1, mobile: false });
      await providerView.evaluate('window.scrollTo(0,0)');
      await capture(providerView, 'm42-provider-status');
      await storeCapture(providerView, '05-browser-voices', 0.89);
      await worker.evaluate("chrome.storage.local.set({provider: 'kokoro-v1.0-fp16', minimized: false})");
      const page = await chrome.page('https://chatgpt.com/c/missing-model', '<main>' +
        testResponse('no-model', '<p>Source remains available after model failure.</p>') + '</main>');
      await click(page, '#no-model ' + speaker);
      await expectText(page, 'error', /Kokoro is not installed.*Provider status/);
      await control(page, 'browserFallback');
      await expectText(page, 'status', /Browser voices ready/);
      await control(page, 'close');
      await worker.evaluate("chrome.storage.local.set({provider: 'macos-say-wav-v1'})");
      const offline = await chrome.page('https://chatgpt.com/c/recover-m42', '<main>' +
        testResponse('recover-m42', '<p>Recovery keeps this first sentence. The second stays queued.</p>') + '</main>');
      await stopService();
      await click(offline, '#recover-m42 ' + speaker);
      await expectText(offline, 'error', /Cannot reach the local voice service/);
      const requestsBefore = requested.length;
      assert.ok(workerVersion, 'registered extension service worker');
      await providerView.command('ServiceWorker.stopWorker', { versionId: workerVersion });
      await startService(port);
      await offline.evaluate("window.dispatchEvent(new Event('online'))");
      await expectText(offline, 'status', /Local service connected/);
      assert.equal(requested.length, requestsBefore);
      await control(offline, 'toggle');
      await expectText(offline, 'status', /Playing.*Segment 1\/2/);
      assert.equal(requested.filter(item => item.text.includes('Recovery keeps this first sentence')).length, 1);
      await control(offline, 'close');
      worker = await chrome.find(extensionOrigin + '/extension/worker.js', 'restarted extension service worker');
    } finally {
      modelMissing = false;
      if (!service?.listening) await startService(port);
    }
  });

  if (storeNative) await t.test('the Store identity plays genuine macOS and Kokoro audio through the loopback service', async () => {
    assert.ok(native && storeIdentity, 'Enable the native Chrome checks and use a Store-pinned source checkout.');
    assert.equal(await worker.evaluate('chrome.runtime.id'), storeIdentity.id);
    assert.equal((await residentKokoro.status()).state !== 'missing', true, 'An installed Kokoro kit is required.');
    const input = [
      ['macos-say-wav-v1', 'Store identity native probe.', 'macos'],
      ['kokoro-v1.0-fp16', 'Store identity Kokoro probe.', 'kokoro'],
    ];
    const saved = await worker.evaluate("chrome.storage.local.get(['provider','voice','kokoroVoice','rate'])");
    try {
      for (const [provider, sentence, label] of input) {
        await worker.evaluate(`chrome.storage.local.set(${JSON.stringify({ provider, voice: 'Samantha', kokoroVoice: 'af_heart', rate: 2 })})`);
        const page = await chrome.page('https://chatgpt.com/c/store-' + label,
          '<main>' + testResponse('store-response', '<p>' + sentence + '</p>') + '</main>');
        await click(page, '#store-response ' + speaker);
        await expectText(page, 'status', /Playing · 2× · Segment 1\/1/);
        assert.equal(await read(page, 'segment'), sentence);
        const audio = nativeAudio.get(label);
        assert.ok(audio?.length > 5000, 'Native synthesis produced non-fixture audio.');
        assert.equal(audio.subarray(0, 4).toString(), 'RIFF');
        await control(page, 'close');
      }
    } finally {
      await worker.evaluate(`chrome.storage.local.remove(['provider','voice','kokoroVoice','rate']).then(() => chrome.storage.local.set(${JSON.stringify(saved)}))`);
    }
  });

  await t.test('Chrome restart preserves settings and completed history stays silent without internet access', async t => {
    await worker.evaluate(`chrome.storage.local.remove('provider').then(() => chrome.storage.local.set({ rate: 3.5,
      minimized: true, corner:'top-right', youtube:{defaultMode:'transcriptReader'}, autoReadByProvider: { 'macos-say-wav-v1': true } }))`);
    const requestsBefore = requested.length;
    await chrome.close();
    const manifestFile = join(unpacked, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
    const [major, minor, patch] = manifest.version.split('.').map(Number);
    await writeFile(manifestFile, JSON.stringify({ ...manifest, version: `${major}.${minor}.${patch + 1}` }));
    const restarted = await startChrome(resolve(binary), join(directory, 'profile'), unpacked);
    t.after(() => restarted.close());
    const reopenedVideo = await restarted.page(youtubeURL, youtubeFixture);
    await until(() => isYouTubeOpen(reopenedVideo), 'YouTube auto-open after restart');
    await expectText(reopenedVideo, 'status', /Load captions/);
    assert.equal(await reopenedVideo.evaluate(`document.querySelector('${youtubeHost}').hasAttribute('data-compact')`), true);
    assert.equal(await reopenedVideo.evaluate(`document.querySelector('${youtubeHost}').dataset.corner`), 'top-right');
    await control(reopenedVideo, 'close');
    const restartedWorker = await restarted.find(`${extensionOrigin}/extension/worker.js`, 'restarted worker');
    assert.deepEqual(await restartedWorker.evaluate("chrome.storage.local.get(['onboarding','provider','rate'])"),
      { onboarding: 'completed', provider: 'macos-say-wav-v1', rate: 3.5 });
    assert.equal(await restartedWorker.evaluate(`chrome.tabs.query({}).then(tabs => tabs.some(tab =>
      tab.url === ${JSON.stringify(extensionOrigin + '/extension/welcome.html')}))`), false);
    await restartedWorker.evaluate('chrome.storage.local.set({minimized:false})');
    const fresh = await restarted.page('https://chatgpt.com/c/restarted',
      `<!doctype html><main>${testResponse('old', '<p>Already complete after restart.</p>')}</main>`);
    await until(async () => await countButtons(fresh) === 1, 'reader restored after restarting Chrome');
    assert.equal(requested.length, requestsBefore);
    await click(fresh, `#old ${speaker}`);
    await expectText(fresh, 'status', /Playing · 3\.5×/);
    assert.equal(requestedText('Already complete after restart').length, 1);
    await control(fresh, 'close');
    await fresh.evaluate(`(() => {
      const sidebar = document.body.appendChild(document.createElement('aside'));
      for (let i = 0; i < 500; i++) {
        const button = document.createElement('button');
        button.setAttribute('aria-label', 'Unrelated sidebar mutation');
        sidebar.append(button);
      }
      document.querySelector('main').insertAdjacentHTML('beforeend',
        '<article data-turn="assistant" data-status="completed"><p>Player is closed.</p></article>');
    })()`);
    await until(async () => await countButtons(fresh) === 2, 'response action remains available with the player closed');
    await delay(350);
    assert.equal(requestedText('Player is closed').length, 0);
  });

});
