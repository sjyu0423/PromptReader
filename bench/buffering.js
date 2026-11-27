import { performance } from 'node:perf_hooks';
import { setTimeout as wait } from 'node:timers/promises';
import { AudioGeneration } from '../public/core/generation.js';
import { PlaybackController } from '../public/core/playback.js';
import { segmentText } from '../public/core/segmentation.js';
import { MacOSProvider, wavDuration } from '../server/macos-provider.js';

const snippets = [
  'Start here.', 'Keep moving.', 'Read each line.', 'Then wait.', 'Resume now.', 'Check the result.',
  'This is clear.', 'Make it count.', 'Listen closely.', 'Begin again.', 'Keep the pace.', 'End here.',
];
const document = segmentText(snippets.join('\n\n'));
const mac = new MacOSProvider();
const voice = (await mac.listVoices()).find(item => item.id.startsWith('Samantha'));
if (!voice) throw new Error('This benchmark requires the Samantha voice.');

// Use real WAV durations to drive a silent clock through the production controller.
// The stressed cases add deterministic end-to-end synthesis latency to the same clips.
async function measure({ fixed, stressed }) {
  let requests = 0;
  let peakRequests = 0;
  let pending = 0;
  let sourceSeconds = 0;
  let firstMs;
  const gaps = [];
  const started = performance.now();
  let boundary;
  const provider = {
    id: 'native-benchmark',
    preload: true,
    retry: !fixed,
    async synthesize(request) {
      const index = requests++;
      peakRequests = Math.max(peakRequests, ++pending);
      try {
        const [wav] = await Promise.all([
          mac.synthesize(request),
          stressed ? wait([260, 180, 510, 240][index % 4], undefined, { signal: request.signal }) : undefined,
        ]);
        return new Blob([wav]);
      } finally {
        pending--;
      }
    },
  };
  const media = {
    load(blob, events) {
      let timer;
      let rate;
      return {
        setRate(value) { rate = value; },
        async play() {
          const duration = wavDuration(Buffer.from(await blob.arrayBuffer()));
          const now = performance.now();
          if (boundary === undefined) firstMs = now - started;
          else gaps.push(now - boundary);
          sourceSeconds += duration;
          events.duration(duration);
          timer = setTimeout(() => {
            boundary = performance.now();
            events.ended();
          }, duration * 1000 / rate);
        },
        pause() { clearTimeout(timer); },
        dispose() { clearTimeout(timer); },
      };
    },
  };
  await new Promise((resolve, reject) => {
    const controller = new PlaybackController({ generation: new AudioGeneration(provider), media, onChange(state) {
      if (state.status === 'ended') resolve();
      if (state.status === 'error') reject(new Error(state.error));
    } });
    controller.setDocument(document, voice.id);
    controller.setRate(4);
    controller.play();
  });
  if (gaps.length + 1 !== document.segments.length || requests !== document.segments.length) {
    throw new Error('The benchmark did not generate and play every clip exactly once.');
  }
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const round = value => Number(value.toFixed(2));
  return {
    fixture: stressed ? 'macOS + 180–510 ms latency floor' : 'macOS',
    lookahead: fixed ? 'one clip' : 'adaptive',
    requestedRate: 4,
    requests, peakRequests, sourceSeconds: round(sourceSeconds), firstMs: round(firstMs),
    transitionsOver20Ms: gaps.filter(ms => ms > 20).length,
    p95GapMs: round(sortedGaps[Math.ceil(gaps.length * 0.95) - 1]),
    totalGapMs: round(gaps.reduce((a, b) => a + b, 0)),
  };
}

const results = [];
for (const stressed of [false, true]) {
  for (const fixed of [true, false]) results.push(await measure({ fixed, stressed }));
}
console.log(JSON.stringify({ voice: voice.id, results }, null, 2));
