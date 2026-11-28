import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { createServiceManager } from '../scripts/service.mjs';

const exec = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), 'promptreader-install-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('the installer works from another directory without starting a job or registering login startup', {
  skip: process.platform !== 'darwin' || process.getuid() === 0,
}, async t => {
  const temporaryPath = await temporary(t);
  const checkout = join(temporaryPath, 'Clean checkout & test');
  const directory = join(temporaryPath, 'Private speech data');
  await mkdir(checkout);
  await Promise.all(['install.sh', 'package.json', 'manifest.json', 'scripts', 'server', 'public', 'extension'].map(file =>
    cp(join(project, file), join(checkout, file), { recursive: true })));
  const { stdout } = await exec('/bin/bash', [join(checkout, 'install.sh')], {
    cwd: temporaryPath, env: { ...process.env, PROMPTREADER_DATA_DIR: directory, PROMPTREADER_KOKORO_IDLE_SECONDS: '45' },
  });
  assert.match(stdout, /Clean checkout & test/);
  const plist = join(directory, 'org.promptreader.speech.plist');
  await exec('/usr/bin/plutil', ['-lint', plist]);
  const content = await readFile(plist, 'utf8');
  assert.match(content, /installed-service\/[a-f0-9]{64}\/server\/index\.js/);
  assert.doesNotMatch(content, /Clean checkout/);
  assert.match(content, /PROMPTREADER_KOKORO_IDLE_SECONDS<\/key><string>45</);
  assert.doesNotMatch(content, /PROMPTREADER_ENABLE_ELEVENLABS/);
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
  assert.equal((await stat(plist)).mode & 0o777, 0o600);
  await exec('/bin/bash', [join(checkout, 'install.sh')], {
    cwd: temporaryPath, env: { ...process.env, PROMPTREADER_DATA_DIR: directory, PROMPTREADER_KOKORO_IDLE_SECONDS: '80' },
  });
  assert.match(await readFile(plist, 'utf8'), /PROMPTREADER_KOKORO_IDLE_SECONDS<\/key><string>80</);
});

test('the noninteractive installer explains a missing dependency without installing packages', {
  skip: process.platform !== 'darwin' || process.getuid() === 0,
}, async t => {
  const directory = await temporary(t);
  const tools = join(directory, 'mock-bin');
  await mkdir(tools);
  await writeFile(join(tools, 'node'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  await writeFile(join(tools, 'brew'), '#!/bin/sh\nif [ "$1" = --prefix ]; then printf /nonexistent; else exit 88; fi\n', { mode: 0o700 });
  await assert.rejects(exec('/bin/bash', [join(project, 'install.sh')], {
    cwd: directory, env: { ...process.env, PATH: `${tools}:/usr/bin:/bin`, PROMPTREADER_DATA_DIR: join(directory, 'untouched') },
  }), error => error.code === 1 && /Install Node\.js 22 or later/.test(error.stderr));
  assert.deepEqual(await readdir(directory), ['mock-bin']);
});

test('service setup separates login registration from the running job and keeps data on uninstall', async t => {
  const directory = await temporary(t);
  const home = join(directory, 'home');
  const data = join(directory, 'data');
  let occupied = false;
  const operations = [];
  const manager = createServiceManager({ directory: data, home, portOpen: async () => occupied,
    launchctl: async (...args) => {
      operations.push(args);
      if (args[0] === 'print') throw Object.assign(new Error(), { stderr: 'Could not find service' });
      assert.fail(`Unexpected launchctl call ${args[0]}`);
    } });
  await manager.install();
  assert.equal((await manager.status()).login, false);
  await manager.install({ idleSeconds: 12, elevenLabs: true });
  await manager.enableLogin();
  assert.equal((await manager.status()).login, true);
  const login = join(home, 'Library', 'LaunchAgents', 'org.promptreader.speech.plist');
  assert.match(await readFile(login, 'utf8'), /PROMPTREADER_ENABLE_ELEVENLABS<\/key><string>1/);
  await manager.install({ elevenLabs: false });
  assert.doesNotMatch(await readFile(login, 'utf8'), /PROMPTREADER_ENABLE_ELEVENLABS/);
  await manager.disableLogin();
  assert.equal((await manager.status()).login, false);
  occupied = true;
  await assert.rejects(manager.start(), /already in use/);
  assert.ok(operations.every(([command]) => command === 'print'));
  await writeFile(join(data, 'usage.json'), '{}');
  await manager.uninstall();
  assert.deepEqual(await readdir(data), ['usage.json']);
});

test('a disposable launchd job starts once, recovers from a crash, releases private temporary data, and uninstalls', {
  skip: process.env.PROMPTREADER_TEST_LAUNCHD !== '1',
  timeout: 45000,
}, async t => {
  const directory = await temporary(t);
  const checkout = join(directory, 'Disposable project');
  await mkdir(checkout);
  await Promise.all(['package.json', 'manifest.json', 'server', 'public'].map(file =>
    cp(join(project, file), join(checkout, file), { recursive: true })));
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const label = `org.promptreader.test.${process.pid}`;
  // Configure from the development checkout, then repeat from a removable disposable source.
  const fromDevelopment = createServiceManager({ home: join(directory, 'home'), directory, checkout: project, label, port });
  const manager = createServiceManager({ home: join(directory, 'home'), directory, checkout, label, port });
  try {
    await fromDevelopment.install({ idleSeconds: 1, login: true });
    await fromDevelopment.start();
    assert.equal((await fromDevelopment.status()).listener, 'ready');
    await fromDevelopment.stop();
    await manager.install({ idleSeconds: 1 });
    assert.equal((await manager.status()).login, true);
    await manager.disableLogin();
    await rm(checkout, { recursive: true });
    await manager.start();
    const first = await manager.status();
    assert.equal(first.listener, 'ready');
    assert.equal(first.login, false);
    await manager.start();
    assert.equal((await manager.status()).pid, first.pid);
    process.kill(first.pid, 'SIGSTOP');
    try {
      await assert.rejects(fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(150) }), { name: 'TimeoutError' });
    } finally {
      process.kill(first.pid, 'SIGCONT');
    }
    assert.equal((await manager.status()).pid, first.pid);
    assert.equal((await manager.status()).listener, 'ready');
    const runtime = join(directory, 'runtime');
    const [session] = await readdir(runtime);
    assert.match(session, new RegExp(`^session-${first.pid}-`));
    await writeFile(join(runtime, session, 'abandoned.txt'), 'temporary synthetic test data');
    process.kill(first.pid, 'SIGKILL');
    let recovered;
    for (let attempt = 0; attempt < 70; attempt++) {
      recovered = await manager.status();
      if (recovered.pid && recovered.pid !== first.pid && recovered.listener === 'ready') break;
      await wait(300);
    }
    assert.equal(recovered.listener, 'ready');
    assert.notEqual(recovered.pid, first.pid);
    assert.ok(!(await readdir(runtime)).includes(session));
    await manager.restart();
    assert.equal((await manager.status()).listener, 'ready');
    await manager.stop();
    assert.equal((await manager.status()).listener, 'offline');
    assert.deepEqual(await readdir(runtime), []);
  } finally {
    await manager.uninstall();
  }
  assert.equal((await manager.status()).installed, false);
});
