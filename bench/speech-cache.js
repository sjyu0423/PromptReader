import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DEFAULT_MODEL, ELEVEN } from '../public/core/voices.js';
import { ElevenLabsProvider } from '../server/elevenlabs.js';
import { extensionOrigin } from '../server/extension-origin.js';
import { createReaderServer } from '../server/http.js';
import { SpeechService } from '../server/speech-service.js';

const directory = await mkdtemp(join(tmpdir(), 'promptreader-bench-cache-'));
const pcm = Buffer.alloc(96000, 12);
let synthesisCalls = 0;
const provider = { listVoices: async () => [] };
const speech = new SpeechService(provider, {
  directory,
  eleven: new ElevenLabsProvider({
    getKey: async () => 'mock-benchmark-key',
    fetchImpl: async () => {
      synthesisCalls++;
      return new Response(pcm, { headers: { 'Content-Type': 'audio/pcm', 'character-cost': '1' } });
    },
  }),
});
const server = createReaderServer(provider, speech).listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/extension/speech/audio`;
  const timings = { hit: [], miss: [] };
  for (const count of [1, 2]) {
    for (let index = 0; index < 50; index++) {
      const start = performance.now();
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: extensionOrigin },
        body: JSON.stringify({ provider: ELEVEN, model: DEFAULT_MODEL, voice: 'mock', text: `Example sentence ${index}.`,
          session: '10000000-0000-4000-a000-000000000000' }),
      });
      if (!response.ok) throw new Error(await response.text());
      await response.arrayBuffer();
      const kind = response.headers.get('X-PromptReader-Cache');
      if (kind !== (count === 1 ? 'miss' : 'hit')) throw new Error(`Unexpected cache status ${kind}.`);
      timings[kind].push(performance.now() - start);
    }
  }
  const summarize = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return { samples: sorted.length, p50ms: +sorted[Math.ceil(sorted.length * .5) - 1].toFixed(3),
      p95ms: +sorted[Math.ceil(sorted.length * .95) - 1].toFixed(3) };
  };
  console.log(JSON.stringify({ mockedSynthesisCalls: synthesisCalls,
    diskHit: summarize(timings.hit), mockedMiss: summarize(timings.miss), audioBytes: pcm.length + 44 }, null, 2));
} finally {
  await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
