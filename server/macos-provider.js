import { speechText } from '../public/core/speech-text.js';
export { speechText } from '../public/core/speech-text.js';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { readPrivateFile } from './paths.js';
import { MAX_SEGMENT_LENGTH } from '../public/core/segmentation.js';

const exec = promisify(execFile);
const SAY = '/usr/bin/say';
const BASE_RATE = 180;

export function parseVoices(stdout) {
  return stdout.split(/\r?\n/).flatMap(line => {
    const match = /^(.+?)\s+([\w-]+)\s+#/.exec(line);
    return match ? [{ id: match[1].trim(), language: match[2] }] : [];
  });
}

export function wavDuration(wav) {
  if (wav.length < 12 || wav.toString('ascii', 0, 4) !== 'RIFF' ||
      wav.toString('ascii', 8, 12) !== 'WAVE') return 0;
  let bytesPerSecond = 0;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const type = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (offset + 8 + size > wav.length) return 0;
    if (type === 'fmt ' && size >= 16) bytesPerSecond = wav.readUInt32LE(offset + 16);
    if (type === 'data') return bytesPerSecond ? size / bytesPerSecond : 0;
    offset += 8 + size + (size % 2);
  }
  return 0;
}

export class MacOSProvider {
  constructor({ workspace = tmpdir() } = {}) {
    this.workspace = workspace;
  }

  async listVoices() {
    const { stdout } = await exec(SAY, ['-v', '?'], { timeout: 10_000 });
    return parseVoices(stdout);
  }

  async synthesize({ text, voice, signal }) {
    if (typeof text !== 'string' || !text.trim() || text.trim().length > MAX_SEGMENT_LENGTH) {
      throw new Error(`A speech segment must contain 1–${MAX_SEGMENT_LENGTH} characters.`);
    }
    const dir = await mkdtemp(join(this.workspace, 'promptreader-'));
    try {
      const input = join(dir, 'source.txt');
      const output = join(dir, 'speech.wav');
      await writeFile(input, speechText(text), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await exec(SAY, ['-v', voice, '-r', String(BASE_RATE), '--file-format=WAVE',
        '--data-format=LEI16@22050', '-f', input, '-o', output],
      { timeout: 25_000, signal });
      const wav = await readPrivateFile(output, 5 * 1024 * 1024);
      if (!wavDuration(wav)) throw new Error('macOS returned a WAV with no samples. Try another voice.');
      return wav;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
