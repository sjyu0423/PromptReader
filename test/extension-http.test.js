import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { createReaderServer } from '../server/http.js';
import { extensionOrigin } from '../server/extension-origin.js';

test('Chrome endpoints require the exact pinned Origin and validate their local requests', async t => {
  const voices = [{ id: 'Samantha', language: 'en_US' }];
  const received = [];
  const server = createReaderServer({
    async listVoices() { return voices; },
    async synthesize({ text }) { received.push(text); return Buffer.from('WAV'); },
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  const send = (path, { origin, method = 'POST', body } = {}) => fetch(base + path, {
    method,
    headers: { ...(origin ? { Origin: origin } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  const index = '/api/extension/voices';
  const generate = '/api/extension/synthesize';
  assert.equal((await send(index)).status, 403);
  assert.equal((await send(index, { origin: 'https://chatgpt.com' })).status, 403);
  assert.equal((await send(index, { origin: extensionOrigin + 'f' })).status, 403);
  assert.equal((await send(index, { origin: 'null' })).status, 403);
  const badHost = request(base + index, { method: 'POST', headers: { Host: 'chatgpt.com', Origin: extensionOrigin } });
  badHost.end();
  const [rejected] = await once(badHost, 'response');
  assert.equal(rejected.statusCode, 403);
  rejected.resume();
  const allowed = await send(index, { origin: extensionOrigin, method: 'OPTIONS' });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), extensionOrigin);
  assert.equal((await send(index, { origin: 'https://chatgpt.com', method: 'OPTIONS' })).status, 403);
  const listed = await send(index, { origin: extensionOrigin });
  assert.deepEqual(await listed.json(), voices);
  assert.equal(listed.headers.get('Cache-Control'), 'no-store');
  assert.equal((await send('/api/voices', { origin: extensionOrigin, method: 'GET' })).status, 403);
  const body = { text: 'Sentence.', voice: 'Samantha' };
  assert.equal((await send(generate, { origin: extensionOrigin, body: { ...body, text: 'x'.repeat(421) } })).status, 400);
  assert.equal((await send(generate, { origin: extensionOrigin, body: { ...body, voice: 'Unknown' } })).status, 400);
  const audio = await send(generate, { origin: extensionOrigin, body });
  assert.equal(audio.headers.get('Content-Type'), 'audio/wav');
  assert.equal(await audio.text(), 'WAV');
  assert.deepEqual(received, ['Sentence.']);
});
