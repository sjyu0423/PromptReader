import { createHash, createPublicKey } from 'node:crypto';
import manifest from '../manifest.json' with { type: 'json' };
import configuredStoreIdentity from './store-identity.json' with { type: 'json' };

export function idFromPublicKey(publicKey) {
  if (typeof publicKey !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(publicKey)) {
    throw new Error('Expected a base64 DER SubjectPublicKeyInfo public key.');
  }
  const der = Buffer.from(publicKey, 'base64');
  const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (key.export({ format: 'der', type: 'spki' }).toString('base64') !== publicKey) {
    throw new Error('Expected a canonical base64 extension public key.');
  }
  // Chrome maps the first 128 bits of the public-key hash from hexadecimal digits to a–p.
  const hex = createHash('sha256').update(der).digest('hex').slice(0, 32);
  return Array.from(hex, digit => 'abcdefghijklmnop'[parseInt(digit, 16)]).join('');
}

export function checkedStoreIdentity(config) {
  if (config === null) return null;
  if (!config || !/^[a-p]{32}$/.test(config.id) || idFromPublicKey(config.publicKey) !== config.id) {
    throw new Error('The Chrome Web Store public key does not match the configured item ID.');
  }
  return Object.freeze({ id: config.id, publicKey: config.publicKey });
}

export const extensionId = idFromPublicKey(manifest.key);
export const extensionOrigin = `chrome-extension://${extensionId}`;
export const storeIdentity = checkedStoreIdentity(configuredStoreIdentity);
const storeOrigin = storeIdentity ? `chrome-extension://${storeIdentity.id}` : undefined;
export const extensionOrigins = Object.freeze(storeOrigin && storeOrigin !== extensionOrigin
  ? [extensionOrigin, storeOrigin] : [extensionOrigin]);
