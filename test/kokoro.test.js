import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { chooseVoice, providerFor } from '../extension/extension-provider.js';
import { autoReadEnabled } from '../extension/auto-read-settings.js';
import { KOKORO, MACOS } from '../public/core/voices.js';
import { wavFromPCM } from '../server/elevenlabs.js';
import { extensionOrigin } from '../server/extension-origin.js';
import { createReaderServer } from '../server/http.js';
import { KokoroProvider } from '../server/kokoro.js';
import { wavDuration } from '../server/macos-provider.js';
import { SpeechService } from '../server/speech-service.js';

const signal = () => new AbortController().signal;
const sample = Buffer.alloc(9600);
sample.writeInt16LE(16000, 4000);
const wav = wavFromPCM(sample);

async function fixture(t, mode = 'ready', options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'promptreader-kokoro-test-'));
  const worker = join(directory, 'worker.mjs');
  const kokoro = new KokoroProvider({ directory, worker, startupMs: 3000, requestMs: 3000, ...options });
  t.after(async () => {
    kokoro.close();
    await rm(directory, { recursive: true, force: true });
  });
  if (mode === 'missing') return { kokoro, directory };
  await mkdir(join(directory, 'venv', 'bin'), { recursive: true });
  const executable = "'" + process.execPath.replaceAll("'", "'\\''") + "'";
  await writeFile(kokoro.paths.python, `#!/bin/sh\nshift 2\nexec ${executable} "$@"\n`, { mode: 0o700 });
  await writeFile(kokoro.paths.model, mode);
  await writeFile(kokoro.paths.voices, 'voice styles');
  await writeFile(worker, `
    import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
    import { createInterface } from 'node:readline';
    const [model] = process.argv.slice(2);
    const reply = result => console.log(JSON.stringify(result));
    if (process.env.ORT_DISABLE_TELEMETRY !== '1' || process.env.HF_HUB_OFFLINE !== '1') process.exit(1);
    const mode = readFileSync(model, 'utf8');
    if (mode !== 'ready') { reply({ error: mode }); process.exit(0); }
    appendFileSync(model + '.starts', '+');
    reply({ voices: [{ id: 'af_heart', language: 'en-US' }, { id: 'bf_emma', language: 'en-GB' }] });
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, text, voice } = JSON.parse(line);
      if (text === 'Crash.' && !existsSync(model + '.crash')) {
        writeFileSync(model + '.crash', '+');
        process.exit(11);
      }
      if (text === 'Large frame.') process.stdout.write('x'.repeat(8 * 1024 * 1024));
      else if (text === 'Bad wave.') reply({ id, wav: 'bm90IGF1ZGlv' });
      else reply({ id, wav: ${JSON.stringify(wav.toString('base64'))} });
    }
  `);
  return { kokoro, directory };
}

test('Kokoro reports missing files without starting and detects a newly installed kit', async t => {
  const { kokoro } = await fixture(t, 'missing');
  assert.equal((await kokoro.status()).state, 'missing');
  await assert.rejects(kokoro.listVoices(), /runtime or model files are missing.*setup:kokoro/);
  await mkdir(join(kokoro.paths.directory, 'venv', 'bin'), { recursive: true });
  await writeFile(kokoro.paths.python, 'fixture', { mode: 0o700 });
  await writeFile(kokoro.paths.model, 'model');
  await writeFile(kokoro.paths.voices, 'voices');
  assert.equal((await kokoro.status()).state, 'installed');
});

test('Kokoro lists supported voices, reuses one worker and retries the same segment after a crash', async t => {
  const { kokoro } = await fixture(t);
  assert.equal((await kokoro.status()).state, 'installed');
  const first = kokoro.listVoices();
  assert.equal((await kokoro.status()).state, 'loading');
  const [voices, duplicate] = await Promise.all([first, kokoro.listVoices()]);
  assert.deepEqual(voices, duplicate);
  assert.equal((await kokoro.status()).state, 'ready');
  assert.equal(chooseVoice(voices, '', KOKORO), 'af_heart');
  assert.equal(chooseVoice(voices, 'bf_emma', KOKORO), 'bf_emma');
  assert.equal(autoReadEnabled(providerFor(KOKORO)), true);
  const speak = (text, voice = 'af_heart') => kokoro.synthesize({ text, voice, signal: signal() });
  assert.ok(wavDuration(await speak('First sentence.')));
  assert.ok(wavDuration(await speak('Another sentence.', 'bf_emma')));
  assert.equal(await readFile(`${kokoro.paths.model}.starts`, 'utf8'), '+');
  await assert.rejects(speak('Reserved.', 'unknown'), /Select a Kokoro voice/);
  await assert.rejects(speak('Bad wave.'), /invalid WAV/);
  await assert.rejects(speak('Crash.'), /worker stopped/);
  assert.equal((await kokoro.status()).state, 'error');
  assert.ok(wavDuration(await speak('Crash.')));
  assert.equal(await readFile(`${kokoro.paths.model}.starts`, 'utf8'), '++');
});

test('Kokoro stops an oversized worker frame before waiting for a newline', async t => {
  const { kokoro } = await fixture(t);
  await assert.rejects(kokoro.synthesize({ text: 'Large frame.', voice: 'af_heart', signal: signal() }), /oversized response/);
  assert.ok(wavDuration(await kokoro.synthesize({ text: 'Try again.', voice: 'af_heart', signal: signal() })));
});

test('Kokoro reports dependency and model initialization errors without affecting macOS', async t => {
  for (const [mode, message] of [['dependencies', /dependencies are missing/], ['model', /could not load the model/]]) {
    const { kokoro, directory } = await fixture(t, mode);
    const mac = { listVoices: async () => [{ id: 'Samantha', language: 'en-US' }] };
    const service = new SpeechService(mac, { directory: join(directory, 'service'), kokoro });
    await assert.rejects(service.voices(KOKORO, signal()), message);
    assert.equal((await service.kokoroStatus()).state, 'error');
    assert.equal((await service.voices(MACOS, signal()))[0].id, 'Samantha');
  }
});

test('Kokoro sheds its idle worker and reloads once when concurrent work arrives', async t => {
  const { kokoro } = await fixture(t, 'ready', { idleMs: 30 });
  await kokoro.listVoices();
  const first = kokoro.workerPid;
  assert.ok(first);
  await wait(80);
  assert.equal(kokoro.workerPid, undefined);
  assert.equal((await kokoro.status()).state, 'installed');
  const [audio, voices] = await Promise.all([
    kokoro.synthesize({ text: 'Reload the model.', voice: 'af_heart', signal: signal() }), kokoro.listVoices(),
  ]);
  assert.deepEqual(audio, wav);
  assert.equal(voices[0].id, 'af_heart');
  assert.notEqual(kokoro.workerPid, first);
  assert.equal(await readFile(`${kokoro.paths.model}.starts`, 'utf8'), '++');
});

test('local requests use a persistent Kokoro cache with no cloud access or usage reservations', async t => {
  const { kokoro, directory } = await fixture(t);
  const mac = { listVoices: async () => [{ id: 'Samantha', language: 'en-US' }] };
  const eleven = { synthesize: () => assert.fail('Kokoro must never call the paid provider') };
  const args = { directory: join(directory, 'service'), kokoro, eleven };
  const speech = new SpeechService(mac, args);
  const server = createReaderServer(mac, speech).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, headers = {}) => fetch(`${origin}/api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const input = { provider: KOKORO, text: 'Read C++ and .NET.', voice: 'af_heart' };
  assert.equal((await post('speech/audio', input, { Origin: 'https://chatgpt.com' })).status, 403);
  assert.equal((await post('speech/audio', { ...input, provider: 'elevenlabs' })).status, 400);
  assert.equal((await (await post('speech/kokoro-status', {})).json()).state, 'installed');
  const voices = await post('extension/speech/voices', input, { Origin: extensionOrigin });
  assert.equal((await voices.json()).length, 2);
  const first = await post('speech/audio', input);
  assert.equal(first.headers.get('X-PromptReader-Cache'), 'miss');
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), wav);
  kokoro.close();
  const reopened = new SpeechService(mac, args);
  const cached = await reopened.synthesize({ ...input, rate: 4 }, signal(), mac.listVoices, 'standalone');
  assert.equal(cached.cache, 'hit');
  assert.deepEqual(cached.wav, wav);
  assert.equal((await kokoro.status()).state, 'installed');
  assert.equal((await reopened.status()).monthly.credits, 0);
});

test('installed Kokoro synthesizes non-silent 24 kHz WAVs in every supported language', {
  skip: process.env.PROMPTREADER_TEST_KOKORO !== '1',
  timeout: 60000,
}, async t => {
  const kokoro = new KokoroProvider();
  t.after(() => kokoro.close());
  const voices = await kokoro.listVoices();
  const samples = {
    af_heart: 'The API returned HTTP 503. Retry the request.',
    bf_emma: 'The colour of the graph is blue.',
    ef_dora: 'La casa está cerca.',
    ff_siwis: 'Bonjour, le résultat est correct.',
    if_sara: 'Buongiorno, il risultato è corretto.',
    pf_dora: 'Bom dia, o resultado está correto.',
    hf_alpha: 'नमस्ते, आपका दिन शुभ हो।',
  };
  assert.deepEqual(new Set(voices.map(voice => voice.language)), new Set(['en-US', 'en-GB', 'es', 'fr-FR', 'it', 'pt-BR', 'hi']));
  for (const [voice, text] of Object.entries(samples)) {
    const result = await kokoro.synthesize({ text, voice, signal: signal() });
    assert.equal(result.readUInt32LE(24), 24000);
    assert.ok(wavDuration(result) > 0.5);
    assert.ok(result.subarray(44).some(byte => byte !== 0));
  }
});

test('standalone Kokoro requests do not share protected extension cache entries', async t => {
  const { kokoro, directory } = await fixture(t);
  const mac = { listVoices: async () => [] };
  const speech = new SpeechService(mac, { directory: join(directory, 'speech'), kokoro });
  const input = { provider: KOKORO, voice: 'af_heart', text: 'A synthetic example.' };
  assert.equal((await speech.synthesize(input, signal(), mac.listVoices)).cache, 'miss');
  assert.equal((await speech.synthesize(input, signal(), mac.listVoices, 'standalone')).cache, 'miss');
  await speech.invalidate(input, 'standalone');
  assert.equal((await speech.synthesize(input, signal(), mac.listVoices)).cache, 'hit');
});
