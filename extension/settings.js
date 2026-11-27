import { BROWSER, ELEVEN, KOKORO, MACOS, DEFAULT_MODEL, MODELS, modelId, providerId, voicePreferenceKey, VOICE_SETTINGS, voiceSettings } from '../public/core/voices.js';
import { autoReadEnabled } from './auto-read-settings.js';
import { providerFor } from './extension-provider.js';
import { DEFAULT_RATE, PLAYBACK_RATES, REPLAY_RATE, playbackRate, previousBrainRotRate, toggleBrainRot } from '../public/core/preferences.js';

export const DEFAULT_SHORTCUTS = {
  toggle: 'Space',
  replaySentence: 'ArrowLeft',
  replayParagraph: 'ArrowUp',
  nextSentence: 'ArrowRight',
  nextParagraph: 'ArrowDown',
  latest: 'KeyR',
  brainRot: 'KeyB',
};

export const SHORTCUT_LABELS = {
  toggle: 'Play or pause',
  replaySentence: 'Replay sentence',
  replayParagraph: 'Replay paragraph',
  nextSentence: 'Next sentence',
  nextParagraph: 'Next paragraph',
  latest: 'Read latest response, open YouTube player, or read the main article',
  brainRot: 'Toggle Brain Rot Mode (4×)',
};

export const SHORTCUT_KEYS = ['Space', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown',
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', char => `Key${char}`),
  ...Array.from('0123456789', char => `Digit${char}`)];
const corners = new Set(['bottom-right', 'bottom-left', 'top-left', 'top-right']);
export function youtubePreferences(value) {
  return {
    autoOpen: value?.autoOpen !== false,
    rememberRate: value?.rememberRate !== false,
    rememberCorner: value?.rememberCorner !== false,
    defaultMode: value?.defaultMode === 'transcriptReader' ? 'transcriptReader' : 'originalVideo',
  };
}

export function youtubePlaybackSettings(settings, temporarySpeed) {
  if (settings.youtube.rememberRate) return settings;
  const rate = playbackRate(temporarySpeed?.rate ?? 1);
  return { ...settings, rate, brainRotPreviousRate: previousBrainRotRate(rate, temporarySpeed?.brainRotPreviousRate) };
}

const defaults = { provider: BROWSER, browserVoice: '', browserNetwork: false, voice: '', kokoroVoice: '', elevenVoice: '', model: DEFAULT_MODEL, voiceSettingsByModel: {},
  favorites: {}, autoScroll: false, preloadPaid: false, rate: DEFAULT_RATE, brainRotPreviousRate: null,
  replayRate: REPLAY_RATE, minimized: false,
  corner: 'bottom-right', theme: 'dark', shortcuts: DEFAULT_SHORTCUTS, autoReadByProvider: {}, youtube: {} };

export async function getSettings() {
  const stored = await chrome.storage.local.get(defaults);
  const provider = providerFor(stored.provider === BROWSER ? BROWSER : providerId(stored.provider));
  const model = modelId(stored.model);
  const rate = playbackRate(stored.rate);
  const browserVoice = typeof stored.browserVoice === 'string' ? stored.browserVoice : '';
  const allowAuto = provider.id !== BROWSER || !browserVoice.startsWith('network:');
  return { ...stored, youtube: youtubePreferences(stored.youtube), provider: provider.id,
    browserVoice, browserNetwork: stored.browserNetwork === true,
    voice: provider.id === BROWSER ? browserVoice : stored[voicePreferenceKey(provider.id)],
    model, models: Object.fromEntries(Object.entries(MODELS)
      .map(([id, name]) => [id, name.replace(/^Eleven /, '')])), voiceSettings: voiceSettings(model, stored.voiceSettingsByModel?.[model] ?? VOICE_SETTINGS),
    rate, rates: PLAYBACK_RATES, brainRotPreviousRate: previousBrainRotRate(rate, stored.brainRotPreviousRate), replayRate: REPLAY_RATE,
    autoRead: allowAuto && autoReadEnabled(provider, stored.autoReadByProvider),
    providerId: provider.id,
    autoReadDefault: allowAuto && autoReadEnabled(provider),
    corner: corners.has(stored.corner) ? stored.corner : defaults.corner,
    theme: ['dark', 'light', 'auto'].includes(stored.theme) ? stored.theme : defaults.theme,
    shortcuts: { ...DEFAULT_SHORTCUTS, ...stored.shortcuts } };
}

export function preferencePatch(name, value, settings) {
  if (name === 'provider' && [BROWSER, MACOS, KOKORO, ELEVEN].includes(value)) return { provider: value };
  if (name === 'browserNetwork' && settings.provider === BROWSER && typeof value === 'boolean') return { browserNetwork: value };
  if (name === 'model') return { model: modelId(value) };
  if (name === 'voiceSettings' && settings.provider === ELEVEN) {
    return { voiceSettingsByModel: { ...settings.voiceSettingsByModel, [settings.model]: voiceSettings(settings.model, value) } };
  }
  if (name === 'rate') return { rate: playbackRate(value), brainRotPreviousRate: null };
  if (name === 'brainRot') return toggleBrainRot(settings);
  if (name === 'theme' && ['dark', 'light', 'auto'].includes(value)) return { theme: value };
  if (name === 'voice' && typeof value === 'string' && value.length > 0 && value.length <= (settings.provider === BROWSER ? 512 : 128)) {
    return { [voicePreferenceKey(settings.provider)]: value };
  }
  if (['autoScroll', 'preloadPaid'].includes(name) && typeof value === 'boolean') return { [name]: value };
  if (name === 'favorite' && typeof value === 'string' && value.length > 0 && value.length <= (settings.provider === BROWSER ? 512 : 128)) {
    const favorites = settings.favorites ?? {};
    const list = favorites[settings.provider] ?? [];
    return { favorites: { ...favorites,
      [settings.provider]: list.includes(value) ? list.filter(id => id !== value) : [...list, value].slice(-200) } };
  }
  throw new Error('Invalid reader preference.');
}
