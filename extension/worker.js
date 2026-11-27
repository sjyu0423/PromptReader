import { MAX_INPUT_LENGTH } from '../public/core/ingestion.js';
import { REPLAY_RATE } from '../public/core/preferences.js';
import { ELEVEN, KOKORO, voicePreferenceKey } from '../public/core/voices.js';
import { getSettings, preferencePatch } from './settings.js';
import { chooseVoice, providerFor, NO_VOICES, NO_KOKORO_VOICES, NO_ELEVEN_DEFAULT, serviceAction } from './extension-provider.js';

const CHATGPT = 'https://chatgpt.com/*';
const MENU = 'promptreader-selection';
const DIAGNOSTIC_MENU = 'promptreader-diagnostics';
const OFFSCREEN = chrome.runtime.getURL('extension/offscreen.html');
const ACTIONS = new Set(['toggle', 'stop', 'previousSentence', 'nextSentence', 'previousParagraph',
  'nextParagraph', 'replaySentence', 'replayParagraph', 'voice', 'retry', 'close', 'approve', 'preview', 'seek']);
const panelKey = tabId => `promptreader.panel.${tabId}`;
const RESUME_ACTIONS = new Set(['toggle', 'retry', 'replaySentence', 'replayParagraph',
  'previousSentence', 'nextSentence', 'previousParagraph', 'nextParagraph', 'preview']);
let queue = Promise.resolve();

function isChatGPT(url) {
  try { return new URL(url).origin === 'https://chatgpt.com'; } catch { return false; }
}

function isYouTubeWatch(url) {
  try {
    const page = new URL(url);
    return page.origin === 'https://www.youtube.com' && page.pathname === '/watch' &&
      /^[\w-]{11}$/.test(page.searchParams.get('v') ?? '');
  } catch { return false; }
}

function forward(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message, { frameId: 0 }).catch(() => {});
}

async function sendToEngine(message, create = false) {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [OFFSCREEN] });
  if (!contexts.length) {
    if (!create) return { missing: true };
    await chrome.offscreen.createDocument({
      url: 'extension/offscreen.html',
      reasons: ['AUDIO_PLAYBACK', 'BLOBS'],
      justification: 'Play local speech in one shared session and create audio Blob URLs.',
    });
  }
  try {
    return await chrome.runtime.sendMessage({ target: 'engine', ...message });
  } catch (error) {
    // Chrome can close an idle offscreen document between the context query and dispatch.
    const active = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [OFFSCREEN] });
    if (!active.length && !create) return { missing: true };
    throw error;
  }
}

function enqueue(operation) {
  const next = queue.then(operation);
  queue = next.catch(() => {});
  return next;
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: MENU,
    title: 'Read selected text with PromptReader',
    contexts: ['selection'],
    documentUrlPatterns: [CHATGPT],
  });
  chrome.contextMenus.create({
    id: DIAGNOSTIC_MENU,
    title: 'Open PromptReader diagnostics',
    contexts: ['action'],
    documentUrlPatterns: [CHATGPT],
  });
  await chrome.storage.local.set({ replayRate: REPLAY_RATE });
});

chrome.action.onClicked.addListener(tab => {
  if (Number.isInteger(tab.id)) forward(tab.id, { type: 'latest' });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!Number.isInteger(tab?.id)) return;
  if (info.menuItemId === DIAGNOSTIC_MENU) {
    forward(tab.id, { type: 'diagnostics' });
  }
  if (info.menuItemId === MENU && !info.frameId && isChatGPT(info.pageUrl) &&
      typeof info.selectionText === 'string') {
    forward(tab.id, { type: 'selection', text: info.selectionText });
  }
});
function dropTab(tabId) {
  enqueue(() => sendToEngine({ type: 'drop-tab', tabId })).catch(() => {});
}
chrome.tabs.onRemoved.addListener(tabId => {
  dropTab(tabId);
  chrome.storage.session.remove(panelKey(tabId)).catch(() => {});
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') dropTab(tabId);
});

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
  const youtube = isYouTubeWatch(sender.url);
  if (message.target !== 'worker' || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
      !(youtube || isChatGPT(sender.url))) return;

  const run = async () => {
    const panel = panelKey(sender.tab.id);
    if (message.type === 'settings') {
      const [settings, previous] = await Promise.all([getSettings(), chrome.storage.session.get(panel)]);
      return { settings, panelOpen: previous[panel] === true };
    }
    if (message.type === 'panel' && typeof message.open === 'boolean') {
      if (message.open) await chrome.storage.session.set({ [panel]: true });
      else await chrome.storage.session.remove(panel);
      return { ok: true };
    }
    if (message.type === 'auto-read' && typeof message.enabled === 'boolean') {
      return enqueue(async () => {
        const { autoReadByProvider, provider } = await getSettings();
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
        const voices = await providerFor(settings.provider).listVoices(true);
        const voice = chooseVoice(voices, settings.voice, settings.provider);
        const empty = { [ELEVEN]: 'No voices available for this ElevenLabs key.', [KOKORO]: NO_KOKORO_VOICES };
        const error = !voices.length ? empty[settings.provider] ?? NO_VOICES : !voice ? NO_ELEVEN_DEFAULT : '';
        return { voices, provider: settings.provider, voice, connection: voices.length ? 'connected' : 'no-voices', error };
      } catch (error) {
        return { connection: 'offline', voices: [], provider: settings.provider, error: error.message, providerError: error.providerError };
      }
    }
    if (message.type === 'idle-preference' || message.type === 'reader-preference') {
      return enqueue(async () => {
        const before = await getSettings();
        await chrome.storage.local.set(preferencePatch(message.preference, message.value, before));
        const settings = await getSettings();
        if (message.type === 'reader-preference' && message.session) {
          const owner = { tabId: sender.tab.id, session: message.session };
          if (['provider', 'model', 'voiceSettings', 'preloadPaid'].includes(message.preference)) {
            await sendToEngine({ type: 'reconfigure', owner, settings });
          } else if (['rate', 'brainRot'].includes(message.preference)) {
            await sendToEngine({ type: 'set-rate', owner, rate: settings.rate });
          }
        }
        return { ok: true, settings };
      });
    }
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
    if (message.type === 'options') {
      await chrome.runtime.openOptionsPage();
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
        if (message.automatic === true && (youtube || !settings.autoRead || !(await chrome.storage.session.get(panel))[panel])) {
          return { ok: true, ignored: true };
        }
        return sendToEngine({
          type: 'open', owner, text: message.text, action: message.action, index: message.index,
          value: message.value, resume: message.resume === true, startOffset, settings,
        }, true);
      });
    }
    if (message.type === 'control' && ACTIONS.has(message.action)) {
      return enqueue(async () => {
        const result = await sendToEngine({ type: 'control', owner, action: message.action, value: message.value });
        if (result?.missing && message.action === 'voice' &&
            typeof message.value === 'string' && message.value.length <= 128) {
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
