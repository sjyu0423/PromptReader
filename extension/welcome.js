import { PLAYBACK_RATES } from '../public/core/preferences.js';

const voice = document.querySelector('#voice');
const speed = document.querySelector('#speed');
const preview = document.querySelector('#preview');
const feedback = document.querySelector('#setup-status');
const browser = document.querySelector('#browser-status');
const mac = document.querySelector('#mac-status');
const kokoro = document.querySelector('#kokoro-status');
const serviceMessage = document.querySelector('#service-message');
const offscreen = chrome.runtime.getURL('extension/offscreen.html');
const session = crypto.randomUUID();
let playing = false;
let voiceChanged = false;
let speedChanged = false;

async function send(type, details) {
  const result = await chrome.runtime.sendMessage({ target: 'setup', type, ...details });
  if (!result || result.error && !result.connection) throw new Error(result?.error || 'PromptReader is unavailable. Reopen this page from Settings.');
  return result;
}

async function refreshVoices() {
  const button = document.querySelector('#check-voices');
  button.disabled = true;
  browser.textContent = 'Checking voices…';
  try {
    const result = await send('welcome-voices');
    const selected = voiceChanged ? voice.value : result.voice;
    voice.replaceChildren(...result.voices.map(item => new Option(`${item.name} · ${item.language}`, item.id)));
    if (!result.voices.length) voice.add(new Option('No local voices available', ''));
    if (result.voices.some(item => item.id === selected)) voice.value = selected;
    preview.disabled = voice.disabled = !result.voices.length;
    if (!speedChanged) speed.value = result.settings.rate;
    speed.disabled = false;
    browser.textContent = result.voices.length ? `${result.voices.length} local / ${result.count} discovered` : 'No local voices';
    feedback.textContent = result.voices.length ? '' : 'Install a system voice, then refresh the voice list.';
  } catch (error) {
    browser.textContent = 'Voice check failed';
    feedback.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function checkService() {
  const button = document.querySelector('#check-service');
  button.disabled = true;
  mac.textContent = kokoro.textContent = 'Checking…';
  serviceMessage.textContent = '';
  try {
    const result = await send('welcome-service');
    mac.textContent = { connected: 'Service connected', offline: 'Service offline', incompatible: 'Service needs attention' }[result.connection];
    kokoro.textContent = {
      ready: 'Model ready', installed: 'Model installed', loading: 'Model loading',
      missing: 'Model or runtime missing', unavailable: 'Model unavailable', error: 'Model needs attention',
    }[result.kokoro?.state] ?? 'Model status unavailable';
    serviceMessage.textContent = result.error || result.kokoro?.message || '';
  } catch (error) {
    mac.textContent = 'Check failed';
    kokoro.textContent = 'Model status unavailable';
    serviceMessage.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function previewLabel(active) {
  playing = active;
  preview.textContent = active ? 'Stop preview' : 'Preview';
}

async function finish(outcome) {
  try {
    if (playing) await send('welcome-preview', { session, stop: true });
    await send('welcome-complete', { outcome, ...(voiceChanged && { voice: voice.value }), ...(speedChanged && { rate: speed.value }) });
    const tab = await chrome.tabs.getCurrent();
    if (tab?.id !== undefined) await chrome.tabs.remove(tab.id);
    else window.close();
  } catch (error) {
    feedback.textContent = error.message;
  }
}

for (const rate of PLAYBACK_RATES) speed.add(new Option(`${rate}×`, rate));
speed.value = '2';
voice.addEventListener('change', () => { voiceChanged = true; });
speed.addEventListener('change', () => { speedChanged = true; });
preview.addEventListener('click', async () => {
  const stop = playing;
  previewLabel(!stop);
  try {
    await send('welcome-preview', { session, stop, voice: voice.value, rate: speed.value });
  } catch (error) {
    previewLabel(false);
    feedback.textContent = error.message;
  }
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.url !== offscreen || message.type !== 'engine-state' || message.owner?.session !== session) return;
  if (message.replaced || message.connection === 'offline' || message.connection === 'no-voices') {
    previewLabel(false);
    feedback.textContent = message.connectionError ?? '';
  } else if (message.previewing || message.connection === 'connected') previewLabel(message.previewing);
});
document.querySelector('#check-voices').addEventListener('click', refreshVoices);
document.querySelector('#check-service').addEventListener('click', checkService);
document.querySelector('#complete').addEventListener('click', () => finish('completed'));
document.querySelector('#skip').addEventListener('click', () => finish('skipped'));
refreshVoices();
