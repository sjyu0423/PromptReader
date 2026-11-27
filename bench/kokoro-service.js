import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AudioGeneration } from '../public/core/generation.js';
import { PlaybackController } from '../public/core/playback.js';
import { segmentText } from '../public/core/segmentation.js';
import { KOKORO } from '../public/core/voices.js';
import { KokoroProvider } from '../server/kokoro.js';
import { MacOSProvider, wavDuration } from '../server/macos-provider.js';
import { SpeechService } from '../server/speech-service.js';
import snippets from './snippets.json' with { type: 'json' };

const exec = promisify(execFile);
const round = value => Number(value.toFixed(3));
const sum = values => values.reduce((total, value) => total + value, 0);
const quantiles = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return { median: round(sorted[Math.ceil(values.length * 0.5) - 1]),
    p95: round(sorted[Math.ceil(values.length * 0.95) - 1]) };
};
const document = segmentText(snippets.join('\n\n'));
const signal = () => new AbortController().signal;
const mac = new MacOSProvider();
const kokoro = new KokoroProvider();
const macVoice = (await mac.listVoices()).find(voice => voice.id.startsWith('Samantha'))?.id;
if (!macVoice) throw new Error('Install the Samantha macOS voice for this comparison.');
const directory = await mkdtemp(join(tmpdir(), 'promptreader-kokoro-benchmark-'));

async function measure(provider, voice) {
  const start = performance.now();
  await provider.listVoices();
  const preparationMs = performance.now() - start;
  const latencies = [];
  const sourceSeconds = [];
  for (const text of [...snippets, ...snippets]) {
    const began = performance.now();
    const wav = await provider.synthesize({ text, voice, signal: signal() });
    latencies.push(performance.now() - began);
    sourceSeconds.push(wavDuration(wav));
  }
  return {
    voice,
    preparationMs: Math.round(preparationMs),
    firstSynthesisMs: Math.round(latencies[0]),
    coldTimeToFirstAudioMs: Math.round(preparationMs + latencies[0]),
    warmSynthesisMs: quantiles(latencies.slice(1)),
    medianSourceSeconds: quantiles(sourceSeconds).median,
    sourceSecondsPerSynthesisSecond: round(sum(sourceSeconds.slice(1)) / (sum(latencies.slice(1)) / 1000)),
    synthesisTimeOverPlaybackTime: Object.fromEntries([1, 2, 3, 4].map(rate => [rate,
      quantiles(latencies.slice(1).map((latency, i) => latency * rate / (1000 * sourceSeconds[i + 1])))])),
  };
}

async function buffering(provider, voice, rate) {
  const gaps = [];
  let firstMs, boundary;
  const started = performance.now();
  const generation = new AudioGeneration({
    id: 'benchmark',
    async synthesize(request) {
      return new Blob([await provider.synthesize(request)]);
    },
  });
  await new Promise((resolve, reject) => {
    const media = {
      load(blob, events) {
        let timer;
        return {
          setRate() {},
          async play() {
            const duration = wavDuration(Buffer.from(await blob.arrayBuffer()));
            const now = performance.now();
            if (boundary === undefined) firstMs = now - started;
            else gaps.push(now - boundary);
            events.duration(duration);
            timer = setTimeout(() => {
              boundary = performance.now();
              events.ended();
            }, duration * 1000 / rate);
          },
          dispose() { clearTimeout(timer); },
        };
      },
    };
    const controller = new PlaybackController({ generation, media, onChange(state) {
      if (state.status === 'ended') resolve();
      if (state.status === 'error') reject(new Error(state.error));
    } });
    controller.setDocument(document, voice);
    controller.setRate(rate);
    controller.play();
  });
  if (gaps.length !== document.segments.length - 1) throw new Error('Buffer benchmark missed a segment.');
  return { rate, firstMs: Math.round(firstMs), gapsOver20Ms: gaps.filter(gap => gap > 20).length,
    transitions: gaps.length, delayMs: quantiles(gaps), totalDelayMs: round(sum(gaps)) };
}

async function cache() {
  const service = new SpeechService(mac, { kokoro, directory });
  const request = { provider: KOKORO, text: snippets[0], voice: 'af_heart' };
  const first = await service.synthesize(request, signal(), () => []);
  if (first.cache !== 'miss') throw new Error('Cache benchmark needs a fresh directory.');
  const times = [];
  for (let i = 0; i < 50; i++) {
    const start = performance.now();
    const result = await service.synthesize({ ...request, rate: 4 }, signal(), () => []);
    if (result.cache !== 'hit' || !result.wav.equals(first.wav)) throw new Error('Kokoro audio was not reused.');
    times.push(performance.now() - start);
  }
  return { samples: times.length, bytes: first.wav.length, delayMs: quantiles(times) };
}

try {
  const native = await measure(mac, macVoice);
  const neural = await measure(kokoro, 'af_heart');
  const input = join(directory, 'memory.txt');
  await writeFile(input, snippets[0]);
  const { stderr } = await exec('/usr/bin/time', ['-l', '/usr/bin/say', '-v', macVoice, '-r', '180',
    '--file-format=WAVE', '--data-format=LEI16@22050', '-f', input, '-o', join(directory, 'memory.wav')]);
  const rss = /([0-9]+)\s+maximum resident set size/.exec(stderr)?.[1];
  native.sayPeakMiB = rss ? round(Number(rss) / 2 ** 20) : null;
  neural.workerPeakMiB = kokoro.peakMiB;
  native.buffering = [];
  neural.buffering = [];
  for (const rate of [2, 4]) {
    native.buffering.push(await buffering(mac, macVoice, rate));
    neural.buffering.push(await buffering(kokoro, 'af_heart', rate));
  }
  console.log(JSON.stringify({ inputsPerTimingRun: snippets.length * 2, native, kokoro: neural, diskCache: await cache() }, null, 2));
  const target = process.argv[2];
  if (target) {
    await mkdir(target, { recursive: true });
    const text = 'Dr. Rivera measured 3.14 volts. The API returned HTTP 503. In C++, check the response and retry the request.';
    await writeFile(join(target, 'sample.txt'), `${text}\n`);
    await writeFile(join(target, 'samantha.wav'), await mac.synthesize({ text, voice: macVoice, signal: signal() }));
    for (const voice of ['af_heart', 'af_bella', 'am_fenrir', 'bf_emma']) {
      await writeFile(join(target, `${voice}.wav`), await kokoro.synthesize({ text, voice, signal: signal() }));
    }
  }
} finally {
  kokoro.close();
  await rm(directory, { recursive: true, force: true });
}
