import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioGeneration } from '../public/core/generation.js';
import { PlaybackController } from '../public/core/playback.js';
import { segmentSource, segmentText } from '../public/core/segmentation.js';
import { longText } from '../bench/fixtures.js';

const tick = () => new Promise(resolve => setImmediate(resolve));

function setup({ synthesize = async ({ text }) => new Blob([text]), source = 'One sentence. Two sentences.\n\nAnother paragraph. Last words.', provider = {} } = {}) {
  const tracks = [];
  const requests = [];
  const generation = new AudioGeneration({
    id: 'mock',
    ...provider,
    synthesize(request) {
      requests.push(request);
      return synthesize(request);
    },
  });
  const media = {
    load(blob, events) {
      const track = {
        blob, events, rate: 0, plays: 0, pauses: 0, disposed: false,
        setRate(rate) { this.rate = rate; },
        seekFraction(fraction) { this.seeked = fraction; },
        async play() { this.plays++; },
        pause() { this.pauses++; },
        dispose() { this.disposed = true; },
      };
      tracks.push(track);
      return track;
    },
  };
  const controller = new PlaybackController({ generation, media });
  const document = segmentText(source);
  controller.setDocument(document, 'test');
  return { controller, tracks, requests, document };
}

async function finish(tracks) {
  tracks.at(-1).events.ended();
  await tick();
}

test('play, pause, resume, independent speed change, progress and stop', async () => {
  const { controller, tracks } = setup();
  assert.equal(controller.state.rate, 2);
  assert.equal(controller.state.status, 'idle');
  await controller.play();
  const track = tracks[0];
  assert.equal(controller.state.status, 'playing');
  track.events.progress(0.4);
  controller.pause();
  assert.equal(controller.state.status, 'paused');
  assert.equal(controller.state.position, 0.4);
  assert.equal(track.pauses, 1);
  controller.setRate(0.75);
  assert.equal(track.rate, 0.75);
  await controller.play();
  assert.equal(track.plays, 2);
  controller.setRate(3);
  assert.equal(track.rate, 3);
  controller.stop();
  assert.equal(controller.state.status, 'idle');
  assert.equal(controller.state.index, 0);
  assert.equal(controller.state.position, 0);
  assert.equal(track.disposed, true);
});

test('navigation moves across sentences and paragraphs without starting paused audio', async () => {
  const { controller, tracks } = setup();
  controller.moveSentence(1);
  assert.equal(controller.state.index, 1);
  controller.moveParagraph(1);
  assert.equal(controller.state.index, 2);
  assert.equal(controller.state.paragraph, 1);
  controller.moveParagraph(1);
  assert.equal(controller.state.index, 2);
  assert.equal(tracks.length, 0);
  await controller.play();
  controller.moveSentence(-1);
  await tick();
  assert.equal(controller.state.index, 1);
  assert.equal(await tracks.at(-1).blob.text(), 'Two sentences.\n\n');
});

test('timeline seeks use known audio offsets, retain 4×, and reuse previously played audio', async () => {
  const { controller, tracks, requests, document } = setup({ provider: { preload: false } });
  controller.setRate(4);
  await controller.play();
  const first = tracks[0];
  first.events.duration(10);
  await controller.seekTimeline(0, .7);
  assert.equal(first.seeked, .7);
  assert.equal(controller.state.position, .7);
  assert.equal(controller.state.status, 'playing');
  assert.equal(tracks.length, 1);
  await controller.seekTimeline(2, .6);
  assert.equal(controller.state.index, 2);
  assert.equal(controller.state.paragraph, 1);
  assert.equal(controller.state.position, 0, 'an unknown duration lands at the sentence start');
  assert.equal(controller.state.rate, 4);
  assert.equal(await tracks.at(-1).blob.text(), segmentSource(document, 2));
  controller.pause();
  controller.seekTimeline(0, .25);
  assert.equal(controller.state.status, 'paused');
  assert.equal(controller.state.position, .25);
  assert.equal(controller.state.duration, 10);
  assert.equal(tracks.length, 2, 'a paused seek neither loads nor plays audio');
  await controller.play();
  assert.equal(tracks.at(-1).seeked, .25);
  assert.equal(tracks.at(-1).rate, 4);
  assert.equal(requests.length, 2, 'the visited sentence was already cached');
  await controller.replaySentence();
  assert.equal(tracks.at(-1).rate, 1.5);
  await finish(tracks);
  assert.equal(tracks.at(-1).rate, 4);
  assert.equal(controller.state.index, 1);
});

test('timeline seeking cancels obsolete preloads and stops a stale load from replacing the target', async () => {
  const fixture = 'Alpha begins. Bravo follows. Charlie follows. Delta follows. Echo follows. Foxtrot follows.';
  const { controller, tracks, requests } = setup({
    source: fixture,
    synthesize: ({ text, signal }) => /^(?:Bravo|Charlie)/.test(text)
      ? new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      : Promise.resolve(new Blob([text])),
  });
  controller.setRate(4);
  await controller.play();
  await tick();
  assert.ok(requests.some(request => request.text.startsWith('Bravo')));
  const obsolete = requests.filter(request => /^(?:Bravo|Charlie)/.test(request.text));
  controller.seekTimeline(1, .3);
  assert.equal(controller.state.status, 'loading');
  await controller.seekTimeline(5, .7);
  assert.ok(obsolete.every(request => request.signal.aborted));
  assert.equal(controller.state.index, 5);
  assert.equal(controller.state.status, 'playing');
  assert.equal(await tracks.at(-1).blob.text(), 'Foxtrot follows.');
});

test('paused seeks in a long document take no paid requests and play only the committed sentence', async () => {
  const { controller, document, requests, tracks } = setup({
    source: longText, provider: { retry: false, preload: false },
  });
  controller.setRate(4);
  const last = document.segments.length - 1;
  controller.seekTimeline(last, .9);
  controller.seekTimeline(120, .2);
  controller.seekTimeline(last, .3);
  assert.equal(controller.state.status, 'paused');
  assert.equal(requests.length, 0);
  assert.equal(tracks.length, 0);
  await controller.play();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].text, segmentSource(document, last));
  assert.equal(tracks.at(-1).rate, 4);
});

test('slow sentence replays cached audio and restores 2× after the target ends', async () => {
  const { controller, tracks, requests } = setup();
  await controller.play();
  await controller.replaySentence();
  assert.equal(tracks.at(-1).rate, 1.5);
  assert.equal(controller.state.index, 0);
  await finish(tracks);
  assert.equal(tracks.at(-1).rate, 2);
  assert.equal(controller.state.index, 1);
  assert.equal(requests.filter(request => request.text === 'One sentence. ').length, 1);
});

test('slow paragraph begins at its first sentence and restores the latest preference', async () => {
  const { controller, tracks } = setup();
  controller.moveSentence(1);
  await controller.replayParagraph();
  assert.equal(controller.state.index, 0);
  assert.equal(tracks.at(-1).rate, 1.5);
  controller.setRate(2.75);
  assert.equal(tracks.at(-1).rate, 1.5);
  await finish(tracks);
  assert.equal(controller.state.index, 1);
  assert.equal(tracks.at(-1).rate, 1.5);
  await finish(tracks);
  assert.equal(controller.state.index, 2);
  assert.equal(tracks.at(-1).rate, 2.75);
  controller.moveSentence(1);
  await tick();
  await controller.replaySentence();
  await finish(tracks);
  assert.equal(controller.state.status, 'ended');
  assert.equal(controller.state.rate, 2.75);
  await controller.play();
  assert.equal(controller.state.index, 0);
});

test('current synthesis retries once and remains at the failing segment until retry succeeds', async () => {
  let firstSegmentAttempts = 0;
  const { controller, requests, tracks } = setup({
    synthesize: async ({ text }) => {
      if (text.startsWith('One') && ++firstSegmentAttempts <= 2) throw new Error('Offline');
      return new Blob([text]);
    },
  });
  await controller.play();
  assert.equal(controller.state.status, 'error');
  assert.match(controller.state.error, /Synthesis failed at segment 1.*Offline.*Retry/);
  assert.equal(controller.state.index, 0);
  assert.equal(requests.length, 2);
  assert.equal(tracks.length, 0);
  await controller.play();
  assert.equal(controller.state.status, 'playing');
  assert.equal(controller.state.index, 0);
  assert.equal(firstSegmentAttempts, 3);
});

test('one transient synthesis error recovers automatically and a failed preload cannot skip playback', async () => {
  let first = 0;
  let second = 0;
  const { controller, tracks } = setup({
    synthesize: async ({ text }) => {
      if (text.startsWith('One') && ++first === 1) throw new Error('Temporary failure');
      if (text.startsWith('Two') && ++second <= 3) throw new Error('Voice unavailable');
      return new Blob([text]);
    },
  });
  await controller.play();
  assert.equal(first, 2);
  assert.equal(controller.state.status, 'playing');
  await tick();
  await finish(tracks);
  assert.equal(controller.state.status, 'error');
  assert.equal(controller.state.index, 1);
  assert.equal(second, 3);
  await controller.play();
  assert.equal(controller.state.index, 1);
  assert.equal(await tracks.at(-1).blob.text(), 'Two sentences.\n\n');
});

test('a playback error invalidates corrupt audio and retries the same segment', async () => {
  const { controller, tracks, requests } = setup();
  await controller.play();
  tracks[0].events.progress(0.4);
  tracks[0].events.error(new Error('Bad decode'));
  assert.match(controller.state.error, /Playback failed at segment 1.*Bad decode/);
  assert.equal(controller.state.index, 0);
  assert.equal(controller.state.position, 0.4);
  await controller.play();
  assert.equal(controller.state.status, 'playing');
  assert.equal(controller.state.position, 0.4);
  assert.equal(requests.filter(request => request.text.startsWith('One')).length, 2);
});

test('rapid pause, seek, resume, voice change and stop ignore stale operations', async () => {
  const pending = [];
  const { controller, tracks } = setup({
    synthesize: request => new Promise(resolve => pending.push({ ...request, resolve })),
  });
  const first = controller.play();
  await tick();
  controller.pause();
  controller.moveSentence(1);
  const second = controller.play();
  await tick();
  controller.setVoice('new');
  await tick();
  assert.equal(pending.length, 3);
  assert.equal(pending[0].signal.aborted, true);
  assert.equal(pending[1].signal.aborted, true);
  assert.equal(pending[2].signal.aborted, false);
  pending[2].resolve(new Blob(['new voice']));
  await tick();
  pending[0].resolve(new Blob(['old first']));
  pending[1].resolve(new Blob(['old second']));
  await Promise.all([first, second]);
  assert.equal(tracks.length, 1);
  assert.equal(await tracks[0].blob.text(), 'new voice');
  controller.stop();
  tracks[0].events.ended();
  tracks[0].events.error(new Error('stale'));
  assert.equal(controller.state.status, 'idle');
  assert.equal(controller.state.index, 0);
});

test('replay interruption restores normal rate and duplicate play calls reuse the pending load', async () => {
  const { controller, tracks, requests } = setup();
  await Promise.all([controller.play(), controller.play(), controller.play()]);
  assert.equal(tracks.length, 1);
  await controller.replayParagraph();
  controller.moveParagraph(1);
  await tick();
  assert.equal(controller.state.index, 2);
  assert.equal(controller.state.rate, 2);
  assert.equal(controller.state.replay, null);
  assert.equal(requests.filter(request => request.text.startsWith('Another')).length, 1);
});

test('a 10,000-word answer plays every segment in source order through completion', async () => {
  const { controller, tracks, document } = setup({ source: longText });
  await controller.play();
  for (let index = 0; index < document.segments.length; index++) {
    assert.equal(controller.state.index, index);
    assert.equal(await tracks.at(-1).blob.text(), segmentSource(document, index));
    await finish(tracks);
  }
  assert.equal(tracks.length, document.segments.length);
  assert.equal(controller.state.status, 'ended');
  assert.equal(controller.state.position, 1);
});

test('quarter-step extreme speed changes reuse active audio and both slow replays restore 4×', async () => {
  const { controller, tracks, requests } = setup();
  await controller.play();
  const original = tracks[0];
  original.events.progress(0.4);
  for (const speed of [3.25, 3.5, 3.75, 4]) {
    controller.setRate(speed);
    assert.equal(original.rate, speed);
    assert.equal(controller.state.position, 0.4);
    assert.equal(tracks.length, 1);
  }
  await controller.replaySentence();
  assert.equal(tracks.at(-1).rate, 1.5);
  await finish(tracks);
  assert.equal(tracks.at(-1).rate, 4);
  await controller.replayParagraph();
  assert.equal(tracks.at(-1).rate, 1.5);
  await finish(tracks);
  assert.equal(tracks.at(-1).rate, 1.5);
  await finish(tracks);
  assert.equal(tracks.at(-1).rate, 4);
  assert.equal(requests.filter(request => request.text.startsWith('One')).length, 1);
  assert.equal(requests.filter(request => request.text.startsWith('Two')).length, 1);
});

test('adaptive lookahead recovers from exhaustion and aborts work after a distant seek or stop', async () => {
  const pending = new Map();
  const { controller, tracks, requests } = setup({
    source: 'One sentence. Two sentences. Three sentences. Four sentences. Five sentences. Six sentences. Seven sentences.',
    synthesize: request => request.text.startsWith('One') ? Promise.resolve(new Blob([request.text])) :
      new Promise(resolve => pending.set(request.text.trim(), resolve)),
  });
  await controller.play();
  await tick();
  assert.equal(requests.length, 2, '2× starts with one upcoming request');
  tracks[0].events.duration(0.1);
  controller.setRate(4);
  await tick();
  assert.equal(requests.length, 3, 'the shorter clip and higher rate increase lookahead with bounded concurrency');
  await finish(tracks);
  assert.equal(controller.state.status, 'loading');
  assert.equal(controller.state.index, 1);
  pending.get('Two sentences.')(new Blob(['Two sentences.']));
  await tick();
  assert.equal(controller.state.status, 'playing');
  assert.equal(await tracks.at(-1).blob.text(), 'Two sentences.');
  controller.seekSentence(6);
  await tick();
  assert.equal(requests.find(request => request.text.startsWith('Three')).signal.aborted, true);
  assert.equal(requests.at(-1).text, 'Seven sentences.');
  controller.stop();
  assert.equal(requests.at(-1).signal.aborted, true);
});

test('paid lookahead stays opt-in and a prefetched rejection never dispatches a hidden retry', async () => {
  const disabled = setup({ provider: { preload: false, retry: false } });
  disabled.controller.setRate(4);
  await disabled.controller.play();
  await tick();
  assert.equal(disabled.requests.length, 1);
  const enabled = setup({ provider: { preload: true, retry: false },
    synthesize: async ({ text }) => {
      if (text.startsWith('Two')) throw new Error('Check provider usage');
      return new Blob([text]);
    },
  });
  enabled.controller.setRate(4);
  await enabled.controller.play();
  await tick();
  assert.equal(enabled.requests.length, 2);
  await finish(enabled.tracks);
  assert.equal(enabled.controller.state.status, 'error');
  assert.equal(enabled.controller.state.index, 1);
  assert.equal(enabled.requests.length, 2);
  await enabled.controller.play();
  assert.equal(enabled.requests.length, 3);
});

test('a 10,000-word answer plays every segment at 4×', async () => {
  const { controller, tracks, requests, document } = setup({ source: longText });
  controller.setRate(4);
  await controller.play();
  for (let index = 0; index < document.segments.length; index++) {
    assert.equal(controller.state.index, index);
    assert.equal(tracks.at(-1).rate, 4);
    assert.equal(await tracks.at(-1).blob.text(), segmentSource(document, index));
    await finish(tracks);
  }
  assert.equal(controller.state.status, 'ended');
  assert.equal(requests.length, new Set(document.segments.map((_, index) => segmentSource(document, index))).size);
});
