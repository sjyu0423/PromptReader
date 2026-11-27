import { execFile as callbackExec } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { startChrome, until } from '../browser-tests/chrome.mjs';
import { extensionOrigin } from '../server/extension-origin.js';

const exec = promisify(callbackExec);
const binary = process.env.CHROME_FOR_TESTING_BIN;
if (!binary) throw new Error('Set CHROME_FOR_TESTING_BIN to the Chrome for Testing executable.');
const directory = await mkdtemp(join(tmpdir(), 'promptreader-browser-bench-'));
const extension = join(directory, 'unpacked');
const sample = 'The sun rose over the mountains. A small bird called from the trees as a train crossed the valley.';
const workerUrl = extensionOrigin + '/extension/worker.js';
const engineUrl = extensionOrigin + '/extension/offscreen.html';
let chrome;

async function processes() {
  const { processInfo } = await chrome.processInfo();
  const { stdout } = await exec('/bin/ps', ['-o', 'rss=', '-p', processInfo.map(({ id }) => id).join(',')]);
  return { count: processInfo.length, rssMiB: +((stdout.trim().split(/\s+/).reduce((sum, value) => sum + Number(value), 0)) / 1024).toFixed(1),
    cpu: new Map(processInfo.map(({ id, cpuTime }) => [id, cpuTime])) };
}

async function resourceSample() {
  const first = await processes();
  const time = performance.now();
  await delay(3000);
  const last = await processes();
  const cpu = [...last.cpu].reduce((sum, [id, sampled]) => sum + sampled - (first.cpu.get(id) ?? sampled), 0);
  return { processCount: last.count, summedRssMiB: last.rssMiB, cpuPercentOfOneCore: +(cpu * 100_000 / (performance.now() - time)).toFixed(2) };
}

async function speak(engine, rates, text = sample) {
  return engine.evaluate(`(async () => {
    const voices = speechSynthesis.getVoices();
    const voice = voices.find(v => v.localService && v.name === 'Samantha') ||
      voices.find(v => v.localService && v.lang.startsWith('en'));
    if (!voice) return { error: 'No local English voice is available.' };
    const timings = [];
    for (const rate of ${JSON.stringify(rates)}) {
      const sample = await new Promise((resolve, reject) => {
        const text = ${JSON.stringify(text)};
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.voice = voice;
        utterance.rate = rate;
        utterance.volume = 0;
        const requested = performance.now();
        let started, boundaries = 0;
        const timer = setTimeout(() => { speechSynthesis.cancel(); reject(new Error('Timed out speech event')); }, 15_000);
        utterance.onstart = () => { started = performance.now(); };
        utterance.onboundary = () => boundaries++;
        utterance.onend = () => {
          clearTimeout(timer);
          resolve({ rate, startupMs: +(started - requested).toFixed(1),
            speechMs: +(performance.now() - started).toFixed(1), boundaries });
        };
        utterance.onerror = e => { clearTimeout(timer); reject(new Error(e.error)); };
        speechSynthesis.speak(utterance);
      });
      timings.push(sample);
    }
    return { voice: voice.name, voices: voices.length,
      local: voices.filter(v => v.localService).length, online: navigator.onLine, timings };
  })()`);
}

async function chromeSpeech(worker, voiceName) {
  return worker.evaluate(`(async () => {
    const catalog = await chrome.tts.getVoices();
    const voice = catalog.find(v => v.voiceName === ${JSON.stringify(voiceName)} && v.remote !== true && !v.extensionId);
    if (!voice) return { voices: catalog.length, error: 'Equivalent local voice unavailable.' };
    const timings = [];
    for (const rate of [4, 1, 2, 3, 4]) {
      const timing = await new Promise(resolve => {
        const requested = performance.now();
        let started, boundaries = 0;
        const timer = setTimeout(() => { finish('Timed out speech event'); chrome.tts.stop(); }, 15_000);
        function finish(error) {
          clearTimeout(timer);
          resolve({ rate, startupMs: +(started - requested).toFixed(1),
            speechMs: +(performance.now() - started).toFixed(1), boundaries, error });
        }
        chrome.tts.speak(${JSON.stringify(sample)}, {
          voiceName: voice.voiceName, lang: voice.lang, rate, volume: 0,
          onEvent(event) {
            if (event.type === 'start') started = performance.now();
            if (event.type === 'word') boundaries++;
            if (event.type === 'end') finish();
            if (['cancelled', 'interrupted', 'error'].includes(event.type)) finish(event.type);
          },
        }).catch(error => finish(error.message));
      });
      timings.push(timing);
      if (timing.error) break;
    }
    return { voice: voice.voiceName, voices: catalog.length, timings };
  })()`);
}

try {
  for (const path of ['manifest.json', 'extension', 'public']) {
    await cp(new URL('../' + path, import.meta.url), join(extension, path), { recursive: true });
  }
  const manifestPath = join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.permissions.push('tts'); // This comparison permission is limited to the disposable copy.
  await writeFile(manifestPath, JSON.stringify(manifest));
  chrome = await startChrome(binary, join(directory, 'profile'), extension, { standardAutoplay: true });
  const worker = await chrome.find(workerUrl, 'speech benchmark worker');
  await until(() => worker.evaluate("typeof chrome !== 'undefined' && Boolean(chrome.tts)"), 'Chrome TTS API');
  const before = await resourceSample();
  await worker.evaluate(`chrome.offscreen.createDocument({url:'extension/offscreen.html',
    reasons:['AUDIO_PLAYBACK','BLOBS'], justification:'Benchmark silent speech in the shared reading document.'})`);
  const engine = await chrome.find(engineUrl, 'speech benchmark document');
  await until(() => engine.evaluate('speechSynthesis.getVoices().length'), 'operating system voice inventory');
  const webSpeech = await speak(engine, [4, 1, 2, 3, 4]);
  console.log(JSON.stringify({ idleBeforeEngine: before, webSpeech,
    chromeTtsVoiceCount: await worker.evaluate('chrome.tts.getVoices().then(voices=>voices.length)') }));

  await engine.command('Network.enable');
  await engine.command('Network.emulateNetworkConditions', {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  const offline = await speak(engine, [1, 4]);
  console.log(JSON.stringify({ offline }));
  // Per-sentence events over an extended run, with no network and every utterance at volume zero.
  const endurance = await speak(engine, Array(30).fill(4));
  console.log(JSON.stringify({ extended: { offline: !endurance.online, completed: endurance.timings?.length,
    speechSeconds: endurance.timings?.reduce((sum, time) => sum + time.speechMs, 0) / 1000 } }));
  console.log(JSON.stringify({ idleAfterSpeech: await resourceSample() }));
  console.log(JSON.stringify({ chromeTts: await chromeSpeech(worker, webSpeech.voice) }));
} finally {
  await chrome?.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
}
