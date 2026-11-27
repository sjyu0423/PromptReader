import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { MAX_SEGMENT_LENGTH } from '../public/core/segmentation.js';
import { KOKORO, MACOS } from '../public/core/voices.js';
import { SpeechError } from './elevenlabs.js';
import { extensionOrigins } from './extension-origin.js';
import metadata from '../package.json' with { type: 'json' };

const mimeTypes = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png' };
const MAX_BODY = 32 * 1024;
const MAX_ACTIVE_SYNTHESIS = 2;

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

async function readRequest(request) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > MAX_BODY) {
      request.resume();
      throw new Error('Request is too large.');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createReaderServer(provider, speech) {
  let voices;
  let active = 0;
  function getVoices() {
    voices ??= provider.listVoices().then(result => Array.from(new Map(result.map(voice => [voice.id, voice])).values()))
      .catch(error => {
        voices = undefined;
        throw error;
      });
    return voices;
  }

  return createServer({ headersTimeout: 10000, requestTimeout: 15000, maxHeaderSize: 8192 }, async (request, response) => {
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
    const isExtension = path === '/api/extension/voices' || path === '/api/extension/synthesize' || extensionSpeech;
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
      if (request.method === 'GET' && path === '/health') {
        return json(response, 200, { service: 'PromptReader', version: metadata.version });
      }
      if ((request.method === 'GET' && path === '/api/voices') ||
          (request.method === 'POST' && path === '/api/extension/voices')) {
        return json(response, 200, await getVoices());
      }
      if (request.method === 'POST' && speechAction) {
        if (!speech) return json(response, 404, { error: 'Restart the updated local service to enable speech settings.' });
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
          return json(response, 415, { error: 'Use an application/json request body.' });
        }
        let body;
        try {
          body = await readRequest(request);
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        } catch {
          return json(response, 400, { error: 'Send a valid JSON object within 32 KiB.' });
        }
        if (response.destroyed) return;
        const abort = new AbortController();
        response.once('close', () => abort.abort());
        const signal = abort.signal;
        if (speechAction === 'kokoro-status') return json(response, 200, await speech.kokoroStatus());
        if (localSpeech && body.provider !== KOKORO) return json(response, 400, { error: 'This route accepts Kokoro requests only.' });
        if (speechAction === 'voices') {
          return json(response, 200, await speech.voices(body.provider, AbortSignal.any([signal, AbortSignal.timeout(12000)]), body.refresh === true));
        }
        if (speechAction === 'status') return json(response, 200, await speech.status(body.session));
        if (speechAction === 'quote') return json(response, 200, await speech.quote(body));
        if (speechAction === 'configure') return json(response, 200, await speech.configure(body));
        if (speechAction === 'clear') await speech.cache.clear();
        if (speechAction === 'invalidate') await speech.invalidate(body);
        if (speechAction === 'audio') {
          const { wav, cache } = await speech.synthesize(body, signal, getVoices);
          if (response.destroyed) return;
          response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'X-PromptReader-Cache': cache });
          return response.end(wav);
        }
        return json(response, 200, { ok: true });
      }
      if (request.method === 'POST' && ['/api/synthesize', '/api/extension/synthesize'].includes(path)) {
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
          return json(response, 415, { error: 'Use an application/json request body.' });
        }
        let body;
        try {
          body = await readRequest(request);
        } catch {
          return json(response, 400, { error: 'Send a valid JSON request within 32 KiB.' });
        }
        const { text, voice } = body ?? {};
        if (typeof text !== 'string' || !text.trim() || text.trim().length > MAX_SEGMENT_LENGTH ||
            !(await getVoices()).some(item => item.id === voice)) {
          return json(response, 400, { error: 'Provide some text and an installed voice.' });
        }
        if (response.destroyed) return;
        if (active >= MAX_ACTIVE_SYNTHESIS) {
          return json(response, 503, { error: 'The local voice service is busy. Retry in a moment.' });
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
          response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length,
            ...(cache && { 'X-PromptReader-Cache': cache }) });
          return response.end(wav);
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
      return json(response, 404, { error: 'Page not found.' });
    } catch (error) {
      if (response.destroyed) return;
      if (error.code === 'ENOENT' && !path?.startsWith('/api/')) return json(response, 404, { error: 'File not found.' });
      if (error instanceof SpeechError) return json(response, error.status, {
        error: error.message, uncertain: error.uncertain, providerError: error.providerError,
      });
      if (speechAction) return json(response, 500, { error: 'The speech service could not complete the local operation. Check the service settings and retry.' });
      return json(response, 500, { error: 'The local reader could not complete the request. Try another installed voice or restart the service.' });
    }
  });
}
