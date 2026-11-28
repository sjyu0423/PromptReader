import { BROWSER, ELEVEN, KOKORO, MACOS } from '../public/core/voices.js';

import { retryConnection } from './recovery.js';
import { authenticateService, PairingError, PAIRING_REQUIRED, pairedRequest, savedPairingKey } from './pairing.js';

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

export class VoiceConnectionError extends Error {
  constructor(message, { kind = 'offline', cause } = {}) {
    super(message, { cause });
    this.kind = kind;
  }
}

const origin = () => 'chrome-extension://' + chrome.runtime.id;
export async function testLocalPairing(key) {
  await authenticateService(SERVICE, origin(), key, AbortSignal.timeout(5000));
}

async function request(path, signal, payload) {
  const key = await savedPairingKey();
  if (!key) throw new VoiceConnectionError(PAIRING_REQUIRED, { kind: 'incompatible' });
  let response;
  try {
    response = await pairedRequest(SERVICE, origin(), key, path, payload, signal);
  } catch (error) {
    if (signal.aborted && signal.reason?.name === 'AbortError') throw error;
    if (error instanceof PairingError) throw new VoiceConnectionError(error.message, { kind: 'incompatible' });
    const billing = path === 'speech/audio' && payload?.provider === ELEVEN
      ? ' If the request reached ElevenLabs, billing may be unknown. Check usage before retrying.' : '';
    throw new VoiceConnectionError(`Cannot reach the local voice service. ${START_SERVICE}${billing}`, { cause: error });
  }
  if (response.ok) return response;
  const details = await response.json().catch(() => ({}));
  if (response.status === 404 || response.status === 403 && (!path.startsWith('speech/') || path === 'speech/kokoro-status')) {
    const reason = response.status === 403
      ? 'The local service rejected this extension. Load PromptReader from the same source folder and restart the service.'
      : 'The local service does not have the extension API. Restart it from the updated repository.';
    throw new VoiceConnectionError(`${reason} ${START_SERVICE}`, { kind: 'incompatible' });
  }
  const error = new Error(details.error || `Local voice service returned HTTP ${response.status}.`);
  error.status = response.status;
  error.providerError = details.providerError;
  throw error;
}

async function voices(path, payload, signal) {
  const timeout = AbortSignal.timeout(path === 'voices' ? 2500 : 15000);
  const response = await request(path, signal ? AbortSignal.any([signal, timeout]) : timeout, payload);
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
  listVoices: (_refresh, signal) => voices('voices', undefined, signal),
};

export const elevenProvider = {
  id: ELEVEN, billing: 'paid',
  listVoices: (refresh = false) => voices('speech/voices', { provider: ELEVEN, refresh }),
};

const kokoroProvider = {
  id: KOKORO, billing: 'local',
  listVoices: (_refresh, signal) => voices('speech/voices', { provider: KOKORO }, signal),
};

const browserProvider = { id: BROWSER, billing: 'local' };

export function providerFor(id) {
  if (id === BROWSER) return browserProvider;
  if (id === KOKORO) return kokoroProvider;
  return id === ELEVEN ? elevenProvider : extensionProvider;
}

export async function kokoroStatus(signal) {
  const timeout = AbortSignal.timeout(1800);
  const response = await request('speech/kokoro-status', signal ? AbortSignal.any([signal, timeout]) : timeout);
  const status = await response.json().catch(() => null);
  if (!['installed', 'missing', 'loading', 'ready', 'error', 'unavailable'].includes(status?.state)) {
    throw new VoiceConnectionError('The service did not return PromptReader model status. Restart it from the updated source folder.', { kind: 'incompatible' });
  }
  return status;
}

export function connectedVoices(provider, { refresh = false, signal } = {}) {
  if (provider === ELEVEN) return elevenProvider.listVoices(refresh);
  return retryConnection(async () => {
    if (provider === KOKORO) {
      const status = await kokoroStatus(signal);
      if (['missing', 'unavailable'].includes(status.state)) {
        throw new VoiceConnectionError('Kokoro is not installed. Open Provider status for setup, or choose Browser TTS.',
          { kind: 'model-unavailable' });
      }
    }
    try {
      return await providerFor(provider).listVoices(refresh, signal);
    } catch (error) {
      if (provider === KOKORO && error.status === 503) {
        const status = await kokoroStatus(signal);
        if (['error', 'missing'].includes(status.state)) {
          throw new VoiceConnectionError(status.message || 'Kokoro could not load. Verify the model or choose Browser TTS.',
            { kind: 'model-unavailable' });
        }
      }
      throw error;
    }
  }, signal);
}

export async function inspectLocalService(signal) {
  try {
    // This existing origin-checked endpoint inspects installation files without loading the model.
    const kokoro = await retryConnection(() => kokoroStatus(signal), signal);
    return { connection: 'connected', kokoro };
  } catch (error) {
    return { connection: error.kind ?? 'incompatible', error: error.message };
  }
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
