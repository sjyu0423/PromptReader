import { performance } from 'node:perf_hooks';
import { platform, arch, totalmem } from 'node:os';
import { AudioCache } from '../public/core/cache.js';
import { segmentText } from '../public/core/segmentation.js';
import { MacOSProvider, wavDuration } from '../server/macos-provider.js';
import { longText } from './fixtures.js';
import snippets from './snippets.json' with { type: 'json' };

function quantiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return Object.fromEntries([['median', 0.5], ['p95', 0.95]].map(([name, share]) => [
    name, Number(sorted[Math.ceil(values.length * share) - 1].toFixed(4)),
  ]));
}

const segmentationTimes = [];
for (let index = 0; index < 55; index++) {
  const start = performance.now();
  const document = segmentText(longText);
  if (index >= 5) segmentationTimes.push(performance.now() - start);
  if (document.segments.length !== 1000) throw new Error('Unexpected benchmark fixture segmentation.');
}
const cache = new AudioCache();
await cache.get('voice/text', () => new Blob([Buffer.alloc(128 * 1024)]));
const cacheTimes = [];
for (let index = 0; index < 10_000; index++) {
  const start = performance.now();
  await cache.get('voice/text', () => { throw new Error('Unexpected cache miss.'); });
  cacheTimes.push((performance.now() - start) * 1000);
}
const report = {
  environment: { platform: platform(), arch: arch(), ramGiB: totalmem() / 2 ** 30, node: process.version },
  segment10kWordsMs: quantiles(segmentationTimes),
  cacheHitMicroseconds: quantiles(cacheTimes),
};
if (!process.argv.includes('--core-only')) {
  const provider = new MacOSProvider();
  const voice = (await provider.listVoices()).find(item => item.id.startsWith('Samantha'));
  if (!voice) throw new Error('The benchmark requires Samantha.');
  const times = [];
  const durations = [];
  for (const text of [...snippets, ...snippets, ...snippets]) {
    const start = performance.now();
    const wav = await provider.synthesize({ text, voice: voice.id });
    times.push(performance.now() - start);
    durations.push(wavDuration(wav));
  }
  report.macos = {
    voice: voice.id, sampleCount: times.length, firstMs: Math.round(times[0]),
    generationMsAfterFirst: quantiles(times.slice(1)),
    sourceAudioSeconds: quantiles(durations),
    generationOverPlaybackAt2x: quantiles(times.slice(1).map((ms, index) => ms / 1000 / (durations[index + 1] / 2))),
    generationOverPlaybackAt4x: quantiles(times.slice(1).map((ms, index) => ms / 1000 / (durations[index + 1] / 4))),
    sourceSecondsPerSynthesisSecond: Number((durations.reduce((sum, value) => sum + value, 0) /
      (times.reduce((sum, value) => sum + value, 0) / 1000)).toFixed(2)),
  };
}
report.nodePeakRssMiB = Number((process.resourceUsage().maxRSS / 1024).toFixed(1));
console.log(JSON.stringify(report, null, 2));
