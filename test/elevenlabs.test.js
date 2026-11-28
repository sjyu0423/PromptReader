import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DEFAULT_MODEL, ELEVEN, MACOS, voiceSettings } from '../public/core/voices.js';
import { chooseVoice } from '../extension/extension-provider.js';
import { ElevenLabsProvider, wavFromPCM } from '../server/elevenlabs.js';
import { extensionOrigin } from '../server/extension-origin.js';
import { createReaderServer } from '../server/http.js';
import { wavDuration } from '../server/macos-provider.js';
import { SpeechService } from '../server/speech-service.js';

const fakeKey = 'mock-key-that-must-not-leak';
const session = '10000000-0000-4000-a000-000000000000';
const pcm = Buffer.alloc(9600);
pcm.writeInt16LE(3000, 4000);
const paid = (text = 'C++ and .NET are useful.', extra = {}) =>
  ({ provider: ELEVEN, model: DEFAULT_MODEL, voice: 'reader01', session, text, ...extra });

async function setup(t, handler) {
  const directory = await mkdtemp(join(tmpdir(), 'promptreader-m2-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requested = [];
  const mac = {
    listVoices: async () => [{ id: 'Samantha', language: 'en_US' }],
    synthesize: async () => wavFromPCM(pcm),
  };
  const eleven = new ElevenLabsProvider({
    getKey: async () => fakeKey,
    fetchImpl: async (url, options) => {
      assert.equal(url.origin, 'https://api.elevenlabs.io');
      assert.equal(options.headers['xi-api-key'], fakeKey);
      assert.equal(options.redirect, 'error');
      requested.push({ url, ...options });
      if (handler) return handler(url, options);
      return new Response(pcm, { headers: { 'Content-Type': 'audio/pcm', 'character-cost': '4' } });
    },
  });
  const speech = new SpeechService(mac, { directory, eleven, elevenEnabled: true });
  function synthesize(input, signal = new AbortController().signal) {
    return speech.synthesize(input, signal, mac.listVoices);
  }
  return { directory, speech, requested, mac, eleven, synthesize };
}

test('ElevenLabs paginates voice discovery, excludes custom rates, and uses the fixed auth endpoint', async t => {
  const { eleven, requested } = await setup(t, url => {
    const next = url.searchParams.get('next_page_token');
    const info = next
      ? { voices: [{ voice_id: 'two', name: 'Two', labels: { language: 'en' } }], has_more: false }
      : { voices: [{ voice_id: 'one', name: 'One' }], has_more: true, next_page_token: 'cursor' };
    return Response.json(info);
  });
  const voices = await eleven.listVoices();
  assert.deepEqual(voices.map(voice => voice.id), ['one', 'two']);
  assert.equal(requested[0].url.pathname, '/v2/voices');
  assert.equal(requested[0].url.searchParams.get('include_custom_rates'), 'false');
  assert.equal(requested[1].url.searchParams.get('next_page_token'), 'cursor');
  assert.ok(voices.every(voice => !JSON.stringify(voice).includes(fakeKey)));
});

test('voice metadata distinguishes stock, owned Voice Design, community copies, Infinity and unknown access', async t => {
  const stock = { voice_id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', category: 'premade', available_for_tiers: [] };
  const community = { voice_id: 'shared', name: 'Shared', category: 'professional', is_bookmarked: true,
    sharing: { free_users_allowed: true }, available_for_tiers: ['free'] };
  const { eleven, requested } = await setup(t, () => Response.json({ voices: [
    community,
    { voice_id: 'alias', name: 'Infinity alias', category: 'high_quality',
      sharing: { original_voice_id: '6WwXjDDEMyNmFG95zycZ' } },
    { voice_id: 'another', name: 'Another default', category: 'premade' },
    stock,
    { voice_id: 'own', name: 'Own design', category: 'generated', is_owner: true },
    { voice_id: 'unknown-owner', name: 'Unknown ownership', category: 'generated' },
    { voice_id: 'not-free', name: 'Paid stock', category: 'premade', available_for_tiers: ['starter', 'pro'] },
    { voice_id: 'personal-clone', name: 'Personal clone', category: 'cloned', is_owner: true },
    { voice_id: 'undocumented', name: 'Undocumented', category: fakeKey },
    null,
  ], has_more: false }));
  const voices = await eleven.listVoices();
  assert.deepEqual(voices.map(({ category, library, freeApi }) => [category, library, freeApi]), [
    ['professional', 'community', 'restricted'], ['high_quality', 'infinity', 'restricted'],
    ['premade', undefined, 'candidate'], ['premade', undefined, 'candidate'], ['generated', undefined, 'candidate'],
    ['generated', undefined, 'unknown'], ['premade', undefined, 'restricted'], ['cloned', undefined, 'unknown'],
    ['unknown', undefined, 'unknown'],
  ]);
  assert.equal(chooseVoice(voices, '', ELEVEN), 'own');
  assert.equal(chooseVoice(voices.filter(voice => voice.id !== 'own'), '', ELEVEN), stock.voice_id);
  assert.equal(chooseVoice(voices, 'shared', ELEVEN), 'shared');
  assert.equal(chooseVoice(voices.filter(voice => voice.freeApi !== 'candidate'), '', ELEVEN), '');
  assert.equal(chooseVoice([{ id: 'Another voice' }, { id: 'Samantha' }], '', MACOS), 'Samantha');
  assert.equal(requested.length, 1);
  assert.equal(requested[0].method, 'GET');
});

test('single flight, durable cache and receipts isolate provider, model, voice and synthesis settings', async t => {
  const { speech, mac, eleven, directory, requested, synthesize } = await setup(t);
  const [first, parallel] = await Promise.all([synthesize(paid()), synthesize(paid())]);
  assert.equal(requested.length, 1);
  assert.deepEqual(first.wav, parallel.wav);
  assert.ok(wavDuration(first.wav) > 0);
  assert.equal(requested[0].url.searchParams.get('output_format'), 'pcm_24000');
  const sent = JSON.parse(requested[0].body);
  assert.equal(sent.text, 'C plus plus and dot net are useful.');
  assert.equal(sent.voice_settings.speed, 1);
  assert.equal((await synthesize(paid(undefined, { rate: 1.5 }))).cache, 'hit');
  assert.equal((await synthesize(paid(undefined, { rate: 3 }))).cache, 'hit');
  const reopened = new SpeechService(mac, { directory, eleven, elevenEnabled: true });
  assert.equal((await reopened.synthesize(paid(), new AbortController().signal, mac.listVoices)).cache, 'hit');
  assert.equal((await reopened.status(session)).monthly.reportedCredits, 4);
  assert.equal((await reopened.status(session)).session.characters, sent.text.length);
  assert.equal(requested.length, 1);
  for (const extra of [{ model: 'eleven_multilingual_v2' }, { model: 'eleven_v3' }, { voice: 'other' },
    { voiceSettings: { stability: 0.8 } }]) await synthesize(paid(undefined, extra));
  assert.equal(requested.length, 5);
  assert.deepEqual(JSON.parse(requested[2].body).voice_settings, voiceSettings('eleven_v3'));
  await synthesize({ provider: MACOS, text: paid().text, voice: 'Samantha' });
  assert.equal(requested.length, 5);
  const stats = await speech.status(session);
  assert.equal(stats.monthly.reportedCredits, 20);
  assert.equal(stats.monthly.estimatedCredits, 0);
  assert.equal(stats.cache.entries, 6);
  assert.equal((await stat(join(directory, 'usage.json'))).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(join(directory, 'usage.json'), 'utf8'), /useful|mock-key/);
});

test('confirmed and monthly/session limits are enforced before dispatch; cache hits remain free', async t => {
  const { speech, requested, synthesize } = await setup(t);
  await speech.configure({ confirmAbove: 10, sessionCredits: 40, monthlyCredits: 40 });
  assert.equal((await speech.quote({ characters: 11, session })).confirmationRequired, true);
  await assert.rejects(synthesize(paid()), error => error.status === 409);
  assert.equal(requested.length, 0);
  await synthesize(paid(undefined, { approved: true }));
  await speech.configure({ monthlyCredits: 0, sessionCredits: 0 });
  assert.equal((await synthesize(paid())).cache, 'hit');
  await assert.rejects(synthesize(paid('Another small message.', { approved: true, monthlyCredits: 1000000, sessionCredits: 1000000 })), error => error.status === 402);
  assert.equal(requested.length, 1);
});

test('a corrupt entry is regenerated only on explicit demand and disabling persistence clears disk', async t => {
  const { speech, directory, requested, synthesize } = await setup(t);
  await synthesize(paid());
  const path = join(directory, 'audio-v1');
  const [name] = await readdir(path);
  await writeFile(join(path, name), Buffer.from('corrupt'));
  assert.equal((await synthesize(paid())).cache, 'miss');
  assert.equal(requested.length, 2);
  await speech.cache.clear();
  assert.equal((await speech.status(session)).cache.entries, 0);
  await speech.configure({ cacheEnabled: false });
  await synthesize(paid());
  assert.equal((await speech.status(session)).cache.entries, 0);
  assert.equal(requested.length, 3);
});

test('cancellation reaches ElevenLabs and an ambiguous attempt stays reserved without a retry', async t => {
  let begin;
  const started = new Promise(resolve => { begin = resolve; });
  let forwarded;
  const { speech, synthesize, requested } = await setup(t, (_url, options) => {
    forwarded = options.signal;
    begin();
    return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)));
  });
  const client = new AbortController();
  const pending = synthesize(paid(), client.signal);
  await started;
  client.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(forwarded.aborted, true);
  assert.equal(requested.length, 1);
  const status = await speech.status(session);
  assert.ok(status.session.estimatedCredits > 0);
  assert.equal(status.cache.entries, 0);
});

test('HTTP endpoints enforce the pinned origin and redact arbitrary upstream secrets', async t => {
  const { speech, mac, requested } = await setup(t, () =>
    Response.json({ detail: { status: 'invalid_api_key', code: fakeKey,
      message: `Invalid credential: ${fakeKey}\nAuthorization: Bearer another-secret\u202e`,
      debug: { key: fakeKey }, input: fakeKey } }, { status: 401 }));
  const server = createReaderServer(mac, speech).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/extension/speech`;
  const post = (action, value, origin = extensionOrigin) => fetch(`${url}/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(value),
  });
  assert.equal((await post('voices', { provider: ELEVEN }, 'https://chatgpt.com')).status, 403);
  assert.equal(requested.length, 0);
  const response = await post('audio', paid());
  assert.equal(response.status, 401);
  const error = await response.json();
  assert.match(error.error, /rejected the key/);
  assert.deepEqual(error.providerError, {
    status: 401, operation: 'Synthesis', code: 'invalid_api_key',
  });
  assert.doesNotMatch(JSON.stringify(error), /mock-key|another-secret|debug|\u202e/);
  assert.equal((await (await post('status', { session })).json()).monthly.credits, 0);
  assert.equal(requested.length, 1);
});

test('ElevenLabs classifies rejections from provider details and keeps the original HTTP status', async t => {
  const cases = [
    [400, { status: 'invalid_request' }, 422, /rejected this request/],
    [400, { status: 'quota_exceeded' }, 402, /insufficient credits/],
    [401, { code: 'invalid_api_key', type: 'authentication_error' }, 401, /rejected the key/],
    [401, { status: 'missing_permissions' }, 403, /denied access/],
    [401, { status: 'detected_unusual_activity', message: 'Unusual activity detected. Free tier usage disabled.' }, 403, /restricted free-tier/],
    [402, { code: 'paid_plan_required', type: 'payment_required' }, 403, /restricted this selection/],
    [402, { status: 'payment_required', message: 'Free users cannot use library voices via the API.' }, 403, /Free API candidate/],
    [402, { code: 'insufficient_credits', type: 'payment_required' }, 402, /insufficient credits/],
    [402, null, 402, /returned Payment Required/],
    [403, { code: 'voice_access_denied' }, 403, /denied access/],
    [422, [{ msg: 'Field required', input: fakeKey }], 422, /rejected this request/],
    [429, { code: 'concurrent_limit_exceeded' }, 429, /rate limited/],
    [503, { code: 'internal_error' }, 502, /Billing is unknown/],
  ];
  for (const [status, detail, localStatus, summary] of cases) {
    const { synthesize, speech, requested } = await setup(t, () =>
      detail ? Response.json({ detail }, { status }) : new Response('Unreadable provider error', { status }));
    await assert.rejects(synthesize(paid()), error => {
      assert.equal(error.status, localStatus);
      assert.match(error.message, summary);
      assert.equal(error.uncertain, status === 503);
      assert.equal(error.providerError.status, status);
      assert.equal(error.providerError.code, detail?.code ?? detail?.status);
      assert.equal(error.providerError.type, detail?.type);
      assert.equal(error.providerError.message, undefined);
      return true;
    });
    assert.equal(requested.length, 1);
    assert.equal((await speech.status(session)).monthly.credits > 0, status === 503);
  }
});

test('provider code stays intact while free-form diagnostics do not echo submitted text', async t => {
  const { synthesize } = await setup(t, () => Response.json({
    code: 'paid_plan_required', detail: 'Voice unavailable for input paid_plan_required.',
  }, { status: 402 }));
  await assert.rejects(synthesize(paid('paid_plan_required')), { providerError: {
    status: 402, operation: 'Synthesis', code: 'paid_plan_required', type: undefined,
  } });
});

test('an ElevenLabs voice discovery denial retains its operation and allowed code', async t => {
  const { eleven } = await setup(t, () => Response.json({
    error: { type: 'authorization_error', code: 'missing_permissions', message: `Missing voices_read for ${fakeKey}` },
  }, { status: 403 }));
  await assert.rejects(eleven.listVoices(), { providerError: {
    status: 403, operation: 'Voice discovery', type: 'authorization_error', code: 'missing_permissions',
  } });
});

test('the cache evicts the least recently used audio and stays within its configured byte limit', async t => {
  const { DiskAudioCache, audioKey, DEFAULT_LIMITS } = await import('../server/speech-storage.js');
  const directory = await mkdtemp(join(tmpdir(), 'promptreader-cache-lru-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new DiskAudioCache(directory);
  const settings = { ...DEFAULT_LIMITS, cacheMiB: 1 };
  const content = Buffer.alloc(430000, 4);
  const wav = wavFromPCM(content);
  const [first, second, third] = ['first', 'second', 'third'].map(audioKey);
  await cache.put(first, wav, settings, cache.epoch);
  await new Promise(resolve => setTimeout(resolve, 10));
  await cache.put(second, wav, settings, cache.epoch);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(await cache.get(first, settings));
  await new Promise(resolve => setTimeout(resolve, 10));
  await cache.put(third, wav, settings, cache.epoch);
  assert.equal(await cache.get(second, settings), undefined);
  assert.ok(await cache.get(first, settings));
  assert.ok(await cache.get(third, settings));
  assert.ok((await cache.stats()).bytes <= 1024 * 1024);
});

test('an immediate second paid request is blocked after an ambiguous outcome', async t => {
  const { synthesize, speech, requested } = await setup(t, () => new Response(null, { status: 503 }));
  await assert.rejects(synthesize(paid()), { uncertain: true });
  const reserved = (await speech.status(session)).monthly.credits;
  await assert.rejects(synthesize(paid()), { status: 409 });
  assert.equal(requested.length, 1);
  assert.equal((await speech.status(session)).monthly.credits, reserved);
});
