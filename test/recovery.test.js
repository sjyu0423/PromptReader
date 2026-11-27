import assert from 'node:assert/strict';
import test from 'node:test';
import { retryConnection } from '../extension/recovery.js';

const offline = () => Object.assign(new Error('Service offline'), { kind: 'offline' });

test('connection checks recover during a bounded retry burst', async () => {
  let attempts = 0;
  const result = await retryConnection(() => {
    if (++attempts < 3) throw offline();
    return 'connected';
  }, undefined, [0, 1, 1]);
  assert.equal(result, 'connected');
  assert.equal(attempts, 3);
});

test('retry bursts stop at the attempt limit and skip permanent failures', async () => {
  let attempts = 0;
  await assert.rejects(retryConnection(() => { attempts++; throw offline(); }, undefined, [0, 1, 1]), /offline/);
  assert.equal(attempts, 3);
  attempts = 0;
  await assert.rejects(retryConnection(() => {
    attempts++;
    throw Object.assign(new Error('Model missing'), { kind: 'model-unavailable' });
  }, undefined, [0, 1, 1]), /Model missing/);
  assert.equal(attempts, 1);
});

test('retiring a session cancels the backoff without another request', async () => {
  const controller = new AbortController();
  let attempts = 0;
  const result = retryConnection(() => { attempts++; throw offline(); }, controller.signal, [0, 40, 40]);
  setTimeout(() => controller.abort(), 1);
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(attempts, 1);
});
