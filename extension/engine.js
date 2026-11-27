import { AudioGeneration } from '../public/core/generation.js';
import { browserAudio } from '../public/core/browser-audio.js';
import { PlaybackController } from '../public/core/playback.js';
import { segmentSource, segmentText, timelineSegments } from '../public/core/segmentation.js';
import { premiumSpeechText } from '../public/core/speech-text.js';
import { playbackRate } from '../public/core/preferences.js';
import { BROWSER, ELEVEN, KOKORO, MACOS, PREVIEW_TEXT } from '../public/core/voices.js';
import { chooseVoice, connectedVoices, serviceAction, synthesisProvider, NO_VOICES, NO_KOKORO_VOICES, NO_ELEVEN_DEFAULT, START_SERVICE, VoiceConnectionError } from './extension-provider.js';

import { browserSpeechMedia, browserSpeechText, browserVoiceList, chooseBrowserVoice, NO_BROWSER_VOICES } from './browser-speech.js';

let owner;
let source;
let voices = [];
let connection = 'connecting';
let connectionError = '';
let synthesisError;
let voiceError;
let settings;
let voiceReady = false;
let pendingAction;
let revision = 0;
let previewRevision = 0;
let readiness;
let previewTrack;
let previewLoading = false;
let previewOnly = false;
let approved = false;
let needsApproval = false;
let estimate = 0;
let cacheResult = '';
let sentenceOccurrences = [];

const generation = new AudioGeneration(synthesisProvider({ provider: MACOS }));
const controller = new PlaybackController({ generation, media: browserAudio, onChange: emit });
const sample = segmentText(PREVIEW_TEXT);
const sentenceKey = text => text.trim().replace(/^\s*(?:#{1,6}|[-+*]|\d+[.)])\s+/, '').replace(/\s+/g, ' ');

function emit(state = controller.state) {
  if (!owner) return;
  const segment = source?.segments[state.index] ? segmentSource(source, state.index).trim() : '';
  chrome.runtime.sendMessage({
    type: 'engine-state', owner, state: previewOnly ? { ...state, count: 0 } : state,
    voices, connection, connectionError, synthesisError, voiceError, voice: settings.voice,
    provider: settings.provider, estimate, needsApproval, cacheResult, previewing: Boolean(previewTrack || previewLoading), previewOnly,
    awaitingPlayback: ['toggle', 'replaySentence', 'replayParagraph'].includes(pendingAction),
    segment, occurrence: sentenceOccurrences[state.index],
  }).catch(() => {});
}

function updateConnection(status, error = '') {
  connection = status;
  connectionError = error;
  emit();
}

function stopPreview() {
  previewRevision++;
  if (previewLoading) controller.discardBuffer();
  previewLoading = false;
  const previous = previewTrack;
  previewTrack = undefined;
  previous?.dispose();
}

function retire(replaced = false) {
  const previous = owner;
  owner = undefined;
  source = undefined;
  pendingAction = undefined;
  voiceReady = false;
  revision++;
  readiness?.abort();
  stopPreview();
  controller.setDocument(undefined, settings?.voice);
  if (replaced && previous) {
    chrome.runtime.sendMessage({ type: 'engine-state', owner: previous, replaced: true }).catch(() => {});
  }
}

function isCurrent(candidate) {
  return owner?.tabId === candidate.tabId && owner.session === candidate.session;
}

function resetSynthesis() {
  const seen = new Map();
  sentenceOccurrences = source.segments.map((_, index) => {
    const key = sentenceKey(segmentSource(source, index));
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return count;
  });
  cacheResult = '';
  synthesisError = voiceError = undefined;
  needsApproval = approved = false;
  estimate = 0;
  voiceReady = false;
  voices = [];
  const browser = settings.provider === BROWSER;
  controller.generation = browser ? browserSpeechText : generation;
  controller.media = browser ? browserSpeechMedia(() => settings.browserNetwork === true) : browserAudio;
  if (browser) return;
  const session = owner.session;
  const provider = synthesisProvider(settings, session, {
    approved: () => approved,
    onAudio(result) { cacheResult = result; },
  });
  generation.provider = {
    ...provider,
    async synthesize(request) {
      try {
        const audio = await provider.synthesize(request);
        if (connection !== 'connected' && !request.signal.aborted) updateConnection('connected');
        return audio;
      } catch (error) {
        if (!request.signal.aborted && generation.provider === this && owner?.session === session) {
          if (error.providerError) {
            synthesisError = error.providerError;
            emit();
          }
          if (error.status === 409) {
            needsApproval = true;
            emit();
          }
          if (error instanceof VoiceConnectionError) updateConnection(error.kind, error.message);
        }
        throw error;
      }
    },
  };
}

async function prepare(reconnect = false) {
  readiness?.abort();
  const attempt = readiness = new AbortController();
  const ticket = ++revision;
  updateConnection('connecting');
  try {
    const browser = settings.provider === BROWSER;
    const paid = settings.provider === ELEVEN;
    const characters = paid ? source.segments.slice(controller.state.index).reduce((sum, _, index) =>
      sum + premiumSpeechText(segmentSource(source, controller.state.index + index)).length, 0) : 0;
    const [available, quote] = await Promise.all([
      browser ? browserVoiceList() : connectedVoices(settings.provider, { signal: attempt.signal }),
      paid ? serviceAction('quote', { session: owner.session, characters }) : undefined,
    ]);
    if (ticket !== revision) return;
    voiceError = undefined;
    voices = available;
    const preferred = browser ? chooseBrowserVoice(voices, settings.voice, settings.browserNetwork) :
      chooseVoice(voices, settings.voice, settings.provider);
    if (!voices.length || (browser && !preferred)) {
      voiceReady = false;
      const empty = { [BROWSER]: NO_BROWSER_VOICES, [ELEVEN]: 'No voices available for this ElevenLabs key.', [KOKORO]: NO_KOKORO_VOICES };
      updateConnection('no-voices', empty[settings.provider] ?? NO_VOICES);
      return;
    }
    const missingVoice = browser && settings.voice && !voices.some(voice => voice.id === settings.voice);
    settings.voice = preferred;
    voiceReady = Boolean(settings.voice);
    estimate = quote?.estimatedCredits ?? 0;
    needsApproval = Boolean(quote?.confirmationRequired && !approved);
    if (!voiceReady) {
      pendingAction = undefined;
      updateConnection('connected', NO_ELEVEN_DEFAULT);
      return;
    }
    controller.setVoice(settings.voice);
    if (reconnect && controller.state.status === 'error') controller.seekTimeline(controller.state.index, 0);
    updateConnection('connected', missingVoice ? 'The saved browser voice is unavailable. A local voice is selected. You can choose another in the voice list.' : '');
    if (!needsApproval) runPending();
  } catch (error) {
    if (ticket !== revision) return;
    voiceError = error.providerError;
    updateConnection(error.kind ?? 'offline', settings.provider !== MACOS || error instanceof VoiceConnectionError
      ? error.message : `${error.message} ${START_SERVICE}`);
  }
}

function runPending(defaultAction) {
  const action = pendingAction ?? defaultAction;
  pendingAction = undefined;
  if (action) return act(action);
}

function persist(preference, value) {
  return chrome.runtime.sendMessage({ type: 'engine-preference', preference, value, provider: settings.provider }).then(result => {
    if (result?.error) throw new Error(result.error);
  });
}

async function preview() {
  if (!voiceReady) {
    pendingAction = 'preview';
    if (connection !== 'connecting') prepare();
    return;
  }
  if (previewTrack || previewLoading) { stopPreview(); emit(); return; }
  controller.pause();
  controller.discardBuffer();
  previewLoading = true;
  emit();
  const ticket = ++previewRevision;
  try {
    const audio = await controller.generation.get(sample, 0, settings.voice);
    if (ticket !== previewRevision) return;
    previewLoading = false;
    const finish = error => {
      if (ticket !== previewRevision) return;
      stopPreview();
      if (error) connectionError = error.message;
      emit();
    };
    previewTrack = controller.media.load(audio, { ended: finish, error: finish, progress() {} });
    previewTrack.setRate(settings.rate);
    emit();
    await previewTrack.play();
  } catch (error) {
    if (ticket !== previewRevision) return;
    stopPreview();
    connectionError = error.message;
    emit();
  }
}

function act(action, value) {
  const state = controller.state;
  const active = state.status === 'playing' || state.status === 'loading';
  if (action !== 'preview') stopPreview();
  if (needsApproval && ['toggle', 'retry', 'replaySentence', 'replayParagraph', 'preview'].includes(action)) {
    pendingAction = action;
    emit();
    return;
  }
  switch (action) {
    case 'approve':
      approved = true;
      needsApproval = false;
      emit();
      return runPending('toggle');
    case 'preview': return preview();
    case 'toggle':
      if (active) return controller.pause();
      if (connection !== 'connected' && state.status !== 'error') {
        if (connection === 'connecting') {
          pendingAction = pendingAction ? undefined : 'toggle';
          emit();
          return;
        }
        pendingAction = 'toggle';
        return prepare();
      }
      if (!voiceReady) return;
      return controller.play();
    case 'reconnect':
      if ([MACOS, KOKORO].includes(settings.provider) && connection !== 'connecting') {
        pendingAction = undefined;
        return prepare(true);
      }
      return;
    case 'retry':
      if (state.status === 'error') return controller.play();
      if (connection === 'connecting') return;
      pendingAction ??= 'toggle';
      return prepare();
    case 'stop':
      pendingAction = undefined;
      return controller.stop();
    case 'previousSentence': return controller.moveSentence(-1);
    case 'nextSentence': return controller.moveSentence(1);
    case 'previousParagraph': return controller.moveParagraph(-1);
    case 'nextParagraph': return controller.moveParagraph(1);
    case 'seek': return controller.seekTimeline(value.index, value.offset);
    case 'replaySentence':
    case 'replayParagraph':
      if (!voiceReady) {
        pendingAction = action;
        if (connection !== 'connecting') return prepare();
        return;
      }
      return controller[action]();
    case 'voice':
      if (voices.some(item => item.id === value && (!item.network || settings.browserNetwork === true))) {
        if (settings.provider === ELEVEN) {
          controller.pause();
          controller.discardBuffer();
        }
        settings.voice = value;
        voiceReady = true;
        controller.setVoice(value);
        updateConnection(connection, connection === 'connected' ? '' : connectionError);
        return persist('voice', value);
      }
  }
}

async function handle(message) {
  if (message.type === 'browser-voices') return { voices: await browserVoiceList() };
  if (message.type === 'browser-network-revoked') {
    if (owner && settings.provider === BROWSER && settings.browserNetwork) {
      controller.pause();
      stopPreview();
      settings.browserNetwork = false;
      pendingAction = undefined;
      prepare();
    }
    return { ok: true };
  }
  if (message.type === 'clear-cache') {
    stopPreview();
    controller.discardBuffer();
    generation.cache.clear();
    emit();
    return { ok: true };
  }
  if (message.type === 'drop-tab') {
    if (owner?.tabId === message.tabId) retire();
    return { ok: true };
  }
  if (message.type === 'open') {
    const document = segmentText(message.text);
    if (isCurrent(message.owner)) return { ok: true };
    retire(Boolean(owner));
    owner = message.owner;
    previewOnly = message.action === 'preview';
    settings = message.settings;
    source = document;
    connection = 'connecting';
    connectionError = '';
    resetSynthesis();
    controller.setDocument(source, settings.voice);
    controller.setRate(settings.rate);
    const offsetIndex = message.startOffset === undefined ? undefined :
      source.segments.findIndex(segment => segment.end > message.startOffset);
    if (message.action === 'seek') {
      controller.seekTimeline(offsetIndex ?? message.value.index, message.value.offset);
      pendingAction = message.resume ? 'toggle' : undefined;
    } else {
      const startIndex = offsetIndex ?? message.index;
      if (Number.isInteger(startIndex)) controller.seekSentence(startIndex);
      pendingAction = message.action === 'retry' ? 'toggle' : message.action;
    }
    prepare();
    return { ok: true, timeline: previewOnly ? undefined : timelineSegments(source) };
  }
  if (!isCurrent(message.owner)) return { missing: true };
  if (message.type === 'set-rate') {
    settings.rate = playbackRate(message.rate);
    controller.setRate(settings.rate);
    previewTrack?.setRate(settings.rate);
    return { ok: true };
  }
  if (message.type === 'reconfigure') {
    const { index } = controller.state;
    stopPreview();
    controller.stop();
    revision++;
    pendingAction = undefined;
    settings = message.settings;
    connection = 'connecting';
    connectionError = '';
    resetSynthesis();
    controller.setDocument(source, settings.voice);
    controller.setRate(settings.rate);
    controller.seekSentence(index);
    prepare();
    return { ok: true };
  }
  if (message.action === 'close') retire();
  else if (message.action === 'voice') await act(message.action, message.value);
  else act(message.action, message.value);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== 'engine' || sender.id !== chrome.runtime.id || sender.tab) return;
  handle(message).then(reply, error => reply({ error: error.message }));
  return true;
});
