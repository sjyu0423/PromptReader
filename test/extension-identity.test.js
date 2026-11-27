import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { checkedStoreIdentity, extensionId, extensionOrigin, extensionOrigins, idFromPublicKey, storeIdentity } from '../server/extension-origin.js';

test('only the development and source-pinned Store identity are allowlisted', () => {
  assert.equal(extensionOrigin, `chrome-extension://${extensionId}`);
  assert.deepEqual(extensionOrigins, [...new Set([extensionOrigin,
    ...(storeIdentity ? [`chrome-extension://${storeIdentity.id}`] : []),
  ])]);
  const { publicKey } = generateKeyPairSync('ed25519');
  const encoded = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const id = idFromPublicKey(encoded);
  assert.match(id, /^[a-p]{32}$/);
  assert.deepEqual(checkedStoreIdentity({ id, publicKey: encoded }), { id, publicKey: encoded });
  assert.throws(() => checkedStoreIdentity({ id: extensionId, publicKey: encoded }), /does not match/);
  assert.throws(() => checkedStoreIdentity({ id: '*', publicKey: encoded }), /does not match/);
  assert.throws(() => idFromPublicKey('-----BEGIN PRIVATE KEY-----'), /public key/);
  assert.equal(checkedStoreIdentity(null), null);
});
