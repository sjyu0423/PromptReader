import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function until(check, description, timeout = 9000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await delay(30);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}.`);
}

export async function startChrome(binary, profile, extension, { standardAutoplay = false, installThroughDevTools = false } = {}) {
  await rm(join(profile, 'DevToolsActivePort'), { force: true });
  const chrome = spawn(binary, ['--headless=new', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    ...(!standardAutoplay ? ['--autoplay-policy=no-user-gesture-required'] : []),
    '--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP chatgpt.com ~NOTFOUND, MAP www.youtube.com ~NOTFOUND',
    '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`,
    ...(installThroughDevTools ? ['--remote-debugging-pipe'] : [
      '--remote-debugging-port=0', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
    ]), 'about:blank'], installThroughDevTools ? { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] } : undefined);
  let stderr = '';
  chrome.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  let ws;
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();

  async function close() {
    ws?.close();
    if (chrome.exitCode === null && chrome.signalCode === null) {
      const exited = once(chrome, 'exit');
      chrome.kill();
      await exited;
    }
  }

  function receive(data) {
    const message = JSON.parse(data);
    const command = pending.get(message.id);
    if (command) {
      pending.delete(message.id);
      if (message.error) command.reject(new Error(message.error.message));
      else command.resolve(message.result);
      return;
    }
    const listener = listeners.get(`${message.sessionId ?? ''}:${message.method}`);
    if (listener) listener(message.params).catch(error => console.error(error));
  }
  function disconnect() {
    for (const command of pending.values()) command.reject(new Error('Chrome disconnected.'));
    pending.clear();
  }

  let transmit;
  try {
    if (installThroughDevTools) {
      const input = chrome.stdio[3];
      const output = chrome.stdio[4];
      let buffer = '';
      output.setEncoding('utf8');
      output.on('data', chunk => {
        const messages = (buffer + chunk).split('\0');
        buffer = messages.pop();
        for (const message of messages) receive(message);
      });
      output.on('close', disconnect);
      input.on('error', disconnect);
      transmit = data => input.write(data + '\0');
      await send('Extensions.loadUnpacked', { path: extension });
    } else {
      const devtools = await until(async () => {
        if (chrome.exitCode !== null) throw new Error(stderr);
        return readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
      }, 'Chrome for Testing to launch');
      const [port, path] = devtools.trim().split('\n');
      ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
      await once(ws, 'open');
      ws.addEventListener('message', ({ data }) => receive(data));
      ws.addEventListener('close', disconnect);
      transmit = data => ws.send(data);
    }
  } catch (error) {
    await close();
    throw new Error(`Could not run Chrome for Testing. ${stderr}`, { cause: error });
  }

  function send(method, params = {}, sessionId) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      transmit(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    return client(sessionId);
  }

  function client(sessionId) {
    const command = (method, params) => send(method, params, sessionId);
    return {
      command,
      on(method, listener) { listeners.set(`${sessionId}:${method}`, listener); },
      async evaluate(expression) {
        const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        return result.result.value;
      },
    };
  }

  async function find(url, description) {
    const matches = typeof url === 'function' ? url : value => value === url;
    const target = await until(async () => {
      const { targetInfos } = await send('Target.getTargets');
      return targetInfos.find(info => matches(info.url));
    }, description);
    return attach(target.targetId);
  }

  async function page(url, fixture, options) {
    const { origin } = new URL(url);
    const tab = await extensionPage('about:blank', options);
    tab.on('Fetch.requestPaused', ({ requestId, request }) => {
      assert.equal(new URL(request.url).origin, origin);
      return tab.command('Fetch.fulfillRequest', {
        requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
        body: Buffer.from(fixture).toString('base64'),
      });
    });
    await tab.command('Fetch.enable', { patterns: [{ urlPattern: `${origin}/*`, resourceType: 'Document' }] });
    await tab.command('Emulation.setDeviceMetricsOverride', { width: 1180, height: 900, deviceScaleFactor: 1, mobile: false });
    await tab.command('Page.navigate', { url });
    await until(() => tab.evaluate(`location.href === ${JSON.stringify(url)} && document.readyState !== 'loading'`),
      'fixture document to load');
    return tab;
  }

  async function extensionPage(url, { toolbar = false } = {}) {
    if (!toolbar) {
      const { targetId } = await send('Target.createTarget', { url });
      return attach(targetId);
    }
    const { targetId: tabId } = await send('Target.createTarget', { url, forTab: true });
    const container = await attach(tabId);
    let page;
    container.on('Target.attachedToTarget', async ({ sessionId, targetInfo }) => {
      if (targetInfo.type === 'page') page = { ...client(sessionId), tabId };
    });
    await container.command('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false,
      flatten: true, filter: [{ type: 'page' }] });
    return until(() => page, 'page target for the browser tab');
  }

  async function triggerAction(tab, id) {
    await tab.command('Page.bringToFront');
    await send('Extensions.triggerAction', { id, targetId: tab.tabId });
  }

  return { close, find, page, extensionPage, triggerAction,
    listExtensions: () => send('Extensions.getExtensions').then(result => result.extensions),
    uninstallExtension: id => send('Extensions.uninstall', { id }),
    processInfo: () => send('SystemInfo.getProcessInfo'),
  };
}

function locate(selector, shadow) {
  return shadow
    ? `document.querySelector('[data-promptreader="${shadow === 'web' ? 'web-player' : 'player'}"]')?.shadowRoot.querySelector(${JSON.stringify(selector)})`
    : `document.querySelector(${JSON.stringify(selector)})`;
}

export async function click(tab, selector, { shadow = false, bringToFront = true, scroll = true } = {}) {
  if (bringToFront) await tab.command('Page.bringToFront');
  const target = await until(() => tab.evaluate(`(() => {
    const el = ${locate(selector, shadow)};
    if (!el || el.disabled) return;
    if (${scroll}) el.scrollIntoView({ block: 'center' });
    const rect = el.getBoundingClientRect();
    if (rect.width && rect.height) return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`), `clickable ${selector}`);
  await tab.command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...target });
  await tab.command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...target });
}

export async function key(tab, code, { alt = false, value = code, text } = {}) {
  await tab.command('Page.bringToFront');
  const virtualKey = ({
    Space: 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, End: 35, Home: 36, Tab: 9, Escape: 27,
  })[code] ?? value.toUpperCase().charCodeAt(0);
  const details = { code, key: value, modifiers: alt ? 1 : 0, windowsVirtualKeyCode: virtualKey };
  await tab.command('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...details, text });
  await tab.command('Input.dispatchKeyEvent', { type: 'keyUp', ...details });
}

export function read(tab, id, shadow = true) {
  return tab.evaluate(`${locate(`#${id}`, shadow)}?.textContent`);
}
