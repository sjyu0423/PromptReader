export const MAX_INPUT_LENGTH = 1_000_000;

export function ingestText(source) {
  if (typeof source !== 'string') throw new TypeError('Text must be a string.');
  if (source.length > MAX_INPUT_LENGTH) throw new Error('Text exceeds 1 million characters.');
  if (!source.trim()) throw new Error('Enter some text to read.');
  return source;
}
