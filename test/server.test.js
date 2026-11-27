import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ELEVEN, MACOS } from '../public/core/voices.js';
import { extensionOrigin } from '../server/extension-origin.js';
import { createReaderServer } from '../server/http.js';
import { parseVoices, speechText, wavDuration } from '../server/macos-provider.js';
import { SpeechService } from '../server/speech-service.js';

const exampleVoices = [{ id: 'Samantha (English (US))', language: 'en_US' }];
const wav = Buffer.alloc(48);
wav.write('RIFF', 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt32LE(44_100, 28);
wav.write('data', 36);
wav.writeUInt32LE(4, 40);

test('macOS voice labels, WAV headers, punctuation and embedded speech commands', () => {
  assert.deepEqual(parseVoices('Samantha (English (US)) en_US    # Hello!\n'), exampleVoices);
  assert.equal(wavDuration(wav), 4 / 44_100);
  assert.equal(wavDuration(wav.subarray(0, -2)), 0);
  assert.equal(wavDuration(Buffer.from('not a WAV')), 0);
  assert.equal(speechText('~~~js'), 'Code fence. Language: js.');
  assert.equal(speechText('`'.repeat(3)), 'Code fence.');
  assert.equal(speechText('}'), 'right brace');
  assert.equal(speechText('Text [[slnc 10]]'), 'Text [ [slnc 10]]');
});

test('a new local request takes a released slot after both prefetched requests are canceled', { timeout: 3000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'promptreader-buffer-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  let ready;
  const bothStarted = new Promise(resolve => { ready = resolve; });
  let checkingReplacement;
  const replacementCheckedCache = new Promise(resolve => { checkingReplacement = resolve; });
  const mac = {
    synthesize(request) {
      if (requests.length === 2) {
        requests.push(request);
        return Promise.resolve(wav);
      }
      return new Promise((_, reject) => {
        requests.push({ ...request, release: () => reject(request.signal.reason) });
        if (requests.length === 2) ready();
      });
    },
  };
  const service = new SpeechService(mac, { directory });
  const originalGet = service.cache.get.bind(service.cache);
  service.cache.get = async (...args) => {
    const result = await originalGet(...args);
    if (requests.length === 2) checkingReplacement();
    return result;
  };
  const getVoices = async () => exampleVoices;
  const speak = (text, signal = new AbortController().signal) =>
    service.synthesize({ text, voice: exampleVoices[0].id, provider: MACOS }, signal, getVoices);
  const first = new AbortController();
  const second = new AbortController();
  const stopped = [assert.rejects(speak('One.', first.signal), { name: 'AbortError' }),
    assert.rejects(speak('Two.', second.signal), { name: 'AbortError' })];
  await bothStarted;
  first.abort();
  second.abort();
  await Promise.all(stopped);
  const replay = speak('One.');
  const concurrentReplay = speak('One.');
  await replacementCheckedCache;
  assert.ok(requests.every(request => request.signal.aborted));
  for (const request of requests) request.release();
  assert.deepEqual((await replay).wav, wav);
  assert.deepEqual((await concurrentReplay).wav, wav);
  assert.deepEqual(requests.map(request => request.text).sort(), ['One.', 'One.', 'Two.']);
});

test('serves the local UI, validates synthesis requests and reports provider failures', async t => {
  const requests = [];
  const server = createReaderServer({
    async listVoices() { return [...exampleVoices, ...exampleVoices]; },
    async synthesize({ text, voice, signal }) {
      requests.push({ text, voice, signal });
      if (text === 'Fail.') throw new Error('A private request and temporary audio path');
      return wav;
    },
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const speak = (text, voice = exampleVoices[0].id, headers = {}) => fetch(`${origin}/api/synthesize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ text, voice }),
  });
  const page = await fetch(origin);
  assert.match(await page.text(), /Replay paragraph at 1.5×/);
  assert.match(page.headers.get('Content-Security-Policy'), /media-src 'self' blob:/);
  const favicon = await fetch(`${origin}/brand/icon-32.png`);
  assert.equal(favicon.status, 200);
  assert.equal(favicon.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(await (await fetch(`${origin}/api/voices`)).json(), exampleVoices);
  assert.equal((await speak('Hello.', 'missing')).status, 400);
  assert.equal((await speak('Hello.', undefined, { Origin: 'https://example.com' })).status, 403);
  assert.equal((await speak('x'.repeat(33 * 1024))).status, 400);
  assert.equal((await speak('Hello.', undefined, { 'Content-Type': 'text/plain' })).status, 415);
  const response = await speak('Hello.');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), wav);
  assert.equal(requests[0].text, 'Hello.');
  const failed = await speak('Fail.');
  assert.equal(failed.status, 500);
  assert.match((await failed.json()).error, /^The local reader could not complete the request\./);
});

test('the production opt-in gate blocks ElevenLabs before any network request or credit reservation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'promptreader-no-cloud-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const mac = { listVoices: async () => exampleVoices };
  const eleven = new Proxy({}, { get() { assert.fail('The disabled cloud provider was accessed'); } });
  const speech = new SpeechService(mac, { directory, eleven, elevenEnabled: false });
  const server = createReaderServer(mac, speech).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await (await fetch(`${origin}/health`)).json()).service, 'PromptReader');
  const input = { provider: ELEVEN, text: 'Disposable fixture.', voice: 'valid',
    session: '01234567-89ab-cdef-0123-456789abcdef', model: 'eleven_flash_v2_5', characters: 5 };
  for (const route of ['voices', 'quote', 'audio']) {
    const response = await fetch(`${origin}/api/extension/speech/${route}`, {
      method: 'POST', headers: { Origin: extensionOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /Experimental ElevenLabs is disabled/);
  }
  assert.equal((await speech.status()).monthly.credits, 0);
});
