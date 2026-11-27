import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioCache } from '../public/core/cache.js';
import { AudioGeneration } from '../public/core/generation.js';
import { DEFAULT_RATE, PLAYBACK_RATES, loadPreferences, playbackRate, savePreferences, toggleBrainRot } from '../public/core/preferences.js';
import { segmentText } from '../public/core/segmentation.js';

test('concurrent audio lookups share one generation and empty or failed results stay retryable', async () => {
  const cache = new AudioCache();
  let attempts = 0;
  const make = async () => {
    attempts++;
    return new Blob(['audio']);
  };
  const [first, second] = await Promise.all([cache.get('same', make), cache.get('same', make)]);
  assert.equal(first, second);
  assert.equal(await cache.get('same', make), first);
  assert.equal(attempts, 1);
  await assert.rejects(cache.get('bad', async () => { throw new Error('Unavailable'); }), /Unavailable/);
  await assert.rejects(cache.get('bad', async () => new Blob()), /empty/);
  assert.equal((await cache.get('bad', make)).size, 5);
});

test('cache keeps recently used audio within the byte budget and supports invalidation', async () => {
  const cache = new AudioCache(6);
  const load = key => cache.get(key, async () => new Blob([key]));
  const first = await load('one');
  const second = await load('two');
  assert.equal(await load('one'), first);
  await load('new');
  const reloaded = await load('two');
  assert.notEqual(reloaded, second);
  cache.delete('two');
  assert.notEqual(await load('two'), reloaded);
  const large = await load('oversized');
  assert.notEqual(await load('oversized'), large);
});

test('generation cache separates voice, provider, and source while sharing identical requests', async () => {
  const cache = new AudioCache();
  const provider = id => ({ id, synthesize: async ({ text, voice }) => new Blob([id, voice, text]) });
  const first = new AudioGeneration(provider('first'), cache);
  const other = new AudioGeneration(provider('other'), cache);
  const source = segmentText('One. Two.');
  const generated = await first.get(source, 0, 'Alex');
  assert.equal(await first.get(segmentText('One. Two.'), 0, 'Alex'), generated);
  assert.notEqual(await first.get(source, 1, 'Alex'), generated);
  assert.notEqual(await first.get(source, 0, 'Samantha'), generated);
  assert.notEqual(await other.get(source, 0, 'Alex'), generated);
});

test('preferences start at 2×, persist valid options and recover from invalid storage', () => {
  let record = null;
  const storage = { getItem: () => record, setItem: (_, value) => { record = value; } };
  assert.deepEqual(loadPreferences(storage), { rate: DEFAULT_RATE, voice: '' });
  savePreferences(storage, { rate: 2.75, voice: 'Samantha' });
  assert.deepEqual(loadPreferences(storage), { rate: 2.75, voice: 'Samantha' });
  record = '{"rate":5,"voice":false}';
  assert.deepEqual(loadPreferences(storage), { rate: DEFAULT_RATE, voice: '' });
  record = 'oops';
  assert.deepEqual(loadPreferences(storage), { rate: DEFAULT_RATE, voice: '' });
});

test('Brain Rot Mode restores the stored speed after restarting and rate choices are quarter steps', () => {
  let record;
  const storage = { getItem: () => record ?? null, setItem: (_, value) => { record = value; } };
  assert.deepEqual(PLAYBACK_RATES.slice(-4), [3.25, 3.5, 3.75, 4]);
  assert.equal(playbackRate(3.47), 3.5);
  assert.equal(playbackRate(4.25), DEFAULT_RATE);
  savePreferences(storage, { ...toggleBrainRot({ rate: 3.25 }), voice: 'Samantha' });
  assert.deepEqual(loadPreferences(storage), { rate: 4, brainRotPreviousRate: 3.25, voice: 'Samantha' });
  assert.deepEqual(toggleBrainRot(loadPreferences(storage)), { rate: 3.25, brainRotPreviousRate: null });
  assert.deepEqual(toggleBrainRot({ rate: 4 }), { rate: 4, brainRotPreviousRate: 2 });
});

test('cancellation releases pending keys and late results cannot replace fresh audio', async () => {
  const cache = new AudioCache();
  let finish;
  let signal;
  const original = cache.get('voice', requestSignal => new Promise(resolve => {
    signal = requestSignal;
    finish = resolve;
  }));
  await Promise.resolve();
  cache.cancelPendingExcept(new Set());
  assert.equal(signal.aborted, true);
  const newer = await cache.get('voice', async () => new Blob(['new']));
  finish(new Blob(['stale']));
  await assert.rejects(original, { name: 'AbortError' });
  assert.equal(await cache.get('voice', async () => new Blob(['miss'])), newer);
});
