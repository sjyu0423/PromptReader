import assert from 'node:assert/strict';
import test from 'node:test';
import { browserSpeechMedia, browserSpeechText, browserVoiceList, chooseBrowserVoice } from '../extension/browser-speech.js';
import { PlaybackController } from '../public/core/playback.js';
import { segmentText } from '../public/core/segmentation.js';

const local = { voiceURI: 'system', name: 'Native voice', lang: 'en-US', localService: true };
const network = { voiceURI: 'network', name: 'Network voice', lang: 'fr-FR', localService: false };
const localId = 'local:["system","en-US"]';
const networkId = 'network:["network","fr-FR"]';
const Utterance = class { constructor(text) { this.text = text; } };

function fakeSynthesis(voices = [local, network]) {
  const mock = new EventTarget();
  mock.voices = voices;
  mock.queue = [];
  mock.getVoices = () => mock.voices;
  mock.speak = utterance => {
    assert.equal(mock.queue.length, 0);
    mock.queue.push(utterance);
    utterance.onstart();
  };
  mock.cancel = () => mock.queue.pop()?.onerror();
  return mock;
}

test('voice discovery handles a delayed inventory and an empty list', async () => {
  const synthesis = fakeSynthesis([]);
  const waiting = browserVoiceList(synthesis, 50);
  synthesis.voices = [local, network];
  synthesis.dispatchEvent(new Event('voiceschanged'));
  assert.deepEqual((await waiting).map(({ id }) => id), [localId, networkId]);
  assert.deepEqual(await browserVoiceList(fakeSynthesis([]), 1), []);
});

test('the default is local, even if a network voice is the default advertised by Chrome', async () => {
  const voices = await browserVoiceList(fakeSynthesis([{ ...network, default: true }, local]));
  assert.equal(chooseBrowserVoice(voices, '', true, 'fr-FR'), localId);
  assert.equal(chooseBrowserVoice(voices, networkId, false, 'fr-FR'), localId);
  assert.equal(chooseBrowserVoice(voices, networkId, true, 'en-US'), networkId);
  assert.equal(chooseBrowserVoice(voices.slice(0, 1), '', true), '');
});

test('permission is checked at speak time and revocation cannot fall through to an implicit voice', async () => {
  let allowed = false;
  const synthesis = fakeSynthesis();
  const media = browserSpeechMedia(() => allowed, { synthesis, Utterance });
  const track = media.load({ text: 'Private text.', voice: networkId }, {});
  await assert.rejects(track.play(), /Allow network browser voices/);
  assert.deepEqual(synthesis.queue, []);
  allowed = true;
  await track.play();
  assert.equal(synthesis.queue[0].voice, network);
  track.pause();
  allowed = false;
  await assert.rejects(track.play(), /Allow network browser voices/);
  synthesis.voices = [];
  await assert.rejects(track.play(), /unavailable/);
});

test('speed changes and resume restart the same sentence and discard stale events', async () => {
  const synthesis = fakeSynthesis();
  let ended = 0;
  const media = browserSpeechMedia(() => false, { synthesis, Utterance });
  const track = media.load({ text: 'Read this.', voice: localId }, {
    ended() { ended++; }, error: error => assert.fail(error.message),
  });
  await track.play();
  const old = synthesis.queue[0];
  track.setRate(4);
  old.onend();
  assert.equal(ended, 0);
  assert.equal(synthesis.queue[0].rate, 4);
  track.pause();
  await track.play();
  const resumed = synthesis.queue[0];
  assert.equal(resumed.text, old.text);
  synthesis.queue.pop().onend();
  track.dispose();
  assert.equal(ended, 1);
});

test('a missing start event fails the sentence without using a boundary event or cache', async () => {
  const synthesis = fakeSynthesis();
  synthesis.speak = utterance => synthesis.queue.push(utterance);
  const media = browserSpeechMedia(() => false, { synthesis, Utterance, startTimeout: 5 });
  const track = media.load({ text: 'Read this.', voice: localId }, { error() {} });
  await assert.rejects(track.play(), /did not start/);
  assert.deepEqual(synthesis.queue, []);
  assert.equal(browserSpeechText.provider.preload, false);
  assert.deepEqual(await browserSpeechText.get(segmentText('One. Two.'), 0, localId), { text: 'One.', voice: localId });
});

test('a long browser-speech session plays every segment without prefetch or boundaries', async () => {
  const synthesis = fakeSynthesis();
  const controller = new PlaybackController({
    media: browserSpeechMedia(() => false, { synthesis, Utterance }),
    generation: browserSpeechText,
  });
  const text = Array.from({ length: 1000 }, (_, index) => `Sentence number ${index} is read.`).join('\n\n');
  controller.setDocument(segmentText(text), localId);
  controller.setRate(4);
  await controller.play();
  for (let index = 0; index < 1000; index++) {
    assert.equal(controller.state.index, index);
    const utterance = synthesis.queue.pop();
    assert.equal(utterance.text, `Sentence number ${index} is read.`);
    assert.equal(utterance.rate, 4);
    utterance.onend();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(controller.state.status, 'ended');
  assert.deepEqual(synthesis.queue, []);
});
