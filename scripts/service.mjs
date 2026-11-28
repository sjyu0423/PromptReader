import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { dataDirectory, kokoroIdleSeconds, privateDirectory } from '../server/paths.js';
import { stageService } from './service-install.mjs';
import { servicePairingCode } from '../server/pairing.js';
import { atomicWrite, loadJson } from '../server/speech-storage.js';

const exec = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));
const command = (...args) => exec('/bin/launchctl', args, { timeout: 20_000, env: { ...process.env, LC_ALL: 'C' } });
const exists = async path => Boolean(await lstat(path).catch(error => {
  if (error.code !== 'ENOENT') throw error;
}));
const xml = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);

function launchAgent({ label, node, project, directory, log, port, settings }) {
  const env = {
    PORT: port,
    PROMPTREADER_DATA_DIR: directory,
    PROMPTREADER_KOKORO_IDLE_SECONDS: settings.idleSeconds,
  };
  if (settings.kokoroDirectory) env.PROMPTREADER_KOKORO_DIR = settings.kokoroDirectory;
  if (settings.elevenLabs) env.PROMPTREADER_ENABLE_ELEVENLABS = '1';
  const entry = (key, value) => `  <key>${key}</key><string>${xml(value)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${entry('Label', label)}
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(join(project, 'server/index.js'))}</string></array>
${entry('WorkingDirectory', project)}
  <key>EnvironmentVariables</key><dict>
${Object.entries(env).map(([key, value]) => entry(key, value)).join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
${entry('StandardOutPath', log)}
${entry('StandardErrorPath', log)}
</dict></plist>\n`;
}

function portIsOpen(port) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port, timeout: 1000 });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(true); });
    socket.once('error', error => error.code === 'ECONNREFUSED' ? resolve(false) : reject(error));
  });
}

export function createServiceManager({
  home = homedir(), directory = dataDirectory(), label = 'org.promptreader.speech', uid = process.getuid(),
  node = process.execPath, checkout = project, port = 4173, launchctl = command, portOpen = portIsOpen,
} = {}) {
  const agents = join(home, 'Library', 'LaunchAgents');
  const domain = `gui/${uid}`;
  const target = `${domain}/${label}`;
  const configPath = join(directory, 'service.json');
  const manualPath = join(directory, `${label}.plist`);
  const loginPath = join(agents, `${label}.plist`);
  const log = join(directory, 'service.log');
  const installedService = join(directory, 'installed-service');

  async function job() {
    try {
      const { stdout } = await launchctl('print', target);
      return { pid: Number(/^\s*pid = (\d+)/m.exec(stdout)?.[1]) || null };
    } catch (error) {
      if (/Could not find service/i.test(error.stderr ?? '')) return null;
      throw new Error('Cannot access the macOS login session. Run from a Terminal in your desktop session.', { cause: error });
    }
  }

  async function health() {
    if (!await portOpen(port)) return 'offline';
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok && (await response.json()).service === 'PromptReader') return 'ready';
    } catch {}
    return 'port occupied';
  }

  async function status() {
    const [agent, login, installed, listener] = await Promise.all([job(), exists(loginPath), exists(manualPath), health()]);
    return { installed, registered: Boolean(agent), pid: agent?.pid ?? null, login, listener, port, log };
  }

  async function install(settings = {}) {
    await privateDirectory(directory);
    const previous = await loadJson(configPath, {});
    const idleSeconds = kokoroIdleSeconds(settings.idleSeconds ?? previous.idleSeconds);
    const kokoroDirectory = settings.kokoroDirectory ?? previous.kokoroDirectory;
    if (kokoroDirectory && !isAbsolute(kokoroDirectory)) throw new Error('Use an absolute Kokoro directory.');
    const updated = { idleSeconds, kokoroDirectory, elevenLabs: settings.elevenLabs ?? previous.elevenLabs ?? false };
    const executable = await realpath(node);
    const installed = await stageService(checkout, directory);
    const plist = launchAgent({ label, node: executable, project: installed, directory, log, port, settings: updated });
    const logFile = await open(log, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND |
      constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    try {
      const info = await logFile.stat();
      if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1) throw new Error('The service log must be a private regular file.');
      if (info.mode & 0o077) await logFile.chmod(0o600);
    } finally {
      await logFile.close();
    }
    await atomicWrite(configPath, JSON.stringify(updated, null, 2) + '\n');
    await atomicWrite(manualPath, plist);
    if (settings.login || await exists(loginPath)) {
      await mkdir(agents, { recursive: true });
      await atomicWrite(loginPath, plist);
    }
  }

  async function start() {
    if (!await exists(manualPath)) throw new Error('Run ./install.sh before starting the service.');
    if (!await job()) {
      if (await portOpen(port)) throw new Error(`Port ${port} is already in use. Stop the existing listener before starting PromptReader.`);
      try {
        await launchctl('bootstrap', domain, await exists(loginPath) ? loginPath : manualPath);
      } catch (error) {
        if (!await job()) throw error;
      }
    }
    for (let attempt = 0; attempt < 40; attempt++) {
      if (await health() === 'ready') return;
      await wait(125);
    }
    throw new Error(`PromptReader did not become ready. Check the service log at ${log}. If updating an older installation, run ./install.sh from the updated source before restarting.`);
  }

  async function stop() {
    if (!await job()) return;
    await launchctl('bootout', target);
    for (let attempt = 0; attempt < 40; attempt++) {
      if (!await job() && !await portOpen(port)) return;
      await wait(125);
    }
    throw new Error(`PromptReader did not release port ${port}. Check service status before trying again.`);
  }

  return {
    install, start, stop, status,
    async restart() { await stop(); await start(); },
    async enableLogin() { await install({ login: true }); },
    async disableLogin() { await rm(loginPath, { force: true }); },
    async uninstall() {
      await stop();
      for (const path of [loginPath, manualPath, configPath, log]) await rm(path, { force: true });
      await rm(installedService, { recursive: true, force: true });
    },
  };
}

async function main([action, ...flags]) {
  if (process.platform !== 'darwin' || process.getuid() === 0) throw new Error('Run the service manager as a regular macOS user.');
  const manager = createServiceManager();
  if (action === 'install') {
    if (flags.some(flag => !['--login', '--enable-elevenlabs', '--disable-elevenlabs'].includes(flag)) ||
        flags.includes('--enable-elevenlabs') && flags.includes('--disable-elevenlabs')) throw new Error('Invalid service install option.');
    await manager.install({
      login: flags.includes('--login'),
      elevenLabs: flags.includes('--enable-elevenlabs') ? true : flags.includes('--disable-elevenlabs') ? false : undefined,
      idleSeconds: process.env.PROMPTREADER_KOKORO_IDLE_SECONDS,
      kokoroDirectory: process.env.PROMPTREADER_KOKORO_DIR,
    });
    console.log('Configured PromptReader. Use start or restart to apply this configuration.');
    return;
  }
  if (action === 'pair') {
    if (flags.length > 1 || flags.length && flags[0] !== '--rotate') throw new Error('Use npm run service -- pair [--rotate].');
    if (!process.stdout.isTTY) throw new Error('Show the pairing code in an interactive Terminal.');
    const rotate = flags[0] === '--rotate';
    const code = await servicePairingCode(dataDirectory(), { rotate });
    if (rotate) console.log('Restart the service and pair the extension again.');
    console.log(code);
    return;
  }
  if (flags.length) throw new Error('Unexpected service option.');
  if (action === 'status') {
    const state = await manager.status();
    console.log(`Configured: ${state.installed ? 'yes' : 'no'} · Login startup: ${state.login ? 'on' : 'off'}`);
    console.log(`launchd: ${state.pid ? `running (PID ${state.pid})` : state.registered ? 'registered' : 'stopped'} · Port ${state.port}: ${state.listener}`);
    console.log(`Log: ${state.log}`);
    return;
  }
  const operations = { start: manager.start, stop: manager.stop, restart: manager.restart,
    'enable-login': manager.enableLogin, 'disable-login': manager.disableLogin, uninstall: manager.uninstall };
  if (!Object.hasOwn(operations, action)) {
    console.log('Usage: npm run service -- install|start|stop|restart|status|pair|enable-login|disable-login|uninstall');
    process.exitCode = action ? 1 : 0;
    return;
  }
  await operations[action]();
  console.log({
    start: 'PromptReader is running.', stop: 'The managed service is stopped.', restart: 'PromptReader restarted.',
    'enable-login': 'Login startup enabled.', 'disable-login': 'Login startup disabled.',
    uninstall: 'Service configuration removed. Models, cache, preferences and Keychain entries are retained.',
  }[action]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
