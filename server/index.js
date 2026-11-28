import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createPairing, servicePairingCode } from './pairing.js';
import { createReaderServer } from './http.js';
import { SpeechService } from './speech-service.js';
import { MacOSProvider } from './macos-provider.js';
import { KokoroProvider } from './kokoro.js';
import { dataDirectory, kokoroIdleSeconds, privateDirectory } from './paths.js';

async function speechWorkspace(directory) {
  const runtime = join(directory, 'runtime');
  await privateDirectory(runtime);
  for (const entry of await readdir(runtime, { withFileTypes: true })) {
    const match = /^session-([1-9]\d*)-[A-Za-z0-9]{6}$/.exec(entry.name);
    if (!entry.isDirectory() || !match) continue;
    try {
      process.kill(Number(match[1]), 0);
    } catch (error) {
      if (error.code === 'ESRCH') await rm(join(runtime, entry.name), { recursive: true, force: true });
    }
  }
  return mkdtemp(join(runtime, `session-${process.pid}-`));
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('The PromptReader voice service requires macOS.');
  const port = Number(process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be a valid TCP port.');
  const directory = dataDirectory();
  const idleMs = kokoroIdleSeconds() * 1000;
  await privateDirectory(directory);
  const pairing = await createPairing(await servicePairingCode(directory));
  const workspace = await speechWorkspace(directory);
  const mac = new MacOSProvider({ workspace });
  const kokoro = new KokoroProvider({ idleMs });
  const speech = new SpeechService(mac, { kokoro, directory, elevenEnabled: process.env.PROMPTREADER_ENABLE_ELEVENLABS === '1' });
  const server = createReaderServer(mac, speech, { pairing });
  try {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    await rm(workspace, { recursive: true, force: true });
    if (error.code === 'EADDRINUSE') throw new Error(`Port ${port} is already in use. Stop the existing service before starting another.`);
    throw error;
  }
  console.log(`PromptReader running at http://127.0.0.1:${server.address().port}`);
  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    kokoro.close();
    await closed;
    await rm(workspace, { recursive: true, force: true });
  }
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => shutdown().catch(() => {
      console.error('PromptReader could not clean up its temporary speech workspace.');
      process.exitCode = 1;
    }));
  }
}

main().catch(error => {
  console.error(error.code ? `PromptReader could not start (${error.code}).` : error.message);
  process.exitCode = 1;
});
