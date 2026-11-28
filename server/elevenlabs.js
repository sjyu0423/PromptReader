import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decodeJson, readBounded } from '../public/core/paired-channel.js';
import { MODELS } from '../public/core/voices.js';

const exec = promisify(execFile);
const BASE_URL = 'https://api.elevenlabs.io';
const MAX_AUDIO = 5 * 1024 * 1024;
const PUBLIC_ERROR_CODES = new Set([
  'invalid_request', 'internal_error', 'voice_not_found', 'model_not_found', 'validation_error',
  'rate_limit_error', 'rate_limit_exceeded', 'concurrent_limit_exceeded', 'too_many_concurrent_requests', 'system_busy',
  'unusual_activity', 'unusual_activity_detected', 'detected_unusual_activity', 'free_tier_disabled',
  'paid_plan_required', 'subscription_required', 'feature_not_available', 'payment_required',
  'quota_exceeded', 'insufficient_credits', 'credit_limit_exceeded', 'invalid_api_key', 'missing_api_key',
  'authentication_error', 'invalid_credentials', 'missing_permissions', 'insufficient_permissions', 'permission_denied',
  'voice_access_denied', 'model_access_denied', 'authorization_error',
]);
async function upstreamJson(response, max) {
  return response.body ? decodeJson(await readBounded(response.body, max)) : undefined;
}
const VOICE_CATEGORIES = new Set(['premade', 'cloned', 'generated', 'professional', 'high_quality', 'famous']);
const PAID_TIERS = new Set(['go', 'starter', 'creator', 'pro', 'scale', 'business', 'enterprise']);
// ElevenLabs lists these Infinity replacements by ID in “What are Default voices?”.
// List Voices does not expose a documented Infinity flag.
const INFINITY_REPLACEMENTS = new Set([
  'gOupLcAkjEnguROwi4oS', 'OZ0L6eISlOejga3XjDFt', 'WQP7cQUF5aAS6Axh5yaa', 'jSuBIjxMKhqIfb0wCK1F',
  '6WwXjDDEMyNmFG95zycZ', 'fs2OqxduwXgp9foh2xjK', 'dvbL7qkNGZY1IqPGZAjM', '10NkTYmU7tSz3Kkl3Lex',
  'ktkP7Nsj67dw2zcplQYt', 'BFd5oBc2DDna33pSi4Gf', 'QtY3JBOUKEB5xzrRfOKc', '7QN34D2r3hCNwbOYIeK0',
  'g7LVvkPWALzPxOQbF6OE', 'l7kNoIfnJKPg7779LI2t', 'AaOhDHYJ1XLZk74lXhdE', '8dEUmyPMdDdK91vboYih',
  'fnYMz3F5gMEDGMWcH1ex', '22N9cF8z0o7y23njdyaY', 'FrS6cKLB1wg4WYgPa9GW',
]);
export const KEYCHAIN_SERVICE = 'PromptReader ElevenLabs';
export const KEYCHAIN_ACCOUNT = 'api-key';

export class SpeechError extends Error {
  constructor(status, message, { uncertain = false, credits, providerError } = {}) {
    super(message);
    this.status = status;
    this.uncertain = uncertain;
    this.credits = credits;
    this.providerError = providerError;
  }
}

export async function keychainKey() {
  try {
    const { stdout } = await exec('/usr/bin/security', [
      'find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w',
    ], { timeout: 8000, maxBuffer: 8192 });
    const key = stdout.trim();
    if (key && /^[\x21-\x7e]{8,512}$/.test(key)) return key;
  } catch {
    // Never surface child-process output or errors that may contain secret material.
  }
  throw new SpeechError(401, 'Add or unlock the PromptReader ElevenLabs key in macOS Keychain. See the README.');
}

function sanitizeDetail(value, key, input) {
  if (typeof value !== 'string') return '';
  const echoedInput = input?.length >= 8 || value === input ? input : undefined;
  for (const secret of [key, encodeURIComponent(key), echoedInput].filter(Boolean)) {
    value = value.replaceAll(secret, '[redacted]');
  }
  return value
    .replace(/\b(?:bearer\s+|(?:xi-api-key|api[_ -]?key|authorization)\s*['"]?\s*[:=]\s*['"]?(?:bearer\s+)?)[^\s'",;}]+/gi, '[redacted]')
    .replace(/\bsk_[a-z0-9_-]+/gi, '[redacted]')
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 500);
}

function classifyVoice(voice) {
  const category = VOICE_CATEGORIES.has(voice.category) ? voice.category : 'unknown';
  const infinity = INFINITY_REPLACEMENTS.has(voice.voice_id) || INFINITY_REPLACEMENTS.has(voice.sharing?.original_voice_id);
  const library = infinity ? 'infinity' :
    voice.is_bookmarked === true || (voice.is_owner !== true &&
      voice.sharing?.original_voice_id && voice.sharing?.public_owner_id) ? 'community' : undefined;
  const tiers = voice.available_for_tiers;
  const paidOnly = Array.isArray(tiers) && tiers.length > 0 && tiers.every(tier => PAID_TIERS.has(tier));
  const candidate = category === 'premade' || (category === 'generated' && voice.is_owner === true);
  return { category, library, freeApi: library || paidOnly ? 'restricted' : candidate ? 'candidate' : 'unknown' };
}

function fromResponse(status, data, key, body) {
  const detail = data?.detail ?? data?.error ?? data;
  const identifier = value => {
    const safe = sanitizeDetail(value, key);
    return PUBLIC_ERROR_CODES.has(safe) ? safe : undefined;
  };
  const code = identifier(detail?.code ?? data?.code);
  const legacyCode = identifier(detail?.status ?? data?.status);
  const type = identifier(detail?.type ?? data?.type);
  const message = sanitizeDetail(typeof detail === 'string' ? detail : Array.isArray(detail)
    ? detail.slice(0, 3).filter(item => typeof item?.msg === 'string').map(item => item.msg).join('; ')
    : detail?.message ?? data?.message, key, body?.text);
  const has = (...values) => values.some(value => [code, legacyCode, type].includes(value));
  const providerError = {
    status, operation: body ? 'Synthesis' : 'Voice discovery', code: code ?? legacyCode, type,
    ...(legacyCode && code && legacyCode !== code && { legacyCode }),
  };
  const reject = (localStatus, summary, uncertain = false) =>
    new SpeechError(localStatus, summary, { uncertain, providerError });

  if (status >= 500) {
    return body
      ? reject(502, 'ElevenLabs could not complete the request. Billing is unknown. Check your usage before retrying.', true)
      : reject(502, 'ElevenLabs could not list voices. Wait, then select Check service.');
  }
  if (status === 429 || has('rate_limit_error', 'rate_limit_exceeded', 'concurrent_limit_exceeded', 'too_many_concurrent_requests', 'system_busy')) {
    return reject(429, 'ElevenLabs is rate limited. Wait before selecting Retry, or switch to macOS speech.');
  }
  if (has('unusual_activity', 'unusual_activity_detected', 'detected_unusual_activity', 'free_tier_disabled') ||
      /unusual activity|free[- ]tier (?:usage |access )?(?:is |has been )?disabled/i.test(message)) {
    return reject(403, 'ElevenLabs restricted free-tier access. Check your account for a restriction notice or select macOS speech.');
  }
  if (has('paid_plan_required', 'subscription_required', 'feature_not_available') ||
      /free (?:tier )?users? (?:cannot|can.t) use (?:voice )?library voices|not available (?:for|to) free (?:tier )?users|(?:requires?|only available (?:on|with)) a paid (?:plan|subscription)/i.test(message)) {
    return reject(403, 'ElevenLabs restricted this selection on your plan. Try a Free API candidate in the voice selector or select macOS speech.');
  }
  if (has('quota_exceeded', 'insufficient_credits', 'credit_limit_exceeded')) {
    return reject(402, 'ElevenLabs reports insufficient credits. Check the account balance and API key credit cap, or select macOS speech.');
  }
  const authentication = has('invalid_api_key', 'missing_api_key', 'authentication_error', 'invalid_credentials');
  if (has('missing_permissions', 'insufficient_permissions', 'permission_denied', 'voice_access_denied', 'model_access_denied') ||
      !authentication && (status === 403 || has('authorization_error'))) {
    return reject(403, 'ElevenLabs denied access. Check Text to Speech and Voices read permissions, and whether your key can use this voice and model.');
  }
  if (authentication || status === 401) {
    return reject(401, 'ElevenLabs rejected the key. Check that the PromptReader Keychain item holds a valid, enabled key.');
  }
  if (status === 402 || has('payment_required')) {
    return reject(402, 'ElevenLabs returned Payment Required. Check Diagnostics and your credit limits. On the free plan try a Free API candidate or select macOS speech.');
  }
  return reject(422, 'ElevenLabs rejected this request. Check Diagnostics and verify the selected voice, model, and settings.');
}

async function readPCM(response, signal) {
  if (!response.body) throw new Error('Missing speech body.');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_AUDIO) throw new Error('Speech exceeded the local audio limit.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (size < 2 || size % 2) throw new Error('Incomplete PCM audio.');
  return Buffer.concat(chunks, size);
}

export function wavFromPCM(pcm) {
  const rate = 24000;
  let start = 0;
  let end = pcm.length;
  // Trim at most 250 ms of digital silence on each end and preserve a short margin.
  const limit = Math.min(rate / 2, pcm.length);
  while (start < limit && pcm.readInt16LE(start) === 0) start += 2;
  while (end > Math.max(start, pcm.length - limit) && pcm.readInt16LE(end - 2) === 0) end -= 2;
  if (start >= end || !pcm.some(byte => byte !== 0)) throw new Error('ElevenLabs returned silent audio.');
  const data = pcm.subarray(Math.max(0, start - 960), Math.min(pcm.length, end + 1920));
  const wav = Buffer.alloc(44 + data.length);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(data.length, 40);
  data.copy(wav, 44);
  return wav;
}

export class ElevenLabsProvider {
  constructor({ fetchImpl = fetch, getKey = keychainKey } = {}) {
    this.fetch = fetchImpl;
    this.getKey = getKey;
  }

  async #request(path, key, { signal, body } = {}) {
    let response;
    try {
      response = await this.fetch(new URL(path, BASE_URL), {
        method: body ? 'POST' : 'GET',
        headers: { 'xi-api-key': key, ...(body && { 'Content-Type': 'application/json' }) },
        body: body ? JSON.stringify(body) : undefined,
        signal,
        redirect: 'error',
      });
    } catch {
      throw new SpeechError(502, body
        ? 'ElevenLabs connection was interrupted. Billing is unknown. Check usage before selecting Retry.'
        : 'Cannot reach ElevenLabs. Check the network and select Check service.',
      { uncertain: Boolean(body) });
    }
    if (!response.ok) {
      const data = await upstreamJson(response, 16 * 1024).catch(() => undefined);
      throw fromResponse(response.status, data, key, body);
    }
    return response;
  }

  async listVoices(signal = AbortSignal.timeout(12000)) {
    const key = await this.getKey();
    const voices = new Map();
    const seen = new Set();
    let token;
    do {
      const query = new URLSearchParams({ page_size: '100', include_total_count: 'false', include_custom_rates: 'false' });
      if (token) query.set('next_page_token', token);
      const response = await this.#request(`/v2/voices?${query}`, key, { signal });
      const data = await upstreamJson(response, 2 * 1024 * 1024).catch(() => ({}));
      if (!Array.isArray(data.voices)) throw new SpeechError(502, 'ElevenLabs returned an invalid voice inventory.');
      for (const voice of data.voices) {
        if (typeof voice?.voice_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(voice.voice_id) || typeof voice.name !== 'string') continue;
        const redact = value => sanitizeDetail(value, key);
        if (voice.voice_id.includes(key)) continue;
        voices.set(voice.voice_id, { id: voice.voice_id, name: redact(voice.name).slice(0, 128),
          language: redact(voice.labels?.language).slice(0, 32), description: redact(voice.description).slice(0, 160),
          ...classifyVoice(voice) });
      }
      token = data.has_more ? data.next_page_token : null;
      if (data.has_more && (typeof token !== 'string' || !token || token.length > 1024 || seen.has(token) || seen.size >= 20)) throw new SpeechError(502, 'ElevenLabs voice pagination did not finish.');
      seen.add(token);
    } while (token);
    return [...voices.values()];
  }

  async synthesize({ text, voice, model, settings, signal }) {
    if (!Object.hasOwn(MODELS, model) || !/^[A-Za-z0-9_-]{1,128}$/.test(voice ?? '')) {
      throw new SpeechError(400, 'Select a supported ElevenLabs model and voice.');
    }
    const key = await this.getKey();
    signal.throwIfAborted();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(25000)]);
    const response = await this.#request(`/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=pcm_24000`, key, {
      signal: deadline, body: { text, model_id: model, voice_settings: settings },
    });
    const cost = response.headers.get('character-cost');
    const credits = cost && /^\d+(?:\.\d+)?$/.test(cost) ? Number(cost) : undefined;
    try {
      const contentType = response.headers.get('content-type') ?? '';
      if (/json|text\/|mpeg/.test(contentType)) throw new Error('Unexpected audio format.');
      return { wav: wavFromPCM(await readPCM(response, deadline)), credits };
    } catch {
      throw new SpeechError(502, 'ElevenLabs audio was incomplete or invalid. Check usage before retrying this sentence.',
        { credits, uncertain: true });
    }
  }
}
