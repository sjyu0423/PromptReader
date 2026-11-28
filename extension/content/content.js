/* global promptReaderExtraction, promptReaderPlayer, PromptReaderAutoRead, promptReaderShortcut */
(() => {
  const extraction = promptReaderExtraction;
  const monitor = new PromptReaderAutoRead();
  const composerSelector = 'form[data-chatgpt-composer], form:has(#prompt-textarea), form:has([data-testid="prompt-textarea"])';
  const observedContent = `${extraction.watchSelector}, ${composerSelector}, [data-promptreader="speaker"]`;
  const sendSelector = '[data-testid="send-button"], button[aria-label="Send prompt"], button[aria-label="Send"]';
  const regenerateSelector = '[data-testid="regenerate-button"], [data-testid="regenerate-response-button"], ' +
    'button[aria-label="Regenerate"], button[aria-label="Retry response"], [role="menuitem"][aria-label="Try again"]';
  const buttons = new Map();
  const resumable = new Set(['toggle', 'retry', 'replaySentence', 'replayParagraph',
    'previousSentence', 'nextSentence', 'previousParagraph', 'nextParagraph', 'preview']);
  const corners = ['bottom-right', 'bottom-left', 'top-left', 'top-right'];
  const observedAttributes = ['class', 'style', 'hidden', 'inert', 'data-turn', 'aria-hidden', 'aria-busy', 'aria-label',
    'data-message-author-role', 'data-message-id', 'data-testid', 'data-is-streaming', 'data-streaming', 'data-state',
    'data-status', 'data-theme', 'disabled', 'data-content-search-unit-key', 'data-chatgpt-search-unit-key',
    'data-chatgpt-search-message-ids', 'data-content-search-turn-key', 'data-turn-key', 'data-conversation-role',
    'data-turn-id', 'data-talvt-turn-state', 'data-response-body', 'data-composer-trailing-controls', 'data-chatgpt-composer'];
  let url = location.pathname;
  let navigationKey = window.navigation?.currentEntry?.key;
  let responses = [];
  let staleTurns = new Map();
  let scheduled = false;
  let completionTimer;
  let autoRead;
  const sampleText = 'A clear voice makes the journey easier as we follow the lantern-lit path.';
  let providerId;
  let reader = {};
  let engineProvider;
  let usageKey;
  let service;
  let sourceResponse;
  let highlighted;
  let highlightedRange;
  let lastOccurrence = 0;
  let autoReadDefault;
  let panelTouched = false;
  let session;
  let text = '';
  let timeline;
  let markedSpeaker;
  let state = {};
  let connection;
  let connectionError;
  let voices = [];
  let selectedVoice;
  let minimized = false;
  let minimizedTouched = false;
  let corner = corners[0];
  let cornerTouched = false;
  let shortcuts = {};
  let visible = false;
  let notice = '';
  let latestError = '';
  let synthesisError;
  let voiceError;
  let probe = 0;
  let probing = false;
  let diagnostic = false;
  let counts = { detected: 0, completed: 0, streaming: 0 };
  const player = promptReaderPlayer.create(action);
  document.documentElement.append(player.host);

  const send = message => chrome.runtime.sendMessage({ target: 'worker', ...message });
  function errorMessage(error) {
    const message = error?.message;
    return !message || /Extension context invalidated|Receiving end does not exist|message port closed/i.test(message)
      ? 'PromptReader lost its extension connection. Refresh this ChatGPT tab and try again.' : message;
  }

  function render() {
    player.render({ visible, state, timeline, connection, connectionError, voices, selectedVoice, minimized, corner, notice,
      hasSession: Boolean(session), diagnostic, counts, latestError, synthesisError, voiceError, probing, autoRead, reader, service });
    updateCurrentSpeaker();
    updateTheme();
  }

  function setPanel(open) {
    panelTouched = true;
    if (open === visible) return;
    visible = open;
    send({ type: 'panel', open }).catch(() => {});
  }

  function reset() {
    const previous = session;
    session = undefined;
    text = '';
    timeline = undefined;
    sourceResponse = undefined;
    engineProvider = usageKey = undefined;
    lastOccurrence = 0;
    updateHighlight();
    state = { normalRate: state.normalRate };
    synthesisError = undefined;
    probe++;
    probing = false;
    notice = '';
    if (previous) send({ type: 'control', action: 'close', session: previous }).catch(() => {});
  }

  function signature(response) {
    return response.roots.map(root => {
      const value = root.textContent;
      return [value.length, value.slice(0, 64), value.slice(-64)].join(':');
    }).join('|');
  }

  function checkNavigation(navigationType) {
    const next = location.pathname;
    const nextKey = window.navigation?.currentEntry?.key;
    if (url === next) {
      navigationKey = nextKey;
      return;
    }
    const provisional = /^(.*\/c\/)local-chatgpt(?:%3a|:)[^/]+$/i.exec(url);
    const committed = /^(.*\/c\/)[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.exec(next);
    const replacedEntry = navigationType === 'replace' || (navigationKey && navigationKey === nextKey);
    navigationKey = nextKey;
    if (provisional && committed && provisional[1] === committed[1] && replacedEntry) {
      // ChatGPT replaces its temporary conversation URL once the first prompt gets a server ID.
      // The DOM and the pending generation still belong to the same conversation.
      url = next;
      return;
    }
    const startingConversation = !url.includes('/c/') && next.includes('/c/') &&
      monitor.recentSubmission(performance.now());
    url = next;
    staleTurns = new Map(responses.filter(response => !startingConversation || eligible(response))
      .map(response => [response.turn, response.signature]));
    monitor.reset(startingConversation);
    clearTimeout(completionTimer);
    reset();
    render();
  }

  function updateHighlight() {
    if (!CSS.highlights) return;
    const target = sourceResponse && responses.find(item =>
      item.turn === sourceResponse.turn || sourceResponse.identity && item.identity === sourceResponse.identity);
    const key = target && state?.segment && !['idle', 'ended'].includes(state.status)
      ? [target.turn, state.index, lastOccurrence, state.segment] : undefined;
    if (key && highlighted?.every((value, index) => value === key[index]) && highlightedRange?.startContainer.isConnected) return;
    if (!key && !highlighted) return;
    CSS.highlights.delete('promptreader-current-sentence');
    highlighted = highlightedRange = undefined;
    if (!key) return;
    const range = extraction.sentenceRange(target, state.segment, lastOccurrence);
    if (!range) return;
    CSS.highlights.set('promptreader-current-sentence', new Highlight(range));
    highlighted = key;
    highlightedRange = range;
    if (reader.autoScroll) {
      const rect = range.getBoundingClientRect();
      if (rect.height && (rect.top < 0 || rect.bottom > innerHeight)) {
        range.startContainer.parentElement.scrollIntoView({ block: 'center', behavior: 'auto' });
      }
    }
  }

  function applySettings(settings) {
    const changed = providerId && providerId !== settings.providerId;
    if (changed) synthesisError = voiceError = undefined;
    reader = settings;
    autoRead = settings.autoRead;
    providerId = settings.providerId;
    autoReadDefault = settings.autoReadDefault;
    if (changed && engineProvider !== settings.provider) {
      probe++;
      probing = false;
      voices = [];
      selectedVoice = settings.voice;
      connection = 'connecting';
      connectionError = '';
    }
    if (!session) state = { ...state, normalRate: settings.rate };
    render();
    return changed;
  }

  async function modifyPreference(preference, value) {
    const result = await send({ type: 'reader-preference', preference, value, session });
    if (!result?.settings) throw new Error(result?.error || 'Could not save the reader preference.');
    if (preference === 'rate' || preference === 'brainRot') {
      const rate = result.settings.rate;
      state = { ...state, normalRate: rate, rate: state.replay ? state.rate : rate };
    }
    const changed = applySettings(result.settings);
    if (changed && !session) await checkService();
  }

  async function serviceStatus(type, value) {
    if (providerId === 'browser-tts') return;
    const result = await send({ type, value, session });
    if (!result?.service) throw new Error(result?.error || 'Restart the local service to enable M2 settings.');
    service = result.service;
    render();
  }

  function eligible(response) {
    return response.status === 'complete';
  }

  async function checkService() {
    if (probing) return;
    const ticket = ++probe;
    probing = true;
    if (!session) connection = 'connecting';
    render();
    let result;
    try {
      result = await send({ type: 'probe' });
      if (!result?.connection) throw new Error(result?.error || 'Reload this ChatGPT tab and try PromptReader again.');
    } catch (error) {
      result = { connection: 'offline', voices: [], error: errorMessage(error) };
    }
    if (ticket !== probe) return;
    probing = false;
    if (result.provider && result.provider !== providerId) return;
    connection = result.connection;
    connectionError = result.error;
    voiceError = result.providerError;
    voices = result.voices;
    if (!session || !selectedVoice) selectedVoice = result.voice;
    if (result.error) latestError = result.error;
    render();
  }

  function makeSpeaker(turn) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.promptreader = 'speaker';
    button.append(promptReaderPlayer.icon('sound'));
    button.addEventListener('click', event => {
      if (!event.isTrusted) return;
      event.stopPropagation();
      scan();
      readResponse(responses.find(response => response.turn === turn));
    });
    return button;
  }

  function updateCurrentSpeaker() {
    const active = ['playing', 'loading', 'paused'].includes(state.status) && sourceResponse
      ? buttons.get(sourceResponse.turn) : undefined;
    if (active === markedSpeaker) return;
    if (markedSpeaker) {
      markedSpeaker.removeAttribute('aria-current');
      markedSpeaker.title = markedSpeaker.dataset.idleLabel;
      markedSpeaker.setAttribute('aria-label', markedSpeaker.title);
    }
    if (active) {
      active.setAttribute('aria-current', 'true');
      active.title = 'Current PromptReader response. Restart response';
      active.setAttribute('aria-label', active.title);
    }
    markedSpeaker = active;
  }

  const systemTheme = matchMedia('(prefers-color-scheme: light)');
  function updateTheme() {
    if (reader.theme !== 'auto') {
      player.host.dataset.theme = reader.theme ?? 'dark';
      return;
    }
    const root = document.documentElement;
    const theme = root.dataset.theme ?? (root.classList.contains('dark') ? 'dark' :
      root.classList.contains('light') ? 'light' : getComputedStyle(root).colorScheme);
    player.host.dataset.theme = ['light', 'dark'].includes(theme) ? theme : systemTheme.matches ? 'light' : 'dark';
  }
  systemTheme.addEventListener('change', updateTheme);

  function scan(dispatchAutomatic = false) {
    checkNavigation();
    updateTheme();
    const available = extraction.responses(document);
    const connected = new Set(available.map(response => response.turn));
    for (const turn of staleTurns.keys()) {
      if (!connected.has(turn)) staleTurns.delete(turn);
    }
    responses = available.filter(response => {
      response.signature = signature(response);
      const stale = staleTurns.get(response.turn);
      if (stale !== response.signature) {
        staleTurns.delete(response.turn);
        return true;
      }
      return false;
    });
    const current = new Set(responses.map(response => response.turn));
    for (const [turn, button] of buttons) {
      if (current.has(turn) && turn.contains(button)) continue;
      button.remove();
      buttons.delete(turn);
    }
    const previousCounts = counts;
    counts = { detected: responses.length, completed: 0, streaming: 0 };
    const stopping = extraction.composerStopping(document);
    for (const response of responses) {
      response.turnStreaming = extraction.isTurnStreaming(response);
      response.status = extraction.status(response, responses, document, stopping, response.turnStreaming);
      if (response.status === 'complete') counts.completed++;
      if (response.status === 'streaming') counts.streaming++;
      const ready = eligible(response);
      const button = buttons.get(response.turn) ?? makeSpeaker(response.turn);
      buttons.set(response.turn, button);
      const nativeAction = response.turn.querySelector('button[data-testid="copy-turn-action-button"]') ??
        [...response.turn.querySelectorAll('button[aria-label="Copy"]')]
          .find(candidate => !response.roots.some(root => root.contains(candidate)));
      const toolbar = nativeAction?.closest('[role="group"], [data-testid="turn-action-bar"]');
      const anchor = toolbar && response.turn.contains(toolbar) ? toolbar : response.turn;
      if (button.parentElement !== anchor) anchor.append(button);
      const label = ready ? 'Read this response with PromptReader' : response.status === 'streaming'
        ? 'PromptReader is waiting for this response to finish' : 'PromptReader could not confirm this response is complete';
      if (button.dataset.idleLabel !== label) {
        button.dataset.idleLabel = label;
        if (markedSpeaker !== button) {
          button.title = label;
          button.setAttribute('aria-label', label);
        }
        button.setAttribute('aria-disabled', String(!ready));
      }
    }
    updateCurrentSpeaker();
    if (visible && (counts.detected !== previousCounts.detected || counts.completed !== previousCounts.completed ||
        counts.streaming !== previousCounts.streaming)) render();

    updateHighlight();
    clearTimeout(completionTimer);
    const { ready, delay } = monitor.scan(responses, visible && autoRead === true,
      performance.now(), dispatchAutomatic, providerId === 'elevenlabs');
    if (delay !== undefined) completionTimer = setTimeout(() => scan(true), delay);
    if (ready) {
      const source = extraction.extract(ready);
      if (source.trim()) start(source, true, ready);
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scan(true);
    });
  }

  function showNotice(message, error = true) {
    setPanel(true);
    notice = message;
    if (error) latestError = message;
    if (!session) {
      minimized = false;
      minimizedTouched = true;
    }
    render();
    if (!session && !probing && (!connection || connection === 'connecting')) checkService();
  }

  function readResponse(response) {
    if (!response || !eligible(response)) {
      showNotice(response?.status === 'unconfirmed'
        ? 'PromptReader could not confirm completion. Once the answer is finished, select visible text and use the Chrome context menu.'
        : 'Wait for the assistant response to finish before reading it.');
      return;
    }
    const extracted = extraction.extract(response);
    if (!extracted.trim()) {
      showNotice('This response has no readable text. Select visible text and use the context menu.');
      return;
    }
    monitor.handled(response);
    start(extracted, false, response);
  }

  function readLatest() {
    scan();
    const response = responses.findLast(eligible);
    if (response) readResponse(response);
    else if (!counts.detected) {
      showNotice('No assistant responses detected. Open a conversation with an answer or wait for the current conversation to finish loading. If the answer is visible, select its text and use the Chrome context menu.');
    } else if (counts.streaming) {
      showNotice('No completed response yet. Wait for ChatGPT to finish, then choose Read latest.');
    } else {
      showNotice('PromptReader found answers but could not confirm completion. If an answer is finished, select its text and use the Chrome context menu.');
    }
  }

  function readSelection(value) {
    scan();
    const selected = getSelection();
    const ranges = Array.from({ length: selected?.rangeCount ?? 0 }, (_, index) => selected.getRangeAt(index));
    const seen = new Map(responses.map(response => [response.turn, response.status]));
    const incomplete = extraction.responses(document).some(response =>
      (!seen.has(response.turn) || seen.get(response.turn) === 'streaming') &&
      response.roots.some(root => ranges.some(range => range.intersectsNode(root))));
    if (incomplete) showNotice('Wait for the selected assistant response to finish.');
    else if (value.trim()) start(value);
    else showNotice('Select some text on the page, then choose Read selected text again.');
  }

  async function openPlayback(actionName, index = 0, automatic = false, value, resume = false) {
    const mark = session;
    const result = await send({ type: 'open', session: mark, text, action: actionName, index, automatic,
      value, resume, provider: providerId });
    if (mark !== session) return;
    if (result?.ignored) {
      reset();
      render();
      return;
    }
    if (!result?.ok) throw new Error(result?.error || 'Reload this ChatGPT tab and retry PromptReader.');
    if (result.timeline) {
      timeline = { text, segments: result.timeline };
      render();
    }
  }

  function start(value, automatic = false, response, actionName = 'toggle') {
    if (value.length > 1_000_000) {
      showNotice('This selection exceeds 1,000,000 characters. Select a shorter passage to read.');
      return;
    }
    reset();
    session = crypto.randomUUID();
    text = value;
    sourceResponse = response;
    setPanel(true);
    connection = 'connecting';
    connectionError = '';
    notice = providerId === 'browser-tts' ? 'Checking browser voices…' : 'Connecting to the local voice service…';
    render();
    const mark = session;
    openPlayback(actionName, 0, automatic).catch(error => {
      if (mark !== session) return;
      showNotice(errorMessage(error));
    });
  }

  function openDiagnostics() {
    diagnostic = true;
    setPanel(true);
    minimized = false;
    minimizedTouched = true;
    scan();
    render();
    checkService();
  }

  async function action(name, value) {
    const actionSession = session;
    try {
      if (name === 'close') {
        setPanel(false);
        scan();
        reset();
        render();
        return;
      }
      if (name === 'autoRead') {
        // Bring the baseline up to date before turning the preference on.
        if (value) scan();
        const previous = autoRead;
        autoRead = value;
        if (!value) scan();
        render();
        try {
          const result = await send({ type: 'auto-read', enabled: value, provider: providerId });
          if (!result?.ok) throw new Error(result?.error || 'Could not save Auto-read.');
        } catch (error) {
          if (autoRead === value) autoRead = previous;
          throw error;
        }
        return;
      }
      if (name === 'minimize') {
        minimizedTouched = true;
        minimized = !minimized;
        render();
        await chrome.storage.local.set({ minimized });
        return;
      }
      if (name === 'position') {
        cornerTouched = true;
        corner = corners[(corners.indexOf(corner) + 1) % corners.length];
        render();
        await chrome.storage.local.set({ corner });
        return;
      }
      if (name === 'options' || name === 'providerStatus') {
        const result = await send({ type: name === 'options' ? 'options' : 'provider-status-page' });
        if (result?.error) throw new Error(result.error);
        return;
      }
      if (name === 'diagnostics') {
        if (!diagnostic) openDiagnostics();
        else { diagnostic = false; render(); }
        return;
      }
      if (name === 'showDiagnostics') { openDiagnostics(); return; }
      if (name === 'checkService' || name === 'reconnect' && !session) { scan(); await checkService(); return; }
      if (['provider', 'model', 'voiceSettings', 'browserNetwork', 'favorite', 'autoScroll', 'preloadPaid', 'rate', 'brainRot', 'theme'].includes(name)) {
        await modifyPreference(name, value);
        return;
      }
      if (['service-status', 'service-configure', 'service-clear'].includes(name)) {
        await serviceStatus(name, value);
        return;
      }
      if (!session && name === 'preview') {
        start(sampleText, false, undefined, 'preview');
        return;
      }
      if (name === 'latest' || (!session || state.previewOnly) && name === 'toggle') { readLatest(); return; }
      if (!session) {
        if (name === 'retry') { await checkService(); return; }
        if (name === 'voice') {
          const result = await send({ type: 'idle-preference', preference: name, value });
          if (!result?.ok) throw new Error(result?.error || 'Could not save the preference. Reload this ChatGPT tab.');
          if (session) return;
          selectedVoice = value;
          render();
        }
        return;
      }
      const mark = session;
      const resume = state.status === 'playing' || state.status === 'loading';
      const result = await send({ type: 'control', session: mark, action: name, value });
      if (mark !== session) return;
      if (result?.error) throw new Error(result.error);
      if (result?.missing) {
        if (name === 'reconnect') return await checkService();
        if (name === 'seek') {
          await openPlayback(name, 0, false, value, resume);
        } else if (resumable.has(name)) {
          const index = state.status === 'ended' && name === 'toggle' ? 0 : state.index;
          await openPlayback(name, index);
        } else {
          if (name === 'stop') state = { ...state, status: 'idle', index: 0, paragraph: 0,
            position: 0, rate: state.normalRate, replay: null, error: '', segment: '' };
          if (name === 'voice') selectedVoice = value;
          render();
        }
      }
    } catch (error) {
      if (actionSession === session) showNotice(errorMessage(error));
    }
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || !message) return;
    if (message.type === 'latest') readLatest();
    if (message.type === 'diagnostics') openDiagnostics();
    if (message.type === 'selection') readSelection(typeof message.text === 'string' ? message.text : getSelection()?.toString() ?? '');
    if (message.type !== 'engine-state' || message.owner?.session !== session) return;
    if (message.replaced) {
      reset();
      showNotice('Playback moved to another ChatGPT tab. Select a response to play it here.', false);
      return;
    }
    engineProvider = message.provider;
    state = { ...message.state, segment: message.segment, awaitingPlayback: message.awaitingPlayback,
      estimate: message.estimate, needsApproval: message.needsApproval, cacheResult: message.cacheResult,
      previewing: message.previewing, previewOnly: message.previewOnly };
    lastOccurrence = message.occurrence ?? 0;
    updateHighlight();
    const nextUsageKey = `${session}:${state.index}:${state.status}:${state.previewing}`;
    if (player.advancedOpen() && nextUsageKey !== usageKey && !['loading', 'idle'].includes(state.status)) {
      usageKey = nextUsageKey;
      serviceStatus('service-status').catch(() => {});
    }
    connection = message.connection;
    connectionError = message.connectionError;
    synthesisError = message.synthesisError;
    if (message.connection !== 'connecting') voiceError = message.voiceError;
    if (message.connection !== 'connecting' || message.voices.length) voices = message.voices;
    if (typeof message.voice === 'string') selectedVoice = message.voice;
    if (state.error || connectionError) latestError = state.error || connectionError;
    notice = '';
    render();
  });

  function restoreSettings(restorePanel = false) {
    send({ type: 'settings' }).then(result => {
      if (!result?.settings) return;
      const settings = result.settings;
      shortcuts = settings.shortcuts;
      const providerChanged = applySettings(settings);
      if (!minimizedTouched) minimized = settings.minimized;
      if (!cornerTouched) corner = settings.corner;
      if (!session && state.normalRate === undefined) state = { ...state, normalRate: settings.rate };
      if (restorePanel || !panelTouched) visible = result.panelOpen;
      render();
      if (visible) {
        scan();
        if (!connection || providerChanged && !session) checkService();
      }
    }).catch(() => {});
  }
  restoreSettings();
  promptReaderPlayer.watchRecovery(() => visible && connection === 'offline' &&
    ['macos-say-wav-v1', 'kokoro-v1.0-fp16'].includes(providerId), () => action('reconnect'));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.shortcuts) shortcuts = changes.shortcuts.newValue ?? {};
    if (changes.theme) {
      reader = { ...reader, theme: changes.theme.newValue };
      render();
    }
    if ((!session && (changes.provider || changes.rate || changes.brainRotPreviousRate)) ||
        (providerId === 'browser-tts' && (changes.browserVoice || changes.browserNetwork))) restoreSettings();
    if (changes.autoReadByProvider && providerId) {
      const setting = changes.autoReadByProvider.newValue?.[providerId];
      const next = typeof setting === 'boolean' ? setting : autoReadDefault;
      if (next !== autoRead) {
        if (next) scan();
        autoRead = next;
        if (!next) scan();
        render();
      }
    }
  });

  function registerSubmission(regenerate = false) {
    if (!visible) return;
    scan();
    monitor.submitted(performance.now(), regenerate);
  }

  document.addEventListener('click', event => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const control = event.target.closest('button, [role="menuitem"]');
    if (control?.matches(regenerateSelector) ||
        control?.matches('[role="menuitem"]') && /^(Regenerate|Try again)$/.test(control.textContent.trim())) {
      registerSubmission(true);
    }
    else if (control?.matches(sendSelector) && control.closest(composerSelector)) registerSubmission();
  }, true);
  document.addEventListener('submit', event => {
    if (providerId !== 'elevenlabs' && event.isTrusted && event.target instanceof HTMLFormElement && event.target.matches(composerSelector)) {
      registerSubmission();
    }
  }, true);

  document.addEventListener('keydown', event => {
    if (event.isTrusted && event.key === 'Enter' && !event.isComposing && !event.repeat &&
        !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey &&
        event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('textarea')) &&
        event.target.closest(composerSelector) && (event.target.value ?? event.target.textContent).trim()) {
      registerSubmission();
    }
    const match = promptReaderShortcut(event, shortcuts);
    if (!match || (!session && match !== 'latest' && !(match === 'brainRot' && visible))) return;
    event.preventDefault();
    event.stopPropagation();
    action(match);
  }, true);

  const observer = new MutationObserver(records => {
    if (records.some(record => {
      const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      if (!target || target.closest('[data-promptreader]')) return false;
      if (record.type === 'characterData') return visible && autoRead && Boolean(target.closest(extraction.watchSelector));
      if (record.type === 'attributes') {
        if (target === document.documentElement && visible) updateTheme();
        if (target === document.documentElement &&
            ['class', 'style', 'data-theme'].includes(record.attributeName)) return false;
        return Boolean(target.closest(observedContent) || target.querySelector(extraction.watchSelector));
      }
      if (target.closest(observedContent)) {
        return [...record.addedNodes, ...record.removedNodes].some(item =>
          item.nodeType !== Node.ELEMENT_NODE || !item.matches('[data-promptreader]'));
      }
      return [...record.addedNodes, ...record.removedNodes].some(item =>
        item.nodeType === Node.ELEMENT_NODE && (item.matches(observedContent) || item.querySelector(observedContent)));
    })) schedule();
  });
  observer.observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: observedAttributes,
  });
  window.navigation?.addEventListener('currententrychange', event => {
    checkNavigation(event.navigationType);
    schedule();
  });
  window.addEventListener('popstate', () => { checkNavigation(); schedule(); });
  window.addEventListener('pagehide', () => {
    observer.disconnect();
    reset();
    visible = false;
    monitor.reset();
    clearTimeout(completionTimer);
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      observer.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: observedAttributes,
      });
      restoreSettings(true);
    }
    schedule();
  });
  scan();
})();
