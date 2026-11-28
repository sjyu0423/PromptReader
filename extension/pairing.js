import { CHANNEL_TYPE, MAX_CHANNEL_RESPONSE, decodeJson, encodeJson, nonce, open, pairingKey, readBounded,
  requestContext, responseContext, seal } from '../public/core/paired-channel.js';

const PAIRING_DB = 'promptreader-local-pairing';
const KEY_SLOT = 'key';
export const PAIRING_REQUIRED = 'Pair the updated local speech service from PromptReader Settings → Local service pairing.';
let dbPromise;

function database() {
  return dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(PAIRING_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('credentials');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Cannot access PromptReader pairing storage.'));
  });
}
async function keySlot(operation, value) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('credentials', operation === 'get' ? 'readonly' : 'readwrite');
    const store = transaction.objectStore('credentials');
    const request = operation === 'put' ? store.put(value, KEY_SLOT) : store[operation](KEY_SLOT);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(new Error('Cannot access PromptReader pairing storage.'));
  });
}

export const savedPairingKey = () => keySlot('get');
export const storePairingKey = key => keySlot('put', key);
export const forgetPairing = () => keySlot('delete');
export { pairingKey };

export async function protectedRequest(base, origin, key, path, body, signal, instance) {
  const route = '/api/extension/' + path;
  const context = requestContext(origin, route);
  const packet = await seal(key, encodeJson({ time: Date.now(), instance, body: body ?? {} }), context);
  const response = await fetch(base + route, {
    method: 'POST', headers: { 'Content-Type': CHANNEL_TYPE }, body: packet, credentials: 'omit',
    cache: 'no-store', redirect: 'error', signal,
    // Browsers set Origin themselves. Node's test client supplies the same explicit origin.
    ...(typeof chrome === 'undefined' && { headers: { 'Content-Type': CHANNEL_TYPE, Origin: origin } }),
  });
  if (response.headers.get('content-type') !== CHANNEL_TYPE || !response.body) {
    await response.body?.cancel();
    throw new PairingError();
  }
  const cache = response.headers.get('x-promptreader-cache') ?? '';
  let content;
  try {
    content = await open(key, await readBounded(response.body, MAX_CHANNEL_RESPONSE),
      responseContext(context, nonce(packet), response.status, cache));
    if (!response.ok || !['synthesize', 'speech/audio'].includes(path)) decodeJson(content);
  } catch {
    throw new PairingError();
  }
  return new Response(content, { status: response.status, headers: {
    'Content-Type': response.ok && ['synthesize', 'speech/audio'].includes(path) ? 'audio/wav' : 'application/json',
    ...(cache && { 'X-PromptReader-Cache': cache }),
  } });
}

export async function authenticateService(base, origin, key, signal) {
  const response = await protectedRequest(base, origin, key, 'pair', {}, signal);
  const { instance } = await response.json();
  if (!response.ok || !/^[a-f0-9]{32}$/.test(instance)) throw new PairingError();
  return instance;
}

export async function pairedRequest(base, origin, key, path, body, signal) {
  const instance = await authenticateService(base, origin, key, signal);
  return protectedRequest(base, origin, key, path, body, signal, instance);
}

export class PairingError extends Error {
  constructor() {
    super('Could not authenticate the local speech service. Check that it is running and pair it again from Settings.');
  }
}
