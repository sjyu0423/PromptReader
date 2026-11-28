import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { authenticateService, pairedRequest, PairingError } from '../extension/pairing.js';
import { CHANNEL_TYPE, CHANNEL_WINDOW_MS, encodeJson, pairingKey, requestContext, seal } from '../public/core/paired-channel.js';
import { extensionOrigin } from '../server/extension-origin.js';
import { createReaderServer } from '../server/http.js';
import { createPairing, servicePairingCode } from '../server/pairing.js';
import { audioKey, DEFAULT_LIMITS, DiskAudioCache } from '../server/speech-storage.js';
import { wavFromPCM } from '../server/elevenlabs.js';

async function bind(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}
const timeout = () => AbortSignal.timeout(5000);
const fixtureAudio = wavFromPCM(Buffer.from([0, 1, 0, 2, 0, 3]));

test('protected routes require origin, pairing and a current unused authenticated packet', async t => {
  const code = randomBytes(32).toString('base64url');
  const key = await pairingKey(code);
  const pairing = await createPairing(code);
  let invocations = 0;
  const provider = { listVoices: async () => [{ id: 'Test', language: 'en' }] };
  const speech = { async synthesize() { invocations++; return { wav: fixtureAudio, cache: 'miss' }; } };
  const url = await bind(t, createReaderServer(provider, speech, { pairing }));
  const path = '/api/extension/speech/audio';
  const body = { text: 'Synthetic paragraph.', voice: 'Test' };
  const send = (packet, headers = {}, destination = url) => fetch(destination + path, {
    method: 'POST', body: packet, signal: timeout(),
    headers: { Origin: extensionOrigin, 'Content-Type': CHANNEL_TYPE, ...headers },
  });
  const instance = await authenticateService(url, extensionOrigin, key, timeout());
  const packet = await seal(key, encodeJson({ time: Date.now(), instance, body }), requestContext(extensionOrigin, path));
  assert.equal((await send(packet, { Origin: 'https://example.test' })).status, 403);
  const invalidHost = await new Promise((resolve, reject) => {
    const req = request(url + path, { method: 'POST', headers: { Host: 'invalid.example', Origin: extensionOrigin } },
      response => { response.resume(); resolve(response.statusCode); });
    req.on('error', reject);
    req.end();
  });
  assert.equal(invalidHost, 403);
  assert.equal((await send(JSON.stringify(body), { 'Content-Type': 'application/json' })).status, 401);
  assert.equal((await send(new Uint8Array(40000))).status, 413);
  const tampered = packet.slice();
  tampered[tampered.length - 1] ^= 1;
  assert.equal((await send(tampered)).status, 401);
  for (const values of [{ time: Date.now() - CHANNEL_WINDOW_MS - 1000 }, { instance: 'stale-boot' }]) {
    const invalid = await seal(key, encodeJson({ time: Date.now(), instance, body, ...values }), requestContext(extensionOrigin, path));
    assert.equal((await send(invalid)).status, 401);
  }
  assert.equal((await fetch(url + '/core/%2e%2e%2fpackage.json')).status, 404);
  assert.equal(invocations, 0);
  assert.equal((await send(packet)).status, 200);
  assert.equal((await send(packet)).status, 401);
  const restarted = await bind(t, createReaderServer(provider, speech, { pairing: await createPairing(code) }));
  assert.equal((await send(packet, {}, restarted)).status, 401);
  assert.equal(invocations, 1);
  const audio = await pairedRequest(url, extensionOrigin, key, 'speech/audio', body, timeout());
  assert.equal(audio.headers.get('x-promptreader-cache'), 'miss');
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), fixtureAudio);
});

test('the client sends neither synthesis text nor pairing credentials to an impersonating service', async t => {
  const calls = [];
  const code = randomBytes(32).toString('base64url');
  const text = 'Private synthetic text.';
  const url = await bind(t, createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ path: request.url, bytes: Buffer.concat(chunks), headers: JSON.stringify(request.headers) });
    response.writeHead(200, { 'Content-Type': CHANNEL_TYPE });
    response.end(new Uint8Array(64));
  }));
  const key = await pairingKey(code);
  await assert.rejects(pairedRequest(url, extensionOrigin, key, 'synthesize', { text }, timeout()), PairingError);
  assert.deepEqual(calls.map(call => call.path), ['/api/extension/pair']);
  assert.equal(calls[0].bytes.includes(code) || calls[0].bytes.includes(text), false);
  assert.equal(calls[0].headers.includes(code) || calls[0].headers.includes(text), false);
});

test('a wrong pairing code cannot access a service holding paid capabilities', async t => {
  const pairing = await createPairing(randomBytes(32).toString('base64url'));
  let generated = false;
  const url = await bind(t, createReaderServer({}, { synthesize() { generated = true; } }, { pairing }));
  const wrong = await pairingKey(randomBytes(32).toString('base64url'));
  await assert.rejects(pairedRequest(url, extensionOrigin, wrong, 'speech/audio', { provider: 'elevenlabs' }, timeout()), PairingError);
  assert.equal(generated, false);
});

test('pairing is private, durable, rotatable and rejects a linked secret file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'promptreader-pairing-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const first = await servicePairingCode(dir);
  const file = join(dir, 'extension-pairing');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(await servicePairingCode(dir), first);
  const next = await servicePairingCode(dir, { rotate: true });
  assert.notEqual(next, first);
  await chmod(file, 0o644);
  await assert.rejects(servicePairingCode(dir), /private regular file/);
  const untouched = join(dir, 'unrelated');
  await writeFile(untouched, next + '\n', { mode: 0o600 });
  await rm(file);
  await symlink(untouched, file);
  await assert.rejects(servicePairingCode(dir), { code: 'ELOOP' });
  assert.equal(await readFile(untouched, 'utf8'), next + '\n');
});

test('private audio storage expires unused audio and rejects linked paths', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'promptreader-cache-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheDir = join(dir, 'audio');
  const cache = new DiskAudioCache(cacheDir);
  const settings = { ...DEFAULT_LIMITS, cacheMaxAgeDays: 1 };
  const id = audioKey(['synthetic cache item']);
  await cache.put(id, fixtureAudio, settings, cache.epoch);
  const path = join(cacheDir, id + '.wav');
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(await cache.get(id, settings), fixtureAudio);
  const old = new Date(Date.now() - 2 * 86400000);
  await utimes(path, old, old);
  assert.equal(await cache.get(id, settings), undefined);
  const external = join(dir, 'unrelated');
  await writeFile(external, 'synthetic unrelated file', { mode: 0o600 });
  await symlink(external, path);
  assert.equal(await cache.get(id, settings), undefined);
  assert.equal(await readFile(external, 'utf8'), 'synthetic unrelated file');
  const otherDir = join(dir, 'unrelated-dir');
  await mkdir(otherDir, { mode: 0o700 });
  await symlink(otherDir, join(dir, 'linked'));
  await assert.rejects(new DiskAudioCache(join(dir, 'linked')).put(id, fixtureAudio, settings, 0));
});

test('concurrent request admission is bounded and releases capacity', async t => {
  let release;
  const voices = new Promise(resolve => { release = resolve; });
  const server = createReaderServer({ listVoices: () => voices });
  const url = await bind(t, server);
  let requests = 0;
  let admitted;
  const ready = new Promise(resolve => { admitted = resolve; });
  server.on('request', () => { if (++requests === 16) admitted(); });
  const waiting = Array.from({ length: 16 }, () => fetch(url + '/api/voices', { signal: timeout() }));
  try {
    await ready;
    assert.equal((await fetch(url + '/health', { signal: timeout() })).status, 503);
  } finally {
    release([]);
    assert.ok((await Promise.all(waiting)).every(response => response.status === 200));
  }
  assert.equal((await fetch(url + '/health', { signal: timeout() })).status, 200);
});

test('independent Node crypto verifies channel framing, random IVs and response binding', async () => {
  const { createDecipheriv } = await import('node:crypto');
  const raw = randomBytes(32);
  const key = await pairingKey(raw.toString('base64url'));
  assert.equal(key.extractable, false);
  await assert.rejects(crypto.subtle.exportKey('raw', key));
  const expected = encodeJson({ value: 'synthetic response' });
  const context = ['PromptReader/1', 'response', extensionOrigin, '/api/extension/pair', 'fixture-request', 200, ''];
  const packets = await Promise.all(Array.from({ length: 256 }, () => seal(key, expected, context)));
  assert.equal(new Set(packets.map(packet => Buffer.from(packet.subarray(0, 12)).toString('hex'))).size, packets.length);
  const frame = packets[0];
  function independentlyDecode(aad) {
    const decrypt = createDecipheriv('aes-256-gcm', raw, frame.subarray(0, 12), { authTagLength: 16 });
    decrypt.setAAD(Buffer.from(JSON.stringify(aad)));
    decrypt.setAuthTag(frame.subarray(-16));
    return Buffer.concat([decrypt.update(frame.subarray(12, -16)), decrypt.final()]);
  }
  assert.deepEqual(independentlyDecode(context), Buffer.from(expected));
  for (const [offset, different] of [[1, 'request'], [2, 'chrome-extension://unrelated'], [3, '/different'],
    [4, 'replaced-request'], [5, 401], [6, 'hit']]) {
    assert.throws(() => independentlyDecode(context.map((value, index) => index === offset ? different : value)));
  }
});

test('concurrent initial pairing reads converge and rotation invalidates the old client after restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'promptreader-rotation-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const initial = await Promise.all(Array.from({ length: 8 }, () => servicePairingCode(dir)));
  assert.equal(new Set(initial).size, 1);
  const oldKey = await pairingKey(initial[0]);
  const first = await bind(t, createReaderServer({}, undefined, { pairing: await createPairing(initial[0]) }));
  assert.match(await authenticateService(first, extensionOrigin, oldKey, timeout()), /^[a-f0-9]{32}$/);
  const rotated = await servicePairingCode(dir, { rotate: true });
  const next = await bind(t, createReaderServer({}, undefined, { pairing: await createPairing(rotated) }));
  await assert.rejects(authenticateService(next, extensionOrigin, oldKey, timeout()), PairingError);
  const newKey = await pairingKey(rotated);
  assert.match(await authenticateService(next, extensionOrigin, newKey, timeout()), /^[a-f0-9]{32}$/);
  assert.equal((await readdir(dir)).length, 1);
});

test('an unpaired legacy backend can observe only a pairing probe from an upgraded client', async t => {
  const legacy = await bind(t, createReaderServer({ listVoices: async () => [] }));
  const secret = randomBytes(32).toString('base64url');
  const key = await pairingKey(secret);
  await assert.rejects(pairedRequest(legacy, extensionOrigin, key, 'synthesize', { text: 'Synthetic private reading.' }, timeout()), PairingError);
});
