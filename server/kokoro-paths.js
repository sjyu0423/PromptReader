import { join, resolve } from 'node:path';
import { dataDirectory } from './paths.js';

export const KOKORO_ASSETS = [
  ['kokoro-v1.0.fp16.onnx', 'model.onnx', 'f3a290d384fbb27966d462905c71a46cef9e5fd00516b40df32a0b4afe77ac96'],
  ['voices-v1.0.bin', 'voices.bin', 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d'],
];

export function kokoroPaths(directory = process.env.PROMPTREADER_KOKORO_DIR ||
    join(dataDirectory(), 'kokoro')) {
  directory = resolve(directory);
  return { directory, python: join(directory, 'venv', 'bin', 'python'),
    model: join(directory, KOKORO_ASSETS[0][1]), voices: join(directory, KOKORO_ASSETS[1][1]) };
}
