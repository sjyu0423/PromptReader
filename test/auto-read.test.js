import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { autoReadEnabled } from '../extension/auto-read-settings.js';

const source = await readFile(new URL('../extension/content/auto-read.js', import.meta.url), 'utf8');
const Monitor = runInNewContext(`${source}\nPromptReaderAutoRead;`);
const response = (identity, status = 'complete', signature = identity, turn = {}) =>
  ({ identity, status, signature, turn, turnStreaming: status === 'streaming' });

test('completed history does not autoplay on arrival, late hydration, or navigation', () => {
  const monitor = new Monitor();
  const older = response('older');
  assert.equal(monitor.scan([older], true, 0).ready, undefined);
  assert.equal(monitor.scan([older, response('later-history')], true, 1_500).delay, undefined);
  monitor.reset();
  assert.equal(monitor.scan([older], true, 1_600).ready, undefined);
  assert.equal(monitor.scan([response('unrelated')], true, 2_700).ready, undefined);
});

test('an explicit stream plays once after its completed content settles', () => {
  const monitor = new Monitor();
  const streaming = response('reply', 'streaming');
  const early = response('reply', 'complete', 'partial tail', streaming.turn);
  const complete = { ...early, signature: 'final tail' };
  assert.equal(monitor.scan([streaming], true, 10).ready, undefined);
  assert.equal(monitor.scan([early], true, 20).delay, 300);
  assert.equal(monitor.scan([complete], true, 200).delay, 300);
  assert.equal(monitor.scan([complete], true, 499).ready, undefined);
  assert.equal(monitor.scan([complete], true, 500).ready, complete);
  assert.equal(monitor.scan([{ ...complete, turn: {} }], true, 1_000).ready, undefined);
});

test('a composer Stop indicator alone cannot rearm the previous completed turn', () => {
  const monitor = new Monitor();
  const previous = response('previous');
  monitor.scan([previous], true, 0);
  monitor.submitted(1, false);
  monitor.scan([{ ...previous, status: 'streaming' }], true, 2);
  assert.equal(monitor.scan([previous], true, 3).delay, undefined);
  const newReply = response('new');
  assert.equal(monitor.scan([previous, newReply], true, 4).delay, 300);
  assert.equal(monitor.scan([previous, newReply], true, 304).ready, newReply);
});

test('a trusted first prompt can carry across navigation to a new conversation', () => {
  const monitor = new Monitor();
  monitor.submitted(100, false);
  assert.equal(monitor.recentSubmission(101), true);
  monitor.reset(true);
  const complete = response('instant-answer');
  monitor.scan([complete], true, 101);
  assert.equal(monitor.scan([complete], true, 401).ready, complete);
});

test('regeneration plays changed content once, and a picked regenerate action can replay identical text', () => {
  const monitor = new Monitor();
  const original = response('answer');
  const changed = { ...original, signature: 'updated' };
  const streaming = { ...changed, status: 'streaming', turnStreaming: true };
  monitor.scan([original], true, 0);
  monitor.scan([streaming], true, 10);
  monitor.scan([changed], true, 20);
  assert.equal(monitor.scan([changed], true, 320).ready, changed);
  monitor.scan([streaming], true, 330);
  assert.equal(monitor.scan([changed], true, 340).delay, undefined);
  monitor.submitted(350, true);
  monitor.scan([streaming], true, 360);
  monitor.scan([changed], true, 370);
  assert.equal(monitor.scan([changed], true, 670).ready, changed);
  assert.equal(monitor.scan([changed], true, 680).ready, undefined);
});

test('disabled monitoring has no backlog and manual playback consumes a pending completion', () => {
  const monitor = new Monitor();
  monitor.scan([response('disabled', 'streaming')], false, 0);
  monitor.scan([response('disabled')], false, 1);
  assert.equal(monitor.scan([response('disabled')], true, 500).ready, undefined);
  monitor.scan([response('manual', 'streaming')], true, 501);
  const manual = response('manual');
  monitor.scan([manual], true, 510);
  assert.equal(monitor.scan([manual], true, 810, false).delay, 0);
  monitor.handled(manual);
  assert.equal(monitor.scan([manual], true, 811).ready, undefined);
});

test('simultaneous new completions choose only the latest in conversation order', () => {
  const monitor = new Monitor();
  monitor.scan([response('first', 'streaming'), response('second', 'streaming')], true, 0);
  const first = response('first');
  const second = response('second');
  monitor.scan([first, second], true, 10);
  assert.equal(monitor.scan([first, second], true, 310).ready, second);
  assert.equal(monitor.scan([first, second], true, 311).ready, undefined);
});

test('paid and unknown providers require explicit per-provider opt-in', () => {
  const local = { id: 'macos', billing: 'local' };
  const paid = { id: 'elevenlabs', billing: 'paid' };
  assert.equal(autoReadEnabled(local), true);
  assert.equal(autoReadEnabled(local, { macos: false }), false);
  assert.equal(autoReadEnabled(paid, { macos: true }), false);
  assert.equal(autoReadEnabled(paid, { elevenlabs: true }), true);
  assert.equal(autoReadEnabled({ id: 'other' }, { other: 'true' }), false);
});
