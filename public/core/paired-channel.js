const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export const CHANNEL_TYPE = 'application/octet-stream';
export const CHANNEL_WINDOW_MS = 30_000;
export const MAX_CHANNEL_RESPONSE = 6 * 1024 * 1024 + 28;

export const encodeJson = value => encoder.encode(JSON.stringify(value));
export const decodeJson = bytes => JSON.parse(decoder.decode(bytes));
export function pairingKey(code) {
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('Invalid PromptReader pairing code.');
  const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), letter => letter.charCodeAt(0));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export const requestContext = (origin, path) => ['PromptReader/1', 'request', origin, path];
export function nonce(bytes) {
  return Array.from(bytes.subarray(0, 12), n => n.toString(16).padStart(2, '0')).join('');
}
export const responseContext = (context, requestNonce, status, cache) =>
  ['PromptReader/1', 'response', context[2], context[3], requestNonce, status, cache];

export async function seal(key, bytes, context) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encodeJson(context) }, key, bytes);
  const result = new Uint8Array(iv.length + encrypted.byteLength);
  result.set(iv);
  result.set(new Uint8Array(encrypted), iv.length);
  return result;
}
export async function open(key, packet, context) {
  if (packet.byteLength < 28) throw new Error('Incomplete protected message.');
  return new Uint8Array(await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: packet.subarray(0, 12), additionalData: encodeJson(context),
  }, key, packet.subarray(12)));
}

export async function readBounded(body, max) {
  const chunks = [];
  let total = 0;
  const reader = body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > max) {
        await reader.cancel();
        throw new RangeError('Response exceeds the size limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
