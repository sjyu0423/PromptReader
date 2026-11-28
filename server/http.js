import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { MAX_SEGMENT_LENGTH } from '../public/core/segmentation.js';
import { KOKORO, MACOS } from '../public/core/voices.js';
import { SpeechError } from './elevenlabs.js';
import { extensionOrigins } from './extension-origin.js';
import { CHANNEL_TYPE, encodeJson, responseContext, seal } from '../public/core/paired-channel.js';
import metadata from '../package.json' with { type: 'json' };

const mimeTypes = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png' };
const MAX_BODY = 32 * 1024;
const MAX_ACTIVE_SYNTHESIS = 2;

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

class RequestTooLarge extends Error {}

async function readRequest(request, binary = false) {
  const max = MAX_BODY + (binary ? 128 : 0);
  if (Number(request.headers['content-length']) > max) throw new RequestTooLarge();
  let length = 0;
  const chunks = [];
  const timer = setTimeout(() => request.destroy(), 5000);
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > max) throw new RequestTooLarge();
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    return binary ? bytes : JSON.parse(bytes.toString('utf8'));
  } finally {
    clearTimeout(timer);
  }
}

export function createReaderServer(provider, speech, { pairing } = {}) {
  let voices;
  let active = 0;
  let activeRequests = 0;
  function getVoices() {
    voices ??= provider.listVoices().then(result => Array.from(new Map(result.map(voice => [voice.id, voice])).values()))
      .catch(error => {
        voices = undefined;
        throw error;
      });
    return voices;
  }

  const server = createServer({ headersTimeout: 8000, requestTimeout: 15000, keepAliveTimeout: 1500, maxHeaderSize: 8192 }, async (request, response) => {
    if (activeRequests >= 16) {
      response.setHeader('Connection', 'close');
      return json(response, 503, { error: 'The local speech service is busy.' });
    }
    activeRequests++;
    response.once('close', () => activeRequests--);
    let verified;
    let body;
    async function reply(status, value, { audio = false, cache = '' } = {}) {
      if (response.destroyed) return;
      if (!verified && !audio) return json(response, status, value);
      let bytes = audio ? value : encodeJson(value);
      if (verified) {
        if (bytes.byteLength > 6 * 1024 * 1024) throw new Error('Local speech response exceeds the size limit.');
        bytes = await seal(pairing.key, bytes, responseContext(verified.context, verified.id, status, cache));
      }
      if (response.destroyed) return;
      response.writeHead(status, { 'Content-Type': verified ? CHANNEL_TYPE : 'audio/wav', 'Content-Length': bytes.byteLength,
        ...(cache && { 'X-PromptReader-Cache': cache }) });
      return response.end(bytes);
    }
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const port = request.socket.localPort;
    const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    if (!hosts.has(request.headers.host)) {
      return json(response, 403, { error: 'Only the loopback speech service host is accepted.' });
    }
    const path = request.url?.split('?')[0];
    const extensionSpeech = /^\/api\/extension\/speech\/(voices|audio|status|configure|clear|invalidate|quote|kokoro-status)$/.exec(path)?.[1];
    const localSpeech = /^\/api\/speech\/(voices|audio|invalidate|kokoro-status)$/.exec(path)?.[1];
    const speechAction = extensionSpeech ?? localSpeech;
    const isExtension = path === '/api/extension/voices' || path === '/api/extension/synthesize' || path === '/api/extension/pair' || extensionSpeech;
    if (isExtension) {
      const origin = request.headers.origin;
      if (!extensionOrigins.includes(origin)) {
        return json(response, 403, { error: 'The PromptReader Chrome extension origin is required.' });
      }
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      response.setHeader('Access-Control-Expose-Headers', 'X-PromptReader-Cache');
      if (request.method === 'OPTIONS') {
        response.writeHead(204, {
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        return response.end();
      }
    } else if ((request.headers.origin && request.headers.origin !== `http://${request.headers.host}`) ||
        (request.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(request.headers['sec-fetch-site']))) {
      return json(response, 403, { error: 'Only same-origin local reader requests are accepted.' });
    }
    try {
      if (isExtension && pairing) {
        if (request.method !== 'POST' || request.headers['content-type'] !== CHANNEL_TYPE) {
          response.setHeader('Connection', 'close');
          return json(response, 401, { error: 'Pair the updated PromptReader extension to use the local speech service.' });
        }
        try {
          verified = await pairing.verify(request.headers.origin, path, await readRequest(request, true));
          body = verified.body;
        } catch (error) {
          if (response.destroyed) return;
          response.setHeader('Connection', 'close');
          return json(response, error instanceof RequestTooLarge ? 413 : 401, { error: 'Protected local request rejected.' });
        }
        if (path === '/api/extension/pair') return await reply(200, { instance: pairing.instance });
      }
      if (request.method === 'GET' && path === '/health') {
        return await reply(200, { service: 'PromptReader', version: metadata.version });
      }
      if ((request.method === 'GET' && path === '/api/voices') ||
          (request.method === 'POST' && path === '/api/extension/voices')) {
        return await reply(200, await getVoices());
      }
      async function readJson() {
        if (verified) return body;
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
          throw new SpeechError(415, 'Use an application/json request body.');
        }
        let value;
        try {
          value = await readRequest(request);
        } catch (error) {
          if (error instanceof RequestTooLarge) response.setHeader('Connection', 'close');
          throw new SpeechError(error instanceof RequestTooLarge ? 413 : 400, 'Send a valid JSON object within 32 KiB.');
        }
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SpeechError(400, 'Send a valid JSON object.');
        return value;
      }
      if (request.method === 'POST' && speechAction) {
        if (!speech) return await reply(404, { error: 'Restart the updated local service to enable speech settings.' });
        const body = await readJson();
        if (response.destroyed) return;
        const abort = new AbortController();
        response.once('close', () => abort.abort());
        const signal = abort.signal;
        if (speechAction === 'kokoro-status') return await reply(200, await speech.kokoroStatus());
        if (localSpeech && body.provider !== KOKORO) return await reply(400, { error: 'This route accepts Kokoro requests only.' });
        if (speechAction === 'voices') {
          return await reply(200, await speech.voices(body.provider, AbortSignal.any([signal, AbortSignal.timeout(12000)]), body.refresh === true));
        }
        if (speechAction === 'status') return await reply(200, await speech.status(body.session));
        if (speechAction === 'quote') return await reply(200, await speech.quote(body));
        if (speechAction === 'configure') return await reply(200, await speech.configure(body));
        if (speechAction === 'clear') await speech.cache.clear();
        if (speechAction === 'invalidate') await speech.invalidate(body, localSpeech ? 'standalone' : undefined);
        if (speechAction === 'audio') {
          const { wav, cache } = await speech.synthesize(body, signal, getVoices, localSpeech ? 'standalone' : undefined);
          if (response.destroyed) return;
          return await reply(200, wav, { audio: true, cache });
        }
        return await reply(200, { ok: true });
      }
      if (request.method === 'POST' && ['/api/synthesize', '/api/extension/synthesize'].includes(path)) {
        const body = await readJson();
        const { text, voice } = body ?? {};
        if (typeof text !== 'string' || !text.trim() || text.trim().length > MAX_SEGMENT_LENGTH ||
            !(await getVoices()).some(item => item.id === voice)) {
          return await reply(400, { error: 'Provide some text and an installed voice.' });
        }
        if (response.destroyed) return;
        if (active >= MAX_ACTIVE_SYNTHESIS) {
          return await reply(503, { error: 'The local voice service is busy. Retry in a moment.' });
        }
        const abort = new AbortController();
        response.once('close', () => abort.abort());
        active++;
        try {
          const audio = speech && isExtension
            ? await speech.synthesize({ text, voice, provider: MACOS }, abort.signal, getVoices)
            : { wav: await provider.synthesize({ text, voice, signal: abort.signal }) };
          const { wav, cache } = audio;
          if (response.destroyed) return;
          return await reply(200, wav, { audio: true, cache });
        } finally {
          active--;
        }
      }
      if (request.method === 'GET' && (path === '/' || /^\/(?:core\/[a-z-]+\.js|app\.js|styles\.css|brand\/icon-32\.png)$/.test(path))) {
        const file = path === '/' ? 'index.html' : path.slice(1);
        const data = await readFile(new URL(`../public/${file}`, import.meta.url));
        response.writeHead(200, { 'Content-Type': mimeTypes[file.split('.').at(-1)] });
        return response.end(data);
      }
      return await reply(404, { error: 'Page not found.' });
    } catch (error) {
      if (response.destroyed) return;
      if (error.code === 'ENOENT' && !path?.startsWith('/api/')) return await reply(404, { error: 'File not found.' });
      if (error instanceof SpeechError) return await reply(error.status, {
        error: error.message, uncertain: error.uncertain, providerError: error.providerError,
      });
      if (speechAction) return await reply(500, { error: 'The speech service could not complete the local operation. Check the service settings and retry.' });
      return await reply(500, { error: 'The local reader could not complete the request. Try another installed voice or restart the service.' });
    }
  });
  server.maxConnections = 32;
  return server;
}
