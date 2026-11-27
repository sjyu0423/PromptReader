import { createHash } from 'node:crypto';
import manifest from '../manifest.json' with { type: 'json' };

// Chrome maps the first 128 bits of the public-key hash from hexadecimal digits to a–p.
const hex = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32);
export const extensionId = Array.from(hex, digit => 'abcdefghijklmnop'[parseInt(digit, 16)]).join('');
export const extensionOrigin = `chrome-extension://${extensionId}`;
