import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { AudioGeneration } from '../public/core/generation.js';
import { PlaybackController } from '../public/core/playback.js';
import { segmentText } from '../public/core/segmentation.js';
import { KOKORO } from '../public/core/voices.js';
import { kokoroPaths } from '../server/kokoro-paths.js';
import { wavDuration } from '../server/macos-provider.js';
import { longText } from './fixtures.js';

const exec = promisify(execFile);
const round = value => Number(value.toFixed(2));
const directory = await mkdtemp(join(tmpdir(), 'promptreader-reliability-'));
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: new URL('../', import.meta.url), env: { ...process.env, PORT: '0', PROMPTREADER_ENABLE_ELEVENLABS: '0',
    PROMPTREADER_KOKORO_IDLE_SECONDS: '8', PROMPTREADER_DATA_DIR: directory,
    PROMPTREADER_KOKORO_DIR: kokoroPaths().directory }, stdio: ['ignore', 'pipe', 'inherit'],
});
const exited = once(child, 'exit');
const output = createInterface({ input: child.stdout });

async function snapshot() {
  const { stdout } = await exec('/bin/ps', ['-ax', '-o', 'pid=,ppid=,rss=,time=']);
  const processes = stdout.trim().split('\n').map(line => {
    const [pid, parent, kib, clock] = line.trim().split(/\s+/);
    const cpuSeconds = clock.split(':').reduce((sum, value) => sum * 60 + Number(value), 0);
    return { pid: Number(pid), parent: Number(parent), miB: Number(kib) / 1024, cpuSeconds };
  });
  return { server: processes.find(item => item.pid === child.pid), worker: processes.find(item => item.parent === child.pid) };
}

async function idleSample() {
  const before = await snapshot();
  const began = performance.now();
  await wait(3000);
  const after = await snapshot();
  const sample = (start, end) => end && start ? {
    rssMiB: round(end.miB), cpuPercentOfOneCore: round((end.cpuSeconds - start.cpuSeconds) * 100000 / (performance.now() - began)),
  } : null;
  return { server: sample(before.server, after.server), worker: sample(before.worker, after.worker) };
}

async function extended(wav) {
  const source = segmentText(longText);
  const text = source.segments.map(({ start, end }, index) =>
    source.text.slice(start, end).replace(/\p{L}+/u, word => `${word}${index + 1}`)).join('');
  const document = segmentText(text);
  const duration = wavDuration(wav);
  let played = 0;
  let syntheses = 0;
  let failure;
  let finish;
  const generation = new AudioGeneration({ id: 'local-wav-fixture', async synthesize() {
    syntheses++;
    return new Blob([wav]);
  } });
  const controller = new PlaybackController({ generation, media: { load(_audio, events) {
    let end;
    return { setRate(rate) { assert.equal(rate, 4); }, async play() {
      played++;
      end = setImmediate(events.ended);
    }, dispose() { clearImmediate(end); } };
  } }, onChange(state) {
    if (state.status === 'ended') finish();
    if (state.status === 'error') failure(new Error(state.error));
  } });
  controller.setRate(4);
  const rounds = [];
  for (let roundIndex = 0; roundIndex < 6; roundIndex++) {
    controller.setDocument(document, 'fixture');
    const started = performance.now();
    await new Promise((resolve, reject) => { finish = resolve; failure = reject; controller.play(); });
    controller.setDocument(undefined, 'fixture');
    await new Promise(resolve => setImmediate(resolve));
    global.gc?.();
    const { heapUsed, rss } = process.memoryUsage();
    rounds.push({ ms: round(performance.now() - started), heapMiB: round(heapUsed / 2 ** 20), rssMiB: round(rss / 2 ** 20) });
  }
  assert.equal(played, 6 * document.segments.length);
  return { rate: 4, wordsPerRound: text.trim().split(/\s+/).length, clipsPlayed: played, mockClock: true,
    secondsOfSourceAudio: round(played * duration), syntheses, rounds };
}

try {
  const [line] = await Promise.race([once(output, 'line'), exited.then(() => { throw new Error('Speech service exited before startup.'); })]);
  const origin = /http:\/\/127\.0\.0\.1:\d+/.exec(line)?.[0];
  assert.ok(origin);
  const post = async (route, input = {}) => {
    const response = await fetch(`${origin}/api/speech/${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(await response.text());
    return response;
  };
  const cold = await idleSample();
  assert.equal(cold.worker, null);
  const began = performance.now();
  await (await post('voices', { provider: KOKORO })).json();
  const warmupMs = round(performance.now() - began);
  const sample = async text => Buffer.from(await (await post('audio', { provider: KOKORO, voice: 'af_heart', text })).arrayBuffer());
  const audio = await sample('A short local audio sample for a silent reliability benchmark.');
  const warm = await idleSample();
  assert.ok(warm.worker);
  await wait(5500);
  const unloaded = await idleSample();
  assert.equal(unloaded.worker, null);
  const retry = performance.now();
  await sample('This uncached sentence loads the model again.');
  const reloadMs = round(performance.now() - retry);
  console.log(JSON.stringify({ sampleSeconds: 3, idleSeconds: 8, cold, warm, unloaded, warmupMs, reloadMs,
    extended: await extended(audio) }, null, 2));
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  await exited;
  await rm(directory, { recursive: true, force: true });
}
