import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { segmentText, timelineSegments } from '../public/core/segmentation.js';

const script = await readFile(new URL('../extension/youtube/transcript.js', import.meta.url), 'utf8');
const { build, cueAt, align, read } = runInNewContext(`${script}\npromptReaderYouTubeTranscript`);

test('YouTube cues retain text, source offsets, and timestamps through sentence segmentation', () => {
  const { text, cues } = build([
    { time: 70, text: 'Third caption.' },
    { time: 4, text: 'First caption.\n Second sentence.' },
    { time: 62, text: 'Second caption.' },
    { time: undefined, text: 'Missing timestamp' },
    { time: 75, text: ' ' },
  ]);
  assert.equal(text, 'First caption. Second sentence.\n\nSecond caption.\n\nThird caption.');
  assert.equal(cueAt(cues, 0, 'time').time, 4);
  assert.equal(cueAt(cues, 69, 'time').time, 62);
  assert.equal(cueAt(cues, 100, 'time').time, 70);
  assert.deepEqual(Array.from(align(cues, timelineSegments(segmentText(text)))), [4, 4, 62, 70]);
});

test('YouTube extraction finds visible timed rows and excludes stale and untimed rows', () => {
  function row(time, text, { ms, visible = true } = {}) {
    return {
      textContent: time + text, dataset: {},
      getClientRects: () => visible ? [1] : [],
      querySelector: selector => selector.includes('.segment-timestamp')
        ? { textContent: time, dataset: { startMs: ms } } : { textContent: text },
    };
  }
  const stale = row('0:01', 'Previous video');
  const hidden = row('0:03', 'Hidden caption', { visible: false });
  const modern = row('', 'Millisecond caption.', { ms: '3250' });
  const old = row('1:00:06', 'One hour caption.');
  const untimed = row('', 'Missing timestamp.');
  const root = { querySelectorAll: () => [stale, hidden, modern, old, untimed] };
  const { text, cues } = read(root, undefined, new Map([[stale, stale.textContent]]));
  assert.equal(text, 'Millisecond caption.\n\nOne hour caption.');
  assert.deepEqual(Array.from(cues, cue => cue.time), [3.25, 3606]);
});

test('YouTube uses already loaded native captions when the page exposes them', () => {
  const root = { querySelectorAll: () => [] };
  const video = { textTracks: [
    { kind: 'metadata', mode: 'showing', cues: [{ startTime: 0, text: 'Metadata' }] },
    { kind: 'captions', mode: 'hidden', cues: [{ startTime: 1, text: 'Other language' }] },
    { kind: 'subtitles', mode: 'showing', cues: [{ startTime: 7, text: 'Selected language.' }] },
  ] };
  const { text, cues } = read(root, video);
  assert.equal(text, 'Selected language.');
  assert.equal(cues[0].time, 7);
});
