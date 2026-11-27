import { ELEVEN, KOKORO, MACOS } from '../public/core/voices.js';

const SERVICE = 'http://127.0.0.1:4173';
export const START_SERVICE = 'From your PromptReader source folder, run npm run service -- start.';

export const NO_VOICES = 'No macOS voices were listed. Add a voice in System Settings → Accessibility → Read & Speak, then restart the local service.';
export const NO_ELEVEN_DEFAULT = 'Choose an ElevenLabs voice to play. For a new Free account, use a saved Voice Design voice or select macOS speech.';
export const NO_KOKORO_VOICES = 'Kokoro found no supported voices. Check the installed voice pack or select macOS speech.';
const GEORGE = 'JBFqnCBsd6RMkjVDRZzb';

export function chooseVoice(voices, preferred, provider) {
  if (voices.some(voice => voice.id === preferred)) return preferred;
  if (provider === ELEVEN) {
    const candidates = voices.filter(voice => voice.freeApi === 'candidate');
    return (candidates.find(voice => voice.category === 'generated') ??
      candidates.find(voice => voice.id === GEORGE) ?? candidates[0])?.id ?? '';
  }
  if (provider === KOKORO) return (voices.find(voice => voice.id === 'af_heart') ?? voices[0])?.id ?? '';
  return (voices.find(voice => voice.id.startsWith('Samantha')) ?? voices[0])?.id ?? '';
}

export class VoiceConnectionError extends Error {}

async function request(path, signal, payload) {
  let response;
  try {
    response = await fetch(`${SERVICE}/api/extension/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
      credentials: 'omit',
      redirect: 'error',
      signal,
    });
  } catch (error) {
    if (signal.aborted && signal.reason?.name === 'AbortError') throw error;
    const billing = path === 'speech/audio' && payload?.provider === ELEVEN
      ? ' If the request reached ElevenLabs, billing may be unknown. Check usage before retrying.' : '';
    throw new VoiceConnectionError(`Cannot reach the local voice service. ${START_SERVICE}${billing}`, { cause: error });
  }
  if (response.ok) return response;
  const details = await response.json().catch(() => ({}));
  if (response.status === 404 || response.status === 403 && !path.startsWith('speech/')) {
    const reason = response.status === 403
      ? 'The speech service rejected this extension. Reload PromptReader from the source folder and restart the service.'
      : 'The local service does not have the extension API. Restart it from the updated repository.';
    throw new VoiceConnectionError(`${reason} ${START_SERVICE}`);
  }
  const error = new Error(details.error || `Local voice service returned HTTP ${response.status}.`);
  error.status = response.status;
  error.providerError = details.providerError;
  throw error;
}

async function voices(path, payload) {
  const response = await request(path, AbortSignal.timeout(15000), payload);
  const result = await response.json().catch(() => null);
  if (!Array.isArray(result) || result.some(voice =>
    typeof voice?.id !== 'string' || !voice.id.trim() || typeof voice.language !== 'string')) {
    throw new Error(`The local service returned an invalid voice list. ${START_SERVICE}`);
  }
  return result;
}

export async function serviceAction(action, payload) {
  return (await request(`speech/${action}`, AbortSignal.timeout(12000), payload)).json();
}

export const extensionProvider = {
  id: MACOS, billing: 'local',
  listVoices: () => voices('voices'),
};

export const elevenProvider = {
  id: ELEVEN, billing: 'paid',
  listVoices: (refresh = false) => voices('speech/voices', { provider: ELEVEN, refresh }),
};

const kokoroProvider = {
  id: KOKORO, billing: 'local',
  listVoices: () => voices('speech/voices', { provider: KOKORO }),
};

export function providerFor(id) {
  if (id === KOKORO) return kokoroProvider;
  return id === ELEVEN ? elevenProvider : extensionProvider;
}

export function synthesisProvider(config, session, { approved, onAudio } = {}) {
  const provider = providerFor(config.provider);
  const paid = provider.id === ELEVEN;
  function payload(text, voice) {
    return { provider: provider.id, text: text.trim(), voice, session,
      ...(paid && { model: config.model, voiceSettings: config.voiceSettings, approved: approved?.() === true }) };
  }
  return {
    id: paid ? JSON.stringify([provider.id, config.model, config.voiceSettings]) : provider.id,
    retry: !paid,
    preload: !paid || config.preloadPaid,
    async synthesize({ text, voice, signal }) {
      const response = await request(provider.id === MACOS ? 'synthesize' : 'speech/audio',
        AbortSignal.any([signal, AbortSignal.timeout(35000)]), payload(text, voice));
      const audio = await response.blob();
      if (!signal.aborted) onAudio?.(response.headers.get('X-PromptReader-Cache') ?? 'memory or uncached');
      return audio;
    },
    invalidate({ text, voice }) {
      return serviceAction('invalidate', payload(text, voice));
    },
  };
}
