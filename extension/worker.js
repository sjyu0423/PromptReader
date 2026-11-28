import { MAX_INPUT_LENGTH } from '../public/core/ingestion.js';
import { playbackRate, REPLAY_RATE } from '../public/core/preferences.js';
import { BROWSER, ELEVEN, KOKORO, MACOS, voicePreferenceKey } from '../public/core/voices.js';
import { getSettings, preferencePatch, youtubePlaybackSettings } from './settings.js';
import { chooseVoice, connectedVoices, inspectLocalService, NO_VOICES, NO_KOKORO_VOICES, NO_ELEVEN_DEFAULT, serviceAction } from './extension-provider.js';

import { chooseBrowserVoice, NO_BROWSER_VOICES } from './browser-speech.js';
import { WEB_COMMANDS, WEB_UNAVAILABLE, webDocumentAllowed, webPageAllowed } from './web/access.js';

const CHATGPT = 'https://chatgpt.com/*';
const YOUTUBE = 'https://www.youtube.com';
const VIDEO_ID = /^[\w-]{11}$/;
const MENU = 'promptreader-selection';
const WEB_MENU = { 'promptreader-article': 'article', 'promptreader-page': 'page' };
const WEB_FILES = ['extension/content/shortcuts.js', 'public/core/timeline.js', 'extension/content/player.js',
  'extension/web/extraction.js', 'extension/web/content.js'];
const DIAGNOSTIC_MENU = 'promptreader-diagnostics';
const WELCOME = chrome.runtime.getURL('extension/welcome.html');
const POPUP = chrome.runtime.getURL('extension/popup.html');
const OFFSCREEN = chrome.runtime.getURL('extension/offscreen.html');
const ACTIONS = new Set(['toggle', 'stop', 'previousSentence', 'nextSentence', 'previousParagraph',
  'nextParagraph', 'replaySentence', 'replayParagraph', 'voice', 'retry', 'reconnect', 'close', 'approve', 'preview', 'seek']);
const panelKey = tabId => `promptreader.panel.${tabId}`;
const RESUME_ACTIONS = new Set(['toggle', 'retry', 'replaySentence', 'replayParagraph',
  'previousSentence', 'nextSentence', 'previousParagraph', 'nextParagraph', 'preview']);
const youtubeDismissalKey = tabId => `promptreader.youtube-dismissal.${tabId}`;
const webDocumentKey = tabId => `promptreader.web-document.${tabId}`;
const activationTasks = new Map();
let queue = Promise.resolve();
let openingEngine;

function isChatGPT(url) {
  try { return new URL(url).origin === 'https://chatgpt.com'; } catch { return false; }
}

function youtubeVideoId(url) {
  try {
    const page = new URL(url);
    const id = page.searchParams.get('v');
    if (page.origin === YOUTUBE && page.pathname === '/watch' && VIDEO_ID.test(id ?? '')) return id;
  } catch {}
}

function forward(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message, { frameId: 0 }).catch(() => {});
}

async function sendToEngine(message, create = false, recovered = false) {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [OFFSCREEN] });
  if (!contexts.length) {
    if (!create) return { missing: true };
    openingEngine ??= chrome.offscreen.createDocument({
      url: 'extension/offscreen.html',
      reasons: ['AUDIO_PLAYBACK', 'BLOBS'],
      justification: 'Keep one reading session for browser speech and optional local audio.',
    }).finally(() => { openingEngine = undefined; });
    await openingEngine;
  }
  try {
    return await chrome.runtime.sendMessage({ target: 'engine', ...message });
  } catch (error) {
    // Chrome can close an idle offscreen document between the context query and dispatch.
    const active = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [OFFSCREEN] });
    if (!active.length && !create) return { missing: true };
    if (!active.length && !recovered) return sendToEngine(message, true, true);
    throw error;
  }
}

function enqueue(operation) {
  const next = queue.then(operation);
  queue = next.catch(() => {});
  return next;
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  const previous = await chrome.storage.local.get(['provider', 'replayRate', 'onboarding']);
  const firstInstall = reason === 'install' && previous.replayRate === undefined && !previous.provider && !previous.onboarding;
  const preferences = { replayRate: REPLAY_RATE, ...(firstInstall && { onboarding: 'offered' }) };
  if (!previous.provider) preferences.provider = reason === 'update' || previous.replayRate !== undefined ? MACOS : BROWSER;
  await chrome.storage.local.set(preferences);
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: MENU,
    title: 'Read selected text with PromptReader',
    contexts: ['selection'],
    documentUrlPatterns: ['http://*/*', 'https://*/*'],
  });
  for (const [id, mode] of Object.entries(WEB_MENU)) {
    chrome.contextMenus.create({ id, contexts: ['page'],
      title: mode === 'article' ? 'Read main article with PromptReader' : 'Read visible page with PromptReader',
      documentUrlPatterns: ['http://*/*', 'https://*/*'] });
  }
  chrome.contextMenus.create({
    id: DIAGNOSTIC_MENU,
    title: 'Open PromptReader diagnostics',
    contexts: ['action'],
    documentUrlPatterns: [CHATGPT],
  });
  if (firstInstall) await chrome.tabs.create({ url: WELCOME });
});

async function actionMessage(tabId, message = '') {
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text: message ? '!' : '' }),
    chrome.action.setTitle({ tabId, title: message || 'PromptReader · Open player' }),
  ]);
}

async function activateWeb(tab, mode, frameId) {
  const tabId = tab.id;
  async function unavailable(error) {
    await actionMessage(tabId, error).catch(() => {});
    return { error };
  }
  if (!webPageAllowed(tab.url)) return unavailable(WEB_UNAVAILABLE);
  if (frameId) return unavailable('Select text in the main page, outside embedded frames, and try again.');
  let documentId;
  try {
    const [probe] = await chrome.scripting.executeScript({ target: { tabId }, func: () => Boolean(globalThis.promptReaderWebContent) });
    documentId = probe?.documentId;
    if (!documentId) throw new Error('Document unavailable.');
    const key = webDocumentKey(tabId);
    if (!probe.result || (await chrome.storage.session.get(key))[key] !== documentId) {
      const target = { tabId, documentIds: [documentId] };
      await chrome.scripting.executeScript({ target, files: WEB_FILES });
      await chrome.scripting.insertCSS({ target, files: ['extension/content/host.css'] });
      await chrome.storage.session.set({ [key]: documentId });
    }
  } catch {
    return unavailable('PromptReader cannot access this page. Try an ordinary website or check this extension’s site access.');
  }
  await chrome.tabs.sendMessage(tabId, { type: 'web-activate', mode }, { documentId });
  await actionMessage(tabId);
  return { ok: true };
}

function activate(tab, mode, frameId) {
  if (!Number.isInteger(tab?.id)) return;
  if (isChatGPT(tab.url) || youtubeVideoId(tab.url)) {
    return chrome.tabs.sendMessage(tab.id, { type: isChatGPT(tab.url) && mode === 'selection' ? 'selection' : 'latest' },
      { frameId: 0 }).then(() => ({ ok: true }), () => ({ error: 'Reload this page to reconnect its PromptReader player.' }));
  }
  const id = tab.id;
  const task = (activationTasks.get(id) ?? Promise.resolve())
    .then(() => activateWeb(tab, mode, frameId))
    .catch(async () => {
      const error = 'PromptReader could not open here. Reload this website and try again.';
      await actionMessage(id, error).catch(() => {});
      return { error };
    })
    .finally(() => { if (activationTasks.get(id) === task) activationTasks.delete(id); });
  activationTasks.set(id, task);
  return task;
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'open-reader' || Object.hasOwn(WEB_COMMANDS, command)) activate(tab, WEB_COMMANDS[command]);
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!Number.isInteger(tab?.id)) return;
  if (info.menuItemId === DIAGNOSTIC_MENU) {
    forward(tab.id, { type: 'diagnostics' });
  } else if (info.menuItemId === MENU && !info.frameId && isChatGPT(info.pageUrl) &&
      typeof info.selectionText === 'string') {
    forward(tab.id, { type: 'selection', text: info.selectionText });
  } else if (info.menuItemId === MENU || Object.hasOwn(WEB_MENU, info.menuItemId)) {
    activate(tab, info.menuItemId === MENU ? 'selection' : WEB_MENU[info.menuItemId], info.frameId);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.browserNetwork && changes.browserNetwork.newValue !== true) {
    enqueue(() => sendToEngine({ type: 'browser-network-revoked' })).catch(() => {});
  }
});

function dropTab(tabId) {
  enqueue(() => sendToEngine({ type: 'drop-tab', tabId })).catch(() => {});
}
chrome.tabs.onRemoved.addListener(tabId => {
  dropTab(tabId);
  chrome.storage.session.remove([panelKey(tabId), webDocumentKey(tabId), youtubeDismissalKey(tabId)]).catch(() => {});
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') {
    dropTab(tabId);
    actionMessage(tabId).catch(() => {});
  }
});

async function setupMessage(message, sender) {
  if (sender.url === POPUP && message.type === 'toolbar') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (message.tabId !== tab?.id) throw new Error('The active tab changed. Open the toolbar again.');
    if (!['open', 'selection', 'article', 'page'].includes(message.mode)) throw new Error('Unknown reader action.');
    return activate(tab, message.mode === 'open' ? undefined : message.mode);
  }
  if (sender.url.split('#')[0] !== WELCOME || !Number.isInteger(sender.tab?.id)) return;
  if (message.type === 'welcome-voices') {
    const { voices } = await sendToEngine({ type: 'browser-voices' }, true);
    const settings = await getSettings();
    const local = voices.filter(item => !item.network);
    return { voices: local, count: voices.length, voice: chooseBrowserVoice(local, settings.browserVoice, false), settings };
  }
  if (message.type === 'welcome-service') return inspectLocalService();
  if (message.type === 'welcome-complete') {
    if (!['completed', 'skipped'].includes(message.outcome)) throw new Error('Unknown onboarding action.');
    const patch = { onboarding: message.outcome };
    if (message.outcome === 'completed') {
      if (message.rate !== undefined) Object.assign(patch, { rate: playbackRate(message.rate), brainRotPreviousRate: null });
      if (typeof message.voice === 'string' && message.voice.startsWith('local:') && message.voice.length <= 512) patch.browserVoice = message.voice;
    }
    await chrome.storage.local.set(patch);
    return { ok: true };
  }
  if (message.type === 'welcome-preview' && typeof message.session === 'string' && /^[a-f0-9-]{36}$/.test(message.session)) {
    const owner = { tabId: sender.tab.id, session: message.session };
    if (message.stop) return enqueue(() => sendToEngine({ type: 'control', owner, action: 'close' }));
    if (typeof message.voice !== 'string' || !message.voice.startsWith('local:') || message.voice.length > 512) {
      throw new Error('Choose a local browser voice to preview.');
    }
    return enqueue(async () => sendToEngine({ type: 'open', owner, action: 'preview',
      text: 'Welcome to PromptReader. Listen at your own pace.',
      settings: { ...await getSettings(), provider: BROWSER, browserNetwork: false, voice: message.voice, rate: playbackRate(message.rate) },
    }, true));
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !message) return;
  if (sender.url === OFFSCREEN && !sender.tab) {
    if (message.type === 'engine-state') {
      forward(message.owner.tabId, message);
      return;
    }
    if (message.type === 'engine-preference') {
      const change = message.preference === 'voice' && typeof message.value === 'string'
        ? { [voicePreferenceKey(message.provider)]: message.value }
        : {};
      chrome.storage.local.set(change).then(() => reply({ ok: true }), error => reply({ error: error.message }));
      return true;
    }
    return;
  }
  if (message.target === 'setup' && (sender.url === POPUP || sender.url?.split('#')[0] === WELCOME)) {
    setupMessage(message, sender).then(reply, error => reply({ error: error.message }));
    return true;
  }
  // Chrome can keep the document's initial URL as sender.url after YouTube changes routes.
  // Authorize the dedicated content script by its origin and use the ID it read from the current route.
  const youtube = message.source === 'youtube' && sender.origin === YOUTUBE &&
    typeof message.video === 'string' && VIDEO_ID.test(message.video) ? message.video : undefined;
  const chatgpt = isChatGPT(sender.url);
  const web = message.source === 'web';
  if (message.target !== 'worker' || typeof message.type !== 'string' || message.type.length > 32 ||
      sender.frameId !== 0 || sender.documentLifecycle !== 'active' || !Number.isInteger(sender.tab?.id) ||
      !(web || youtube || chatgpt)) return;

  const run = async () => {
    const panel = panelKey(sender.tab.id);
    if (web) {
      const key = webDocumentKey(sender.tab.id);
      if (!webDocumentAllowed(sender, (await chrome.storage.session.get(key))[key])) {
        throw new Error('Activate PromptReader from the toolbar, context menu, or Chrome shortcut to read this page.');
      }
      if (['panel', 'auto-read'].includes(message.type)) throw new Error('Webpage reading requires a manual start.');
    }
    if (message.type === 'settings') {
      if (youtube && !web) {
        return enqueue(async () => {
          const key = youtubeDismissalKey(sender.tab.id);
          const [settings, previous] = await Promise.all([getSettings(), chrome.storage.session.get(key)]);
          if (previous[key] && previous[key] !== youtube) await chrome.storage.session.remove(key);
          return { settings, dismissedVideo: previous[key] === youtube ? youtube : undefined };
        });
      }
      const [settings, previous] = await Promise.all([getSettings(), chrome.storage.session.get(panel)]);
      return { settings, panelOpen: previous[panel] === true };
    }
    if (message.type === 'youtube-dismiss' && youtube && !web && message.video === youtube) {
      return enqueue(async () => {
        const key = youtubeDismissalKey(sender.tab.id);
        if (message.dismissed === true) await chrome.storage.session.set({ [key]: youtube });
        else await chrome.storage.session.remove(key);
        return { ok: true };
      });
    }
    if (message.type === 'panel' && typeof message.open === 'boolean') {
      if (message.open) await chrome.storage.session.set({ [panel]: true });
      else await chrome.storage.session.remove(panel);
      return { ok: true };
    }
    if (message.type === 'auto-read' && typeof message.enabled === 'boolean') {
      return enqueue(async () => {
        const { autoReadByProvider, provider, voice } = await getSettings();
        if (message.enabled && provider === BROWSER && voice?.startsWith('network:')) {
          throw new Error('Choose a local browser voice to use Auto-read.');
        }
        if (message.provider && message.provider !== provider) throw new Error('The speech provider changed. Try again.');
        await chrome.storage.local.set({
          autoReadByProvider: { ...autoReadByProvider, [provider]: message.enabled },
        });
        return { ok: true };
      });
    }
    if (message.type === 'probe') {
      const settings = await getSettings();
      try {
        const browser = settings.provider === BROWSER;
        const voices = browser ? (await sendToEngine({ type: 'browser-voices' }, true)).voices : await connectedVoices(settings.provider, { refresh: true });
        const voice = browser ? chooseBrowserVoice(voices, settings.voice, settings.browserNetwork) :
          chooseVoice(voices, settings.voice, settings.provider);
        const empty = { [BROWSER]: NO_BROWSER_VOICES, [ELEVEN]: 'No voices available for this ElevenLabs key.', [KOKORO]: NO_KOKORO_VOICES };
        const available = voices.length > 0 && (!browser || Boolean(voice));
        const error = !available ? empty[settings.provider] ?? NO_VOICES : !voice ? NO_ELEVEN_DEFAULT : '';
        return { voices, provider: settings.provider, voice, connection: available ? 'connected' : 'no-voices', error };
      } catch (error) {
        return { connection: error.kind ?? 'offline', voices: [], provider: settings.provider, error: error.message, providerError: error.providerError };
      }
    }
    if (message.type === 'idle-preference' || message.type === 'reader-preference') {
      return enqueue(async () => {
        const before = await getSettings();
        const speed = ['rate', 'brainRot'].includes(message.preference);
        const scoped = youtube && !web ? youtubePlaybackSettings(before, message.youtubeSpeed) : before;
        const patch = preferencePatch(message.preference, message.value, scoped);
        const temporary = youtube && !web && !before.youtube.rememberRate && speed;
        if (!temporary) await chrome.storage.local.set(patch);
        const settings = temporary ? before : await getSettings();
        const playback = youtube && !web ? youtubePlaybackSettings(settings, temporary ? patch : message.youtubeSpeed) : settings;
        if (message.type === 'reader-preference' && message.session) {
          const owner = { tabId: sender.tab.id, session: message.session };
          if (['provider', 'model', 'voiceSettings', 'preloadPaid', 'browserNetwork'].includes(message.preference)) {
            if (!web || settings.provider !== ELEVEN || message.allowCloud === true) {
              await sendToEngine({ type: 'reconfigure', owner, settings: playback });
            }
          } else if (speed) {
            await sendToEngine({ type: 'set-rate', owner, rate: playback.rate });
          }
        }
        return { ok: true, settings, youtubeSpeed: temporary ? patch : undefined };
      });
    }
    if (message.type?.startsWith('service-') && (await getSettings()).provider === BROWSER) return { ok: true };
    if (message.type === 'service-status') return { service: await serviceAction('status', { session: message.session }) };
    if (message.type === 'service-configure') {
      await serviceAction('configure', message.value);
      if (message.value?.cacheEnabled === false) await enqueue(() => sendToEngine({ type: 'clear-cache' }));
      return { service: await serviceAction('status', { session: message.session }) };
    }
    if (message.type === 'service-clear') {
      await serviceAction('clear');
      await enqueue(() => sendToEngine({ type: 'clear-cache' }));
      return { service: await serviceAction('status', { session: message.session }) };
    }
    if (message.type === 'options' || message.type === 'provider-status-page') {
      if (message.type === 'provider-status-page') await chrome.tabs.create({ url: WELCOME + '#providers' });
      else await chrome.runtime.openOptionsPage();
      return { ok: true };
    }
    if (typeof message.session !== 'string' || !/^[a-f0-9-]{36}$/.test(message.session)) {
      throw new Error('Invalid playback session.');
    }
    const owner = { tabId: sender.tab.id, session: message.session };
    if (message.action === 'seek' && (!Number.isSafeInteger(message.value?.index) ||
        message.value.index < 0 || !Number.isFinite(message.value.offset) ||
        message.value.offset < 0 || message.value.offset > 1)) {
      throw new Error('Invalid playback timeline position.');
    }
    if (message.type === 'open') {
      if (typeof message.text !== 'string' || !message.text.trim() || message.text.length > MAX_INPUT_LENGTH) {
        throw new Error('Select between 1 and 1,000,000 characters to read.');
      }
      if (!RESUME_ACTIONS.has(message.action) && message.action !== 'seek') throw new Error('Unknown playback action.');
      const startOffset = youtube ? message.startOffset : undefined;
      if (startOffset !== undefined && (!Number.isSafeInteger(startOffset) || startOffset < 0 || startOffset >= message.text.length)) {
        throw new Error('Invalid transcript start position.');
      }
      return enqueue(async () => {
        const settings = await getSettings();
        if (message.provider && message.provider !== settings.provider) {
          return { error: 'The speech provider changed. Check the provider before starting playback.' };
        }
        if (web && settings.provider === ELEVEN && message.allowCloud !== true) {
          throw new Error('Choose Allow ElevenLabs on this page before sending webpage text to ElevenLabs.');
        }
        if (message.automatic === true && (web || youtube || !settings.autoRead || !(await chrome.storage.session.get(panel))[panel])) {
          return { ok: true, ignored: true };
        }
        return sendToEngine({
          type: 'open', owner, text: message.text, action: message.action, index: message.index,
          value: message.value, resume: message.resume === true, startOffset,
          settings: youtube && !web ? youtubePlaybackSettings(settings, message.youtubeSpeed) : settings,
        }, true);
      });
    }
    if (message.type === 'control' && ACTIONS.has(message.action)) {
      return enqueue(async () => {
        const result = await sendToEngine({ type: 'control', owner, action: message.action, value: message.value });
        if (result?.missing && message.action === 'voice' &&
            typeof message.value === 'string') {
          const settings = await getSettings();
          await chrome.storage.local.set(preferencePatch('voice', message.value, settings));
        }
        return result;
      });
    }
    throw new Error('Unknown PromptReader request.');
  };
  run().then(reply, error => reply({ error: error.message }));
  return true;
});
