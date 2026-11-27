import { AudioGeneration } from './core/generation.js';
import { browserAudio } from './core/browser-audio.js';
import { localKokoro, localProvider } from './core/local-provider.js';
import { PlaybackController } from './core/playback.js';
import { PLAYBACK_RATES, loadPreferences, savePreferences, toggleBrainRot } from './core/preferences.js';
import { segmentSource, segmentText, timelineSegments } from './core/segmentation.js';
import { KOKORO, PREVIEW_TEXT, voicePreferenceKey } from './core/voices.js';

const byId = id => document.getElementById(id);
const source = byId('source');
const provider = byId('provider');
const voice = byId('voice');
const voiceSearch = byId('voice-search');
const favorite = byId('voice-favorite');
const preview = byId('voice-preview');
const rate = byId('rate');
const theme = byId('theme');
const brainRot = byId('brain-rot');
const play = byId('play');
const stop = byId('stop');
const reader = byId('reader');
const error = byId('error');
const reload = byId('reload');
const status = byId('status');
const previousSentence = byId('previous-sentence');
const nextSentence = byId('next-sentence');
const previousParagraph = byId('previous-paragraph');
const nextParagraph = byId('next-paragraph');
const replaySentence = byId('replay-sentence');
const replayParagraph = byId('replay-paragraph');

const preferences = { brainRotPreviousRate: null, ...loadPreferences(window.localStorage) };
theme.value = preferences.theme ?? 'dark';
document.documentElement.dataset.theme = theme.value;
theme.addEventListener('change', () => {
  preferences.theme = theme.value;
  document.documentElement.dataset.theme = theme.value;
  savePreferences(window.localStorage, preferences);
});
let currentDocument;
let timelineModel;
let highlighted = -1;
let renderedSegments = [];
let voiceError = '';
let textError = '';
let voicesReady = false;
let voiceInventory = [];
let voiceRevision = 0;
let previewTrack;
let previewRevision = 0;
const generation = new AudioGeneration(localProvider);
const controller = new PlaybackController({
  generation,
  media: browserAudio,
  onChange: render,
});
const timeline = promptReaderTimeline.create(document, (index, offset) => {
  stopPreview();
  return controller.seekTimeline(index, offset);
});
const time = document.createElement('span');
time.className = 'timeline-time';
time.title = 'Estimated elapsed and total time at normal speed';
byId('timeline').append(time, timeline.element);

for (const speed of PLAYBACK_RATES) rate.add(new Option(`${speed}×`, speed));
const presets = new Map();
for (const speed of [1, 1.5, 2, 3, 4]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = `${speed}×`;
  button.addEventListener('click', () => setRate(speed));
  presets.set(speed, button);
  byId('speed-presets').append(button);
}
function applySpeed() {
  rate.value = preferences.rate;
  for (const [speed, button] of presets) button.setAttribute('aria-pressed', String(speed === preferences.rate));
  const previous = preferences.brainRotPreviousRate;
  brainRot.setAttribute('aria-pressed', String(previous !== null));
  brainRot.title = previous === null ? 'Brain Rot Mode (4×)' : `Return to ${previous}×`;
  controller.setRate(preferences.rate);
  previewTrack?.setRate(preferences.rate);
}
applySpeed();

function render(state) {
  const active = ['playing', 'loading'].includes(state.status);
  const hasText = Boolean(source.value.trim());
  play.disabled = !voicesReady || !hasText;
  play.querySelector('span').textContent = active ? 'Pause' : { paused: 'Resume', error: 'Retry', ended: 'Play again' }[state.status] ?? 'Play';
  byId('play-shape').setAttribute('d', active ? 'M9 5.5v13m6-13v13' : 'M8 5.5 19 12 8 18.5z');
  stop.disabled = !state.count || state.status === 'idle';
  previousSentence.disabled = !state.count || state.index === 0;
  nextSentence.disabled = !state.count || state.index === state.count - 1;
  previousParagraph.disabled = !state.count || state.paragraph === 0;
  nextParagraph.disabled = !state.count || state.paragraph === state.paragraphCount - 1;
  replaySentence.disabled = replayParagraph.disabled = !state.count || !voicesReady;
  const voiceState = voicesReady ? provider.value === KOKORO ? 'Kokoro model ready · offline' : 'Ready'
    : voiceError ? 'Voice service unavailable' : provider.value === KOKORO ? 'Checking installation and loading the Kokoro model…' : 'Loading voices…';
  const label = state.count && voicesReady
    ? `${{ loading: 'Buffering', error: 'Paused', ended: 'Complete' }[state.status] ?? state.status[0].toUpperCase() + state.status.slice(1)} · Segment ${state.index + 1}/${state.count} · Paragraph ${state.paragraph + 1}/${state.paragraphCount} · ${state.rate}×`
    : voiceState;
  if (status.textContent !== label) status.textContent = label;
  timeline.update(state, timelineModel, time);
  const message = state.error || textError || voiceError;
  if (error.textContent !== message) error.textContent = message;
  error.hidden = !message;
  if (state.count && highlighted !== state.index) {
    if (highlighted >= 0) {
      const oldMark = renderedSegments[highlighted];
      const span = document.createElement('span');
      span.textContent = oldMark.textContent;
      oldMark.replaceWith(span);
      renderedSegments[highlighted] = span;
    }
    const span = renderedSegments[state.index];
    const mark = document.createElement('mark');
    mark.textContent = span.textContent;
    span.replaceWith(mark);
    renderedSegments[state.index] = mark;
    highlighted = state.index;
    // Scroll just the reading pane so transport controls stay in view.
    const bounds = mark.getBoundingClientRect();
    const viewport = reader.getBoundingClientRect();
    if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) {
      reader.scrollTop += bounds.top - viewport.top;
    }
  }
}

function loadText() {
  try {
    currentDocument = segmentText(source.value);
  } catch (cause) {
    textError = cause.message;
    render(controller.state);
    return false;
  }
  const view = document.createDocumentFragment();
  renderedSegments = currentDocument.segments.map((_, index) => {
    const span = document.createElement('span');
    span.textContent = segmentSource(currentDocument, index);
    view.append(span);
    return span;
  });
  reader.replaceChildren(view);
  highlighted = -1;
  timelineModel = { text: currentDocument.text, segments: timelineSegments(currentDocument) };
  controller.setDocument(currentDocument, voice.value);
  return true;
}

function displayVoices(selected) {
  const kokoro = provider.value === KOKORO;
  const favorites = kokoro ? preferences.kokoroFavorites ?? [] : [];
  const query = kokoro ? voiceSearch.value.trim().toLocaleLowerCase() : '';
  const visible = voiceInventory.filter(item => item.id === selected || !query ||
    `${item.name} ${item.language} ${item.description}`.toLocaleLowerCase().includes(query));
  visible.sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)));
  voice.replaceChildren(...visible.map(item => new Option(
    `${favorites.includes(item.id) ? '★ ' : ''}${item.name ?? item.id} · ${item.language}`, item.id)));
  voice.value = selected;
  const starred = favorites.includes(selected);
  favorite.textContent = starred ? '★' : '☆';
  favorite.setAttribute('aria-pressed', String(starred));
  voice.disabled = favorite.disabled = preview.disabled = !selected;
}

function stopPreview() {
  previewRevision++;
  previewTrack?.dispose();
  previewTrack = undefined;
  preview.textContent = 'Preview voice';
}

async function loadVoices() {
  const ticket = ++voiceRevision;
  const backend = generation.provider;
  voiceError = '';
  reload.hidden = true;
  render(controller.state);
  try {
    const voices = await backend.listVoices();
    if (ticket !== voiceRevision) return;
    if (!voices.length) throw new Error('No voices were listed.');
    voiceInventory = voices;
    const preferred = preferences[voicePreferenceKey(backend.id)];
    const selected = voices.find(item => item.id === preferred) ??
      voices.find(item => backend === localKokoro ? item.id === 'af_heart' : item.id.startsWith('Samantha')) ?? voices[0];
    displayVoices(selected.id);
    controller.setVoice(selected.id);
    voicesReady = true;
  } catch (cause) {
    if (ticket !== voiceRevision) return;
    voiceError = cause.message;
    reload.hidden = false;
  }
  render(controller.state);
}

function selectProvider() {
  controller.pause();
  stopPreview();
  controller.discardBuffer();
  generation.provider = provider.value === KOKORO ? localKokoro : localProvider;
  controller.setVoice(undefined);
  voicesReady = false;
  voiceInventory = [];
  voiceSearch.value = '';
  voiceSearch.hidden = favorite.hidden = preview.hidden = provider.value !== KOKORO;
  displayVoices('');
  loadVoices();
}

source.addEventListener('input', () => {
  stopPreview();
  currentDocument = undefined;
  timelineModel = undefined;
  textError = '';
  highlighted = -1;
  renderedSegments = [];
  reader.replaceChildren();
  controller.setDocument(undefined, voice.value);
});
voice.addEventListener('change', () => {
  stopPreview();
  preferences[voicePreferenceKey(provider.value)] = voice.value;
  savePreferences(window.localStorage, preferences);
  controller.setVoice(voice.value);
  displayVoices(voice.value);
});
provider.addEventListener('change', () => {
  preferences.provider = provider.value;
  savePreferences(window.localStorage, preferences);
  selectProvider();
});
voiceSearch.addEventListener('input', () => displayVoices(voice.value));
favorite.addEventListener('click', () => {
  const id = voice.value;
  const favorites = preferences.kokoroFavorites ?? [];
  preferences.kokoroFavorites = favorites.includes(id) ? favorites.filter(item => item !== id) : [...favorites, id];
  savePreferences(window.localStorage, preferences);
  displayVoices(id);
});
preview.addEventListener('click', async () => {
  const alreadyPreviewing = preview.textContent === 'Stop preview';
  stopPreview();
  controller.discardBuffer();
  if (alreadyPreviewing) return;
  controller.pause();
  preview.textContent = 'Stop preview';
  const ticket = previewRevision;
  try {
    const blob = await generation.get(segmentText(PREVIEW_TEXT), 0, voice.value);
    if (ticket !== previewRevision) return;
    previewTrack = browserAudio.load(blob, { ended: stopPreview, progress() {}, error: stopPreview });
    previewTrack.setRate(preferences.rate);
    await previewTrack.play();
  } catch (cause) {
    if (ticket !== previewRevision) return;
    stopPreview();
    voiceError = cause.message;
    render(controller.state);
  }
});
function setRate(value) {
  preferences.rate = value;
  preferences.brainRotPreviousRate = null;
  savePreferences(window.localStorage, preferences);
  applySpeed();
}
rate.addEventListener('change', () => setRate(Number(rate.value)));
brainRot.addEventListener('click', () => {
  Object.assign(preferences, toggleBrainRot(preferences));
  savePreferences(window.localStorage, preferences);
  applySpeed();
});
play.addEventListener('click', () => {
  stopPreview();
  if (!currentDocument && !loadText()) return;
  if (['playing', 'loading'].includes(controller.state.status)) controller.pause();
  else controller.play();
});
stop.addEventListener('click', () => { stopPreview(); controller.stop(); });
previousSentence.addEventListener('click', () => controller.moveSentence(-1));
nextSentence.addEventListener('click', () => controller.moveSentence(1));
previousParagraph.addEventListener('click', () => controller.moveParagraph(-1));
nextParagraph.addEventListener('click', () => controller.moveParagraph(1));
replaySentence.addEventListener('click', () => controller.replaySentence());
replayParagraph.addEventListener('click', () => controller.replayParagraph());
reload.addEventListener('click', loadVoices);
provider.value = preferences.provider ?? localProvider.id;
selectProvider();
