async function checked(response) {
  if (response.ok) return response;
  const details = await response.json().catch(() => ({}));
  throw new Error(details.error || `Local voice service returned HTTP ${response.status}.`);
}

export const localProvider = {
  id: 'macos-say-wav-v1',
  async listVoices() {
    return (await checked(await fetch('/api/voices', { signal: AbortSignal.timeout(15_000) }))).json();
  },
  async synthesize({ text, voice, signal }) {
    return (await checked(await fetch('/api/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
    }))).blob();
  },
};
import { KOKORO } from './voices.js';


async function kokoroRequest(action, payload = {}, signal = AbortSignal.timeout(15000)) {
  return checked(await fetch(`/api/speech/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, provider: KOKORO }),
    signal,
  }));
}

export const localKokoro = {
  id: KOKORO,
  async listVoices() {
    return (await kokoroRequest('voices')).json();
  },
  async synthesize({ text, voice, signal }) {
    return (await kokoroRequest('audio', { text, voice }, AbortSignal.any([signal, AbortSignal.timeout(35000)]))).blob();
  },
  invalidate({ text, voice }) {
    return kokoroRequest('invalidate', { text, voice });
  },
};
