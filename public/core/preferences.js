import { KOKORO } from './voices.js';

export const DEFAULT_RATE = 2;
export const REPLAY_RATE = 1.5;
export const MAX_RATE = 4;
export const PLAYBACK_RATES = Array.from({ length: 14 }, (_, index) => (index + 3) / 4);
const KEY = 'promptreader.preferences.v1';

export function playbackRate(value) {
  const number = Number(value);
  return number >= 0.75 && number <= MAX_RATE ? Math.round(number * 4) / 4 : DEFAULT_RATE;
}

export function previousBrainRotRate(rate, previous) {
  return rate === MAX_RATE && typeof previous === 'number' && previous < MAX_RATE
    ? playbackRate(previous) : null;
}

export function toggleBrainRot({ rate, brainRotPreviousRate }) {
  return brainRotPreviousRate == null
    ? { rate: MAX_RATE, brainRotPreviousRate: rate < MAX_RATE ? rate : DEFAULT_RATE }
    : { rate: brainRotPreviousRate, brainRotPreviousRate: null };
}

export function loadPreferences(storage) {
  try {
    const value = JSON.parse(storage.getItem(KEY));
    const rate = playbackRate(value?.rate);
    const previous = previousBrainRotRate(rate, value?.brainRotPreviousRate);
    return { rate, ...(previous !== null && { brainRotPreviousRate: previous }),
      voice: typeof value?.voice === 'string' ? value.voice : '',
      ...(value?.provider === KOKORO && { provider: KOKORO }),
      ...(['dark', 'light', 'auto'].includes(value?.theme) && { theme: value.theme }),
      ...(typeof value?.kokoroVoice === 'string' && { kokoroVoice: value.kokoroVoice }),
      ...(Array.isArray(value?.kokoroFavorites) && { kokoroFavorites: value.kokoroFavorites.filter(id => typeof id === 'string').slice(-100) }),
    };
  } catch {
    return { rate: DEFAULT_RATE, voice: '' };
  }
}

export function savePreferences(storage, preferences) {
  try {
    storage.setItem(KEY, JSON.stringify(preferences));
  } catch {
    // Playback can continue when browser storage is unavailable.
  }
}
