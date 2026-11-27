/* global promptReaderWebExtraction, promptReaderPlayer, promptReaderShortcut */
(() => {
  if (globalThis.promptReaderWebContent) return;
  globalThis.promptReaderWebContent = true;

  const limit = 1_000_000;
  const paid = 'elevenlabs';
  const sample = 'A clear voice makes the journey easier as we follow the lantern-lit path.';
  const modes = new Set(['selection', 'article', 'page']);
  const preferences = new Set(['provider', 'model', 'voiceSettings', 'browserNetwork', 'favorite', 'autoScroll', 'preloadPaid', 'rate', 'brainRot', 'theme']);
  const resumable = new Set(['toggle', 'retry', 'preview', 'seek', 'previousSentence', 'nextSentence',
    'previousParagraph', 'nextParagraph', 'replaySentence', 'replayParagraph']);
  const navigation = new Set(['previousSentence', 'nextSentence', 'previousParagraph', 'nextParagraph']);
  const corners = ['bottom-right', 'bottom-left', 'top-left', 'top-right'];
  const highlightName = 'promptreader-current-sentence';
  const player = promptReaderPlayer.create(action, { webpage: true });
  player.host.dataset.promptreader = 'web-player';
  const send = async message => {
    const result = await chrome.runtime.sendMessage({ target: 'worker', source: 'web', ...message });
    if (result?.error && message.type !== 'probe') throw new Error(result.error);
    if (!result) throw new Error('PromptReader lost its connection. Reopen it from the Chrome toolbar.');
    return result;
  };

  let visible = false;
  let reader = {};
  let storedSettings = reader;
  let source;
  let timeline;
  let session;
  let state = {};
  let diagnostic = false;
  let service;
  let connection = {};
  let error = '';
  let notice = '';
  let allowCloud = false;
  let savedSelection;
  let revision = 0;
  let settingsTicket = 0;
  let opening = Promise.resolve();
  let highlightIndex;
  let path = location.pathname + location.search;
  const blocked = () => reader.provider === paid && !allowCloud;
  const playing = () => ['playing', 'loading'].includes(state.status);

  function render() {
    player.host.dataset.theme = reader.theme === 'auto'
      ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : reader.theme ?? 'dark';
    player.render({ ...connection, visible, reader, state: { normalRate: reader.rate, ...state },
      timeline, hasSession: Boolean(session), minimized: reader.minimized, corner: reader.corner ?? corners[0],
      diagnostic, service, cloudBlocked: blocked(),
      webpageInfo: source ?? { title: document.title.trim() || location.hostname, source: location.hostname },
      notice: error || (blocked() ? 'Allow ElevenLabs before sending this page’s text.' :
        notice || (!source ? 'Choose what to read on this page.' : '')), latestError: error || connection.connectionError,
      connectionError: error || connection.connectionError });
  }

  function highlight() {
    if (!CSS.highlights) return;
    const index = timeline && source && !state.previewing && !['idle', 'ended'].includes(state.status) ? state.index : undefined;
    if (index === highlightIndex) return;
    highlightIndex = index;
    CSS.highlights.delete(highlightName);
    const segment = timeline?.segments[index];
    if (!segment) return;
    const [from, to] = segment;
    const raw = source.text.slice(from, to);
    const ranges = promptReaderWebExtraction.ranges(source, to - raw.trimStart().length, from + raw.trimEnd().length, document);
    if (!ranges.length) return;
    CSS.highlights.set(highlightName, new Highlight(...ranges));
    if (reader.autoScroll) {
      const first = ranges[0];
      const rect = first.getBoundingClientRect();
      if (rect.height && (rect.top < 0 || rect.bottom > innerHeight)) {
        first.startContainer.parentElement.scrollIntoView({ block: 'center' });
      }
    }
  }

  function releaseSession() {
    const previous = session;
    session = undefined;
    if (previous) send({ type: 'control', session: previous, action: 'close' }).catch(() => {});
  }

  function close() {
    if (!visible) return;
    ++revision;
    visible = false;
    releaseSession();
    timeline = source = savedSelection = undefined;
    state = {};
    connection = {};
    error = notice = '';
    allowCloud = diagnostic = false;
    highlight();
    render();
    player.host.remove();
  }

  async function configure() {
    const ticket = ++settingsTicket;
    const { settings } = await send({ type: 'settings' });
    if (ticket !== settingsTicket || !visible) return;
    storedSettings = settings;
    // A different tab can change the global provider. Keep an active session on its current provider.
    if (session && reader.provider !== settings.provider) {
      const { rate, brainRotPreviousRate, theme, shortcuts, minimized, corner, autoScroll } = settings;
      reader = { ...reader, rate, brainRotPreviousRate, theme, shortcuts, minimized, corner, autoScroll };
    } else reader = settings;
    render();
    return true;
  }

  function fail(cause) {
    error = cause.message || 'PromptReader could not read this page. Reopen it from the toolbar.';
    render();
  }

  async function openPlayback(command, { index, value, resume } = {}) {
    const mark = session ??= crypto.randomUUID();
    const text = command === 'preview' && !source ? sample : source.text;
    const request = { type: 'open', session: mark, text, action: command, index, value, resume,
      provider: reader.provider, allowCloud };
    const next = opening.then(() => session === mark ? send(request) : undefined);
    opening = next.catch(() => {});
    const result = await next;
    if (!result || mark !== session) return;
    if (!result.ok) throw new Error('PromptReader could not start reading this page.');
    if (result.timeline && source) timeline = { text, segments: result.timeline };
    highlight();
    render();
  }

  async function readMode(mode) {
    let next;
    try {
      next = promptReaderWebExtraction.read(document, mode, savedSelection);
      if (mode === 'selection') savedSelection = undefined;
      if (next.text.length > limit) {
        throw new Error('This content exceeds 1,000,000 characters. Select a shorter passage to read it without omissions.');
      }
    } catch (cause) {
      // Leave the current session intact if the new reading mode cannot extract text.
      fail(cause);
      return;
    }
    ++revision;
    releaseSession();
    if (reader.provider !== storedSettings.provider) allowCloud = false;
    reader = { ...storedSettings, minimized: reader.minimized };
    error = '';
    connection = {};
    notice = next.fallback ? 'No main article found. Reading visible page content.' : '';
    source = next;
    timeline = undefined;
    state = {};
    highlight();
    render();
    if (!blocked()) await openPlayback('toggle');
  }

  async function activate(mode) {
    const ticket = revision;
    const openingPanel = !visible;
    if (openingPanel) {
      visible = true;
      document.documentElement.append(player.host);
    }
    const selection = getSelection();
    savedSelection = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0).cloneRange() : undefined;
    error = '';
    if (mode) reader = { ...reader, minimized: false };
    render();
    try {
      if (await configure() && visible && revision === ticket) {
        if (openingPanel || mode) {
          reader = { ...reader, minimized: false };
          render();
        }
        if (mode) await readMode(mode);
        else if (!session && reader.provider === 'browser-tts') action('checkService');
      }
    } catch (cause) {
      if (visible && revision === ticket) fail(cause);
    }
  }

  async function action(name, value) {
    let ticket = revision;
    try {
      if (name === 'close') return close();
      error = '';
      if (modes.has(name)) {
        const pending = readMode(name);
        ticket = revision;
        return await pending;
      }
      if (name === 'options' || name === 'providerStatus') {
        return await send({ type: name === 'options' ? 'options' : 'provider-status-page' });
      }
      if (name === 'position' || name === 'minimize') {
        const patch = name === 'minimize' ? { minimized: !reader.minimized } :
          { corner: corners[(corners.indexOf(reader.corner) + 1) % corners.length] };
        reader = { ...reader, ...patch };
        render();
        return await chrome.storage.local.set(patch);
      }
      if (name === 'diagnostics' || name === 'showDiagnostics') {
        diagnostic = name === 'showDiagnostics' || !diagnostic;
        return render();
      }
      if (name === 'checkService' || name === 'reconnect' && !session) {
        const result = await send({ type: 'probe' });
        if (ticket !== revision) return;
        connection = { connection: result.connection, voices: result.voices, selectedVoice: result.voice,
          connectionError: result.error, voiceError: result.providerError };
        return render();
      }
      if (name.startsWith('service-')) {
        const result = await send({ type: name, session, value });
        if (ticket !== revision) return;
        service = result.service;
        return render();
      }
      if (preferences.has(name) || name === 'voice' && !session) {
        if (name === 'provider' && value !== reader.provider) {
          allowCloud = false;
          releaseSession();
          state = { ...state, status: 'paused', previewOnly: false, previewing: false, needsApproval: false, error: '' };
          connection = {};
        }
        const result = await send({ type: session ? 'reader-preference' : 'idle-preference',
          preference: name, value, session, allowCloud });
        if (ticket !== revision) return;
        reader = storedSettings = result.settings;
        if (name === 'voice') connection.selectedVoice = value;
        if (name === 'provider' && value === 'browser-tts') action('checkService');
        return render();
      }
      if (name === 'allowCloud') {
        allowCloud = reader.provider === paid;
        render();
        if (allowCloud && source && !session) await openPlayback('toggle', { index: state.index });
        return;
      }
      if (name === 'latest' || (name === 'toggle' && (!source || state.previewOnly))) {
        const pending = readMode('article');
        ticket = revision;
        return await pending;
      }
      if (name === 'preview' && blocked()) {
        throw new Error('Allow ElevenLabs on this page before requesting a cloud voice preview.');
      }
      if (blocked() || (!resumable.has(name) && !session) || (!source && name !== 'preview')) return;
      const mark = session;
      if (mark) {
        const result = await send({ type: 'control', session: mark, action: name, value });
        if (ticket !== revision || mark !== session || !result.missing) return;
        releaseSession();
        if (name === 'reconnect') return await action('checkService');
      }
      if (!resumable.has(name)) {
        if (name === 'stop') {
          state = { ...state, status: 'idle', index: 0, paragraph: 0, position: 0, segment: '', error: '' };
          highlight();
          render();
        }
        return;
      }
      if (navigation.has(name) && timeline) {
        await openPlayback('seek', { value: { index: state.index ?? 0, offset: 0 }, resume: playing() });
        if (ticket === revision && session) await send({ type: 'control', session, action: name });
      } else {
        await openPlayback(name, { index: state.status === 'ended' ? 0 : state.index, value, resume: playing() });
      }
    } catch (cause) {
      if (visible && ticket === revision) fail(cause);
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || !message) return;
    if (message.type === 'web-activate') {
      activate(modes.has(message.mode) ? message.mode : undefined);
      reply({ ok: true });
      return;
    }
    if (message.type !== 'engine-state' || !session || message.owner?.session !== session) return;
    if (message.replaced) {
      session = undefined;
      state = { ...state, status: 'paused', previewing: false, awaitingPlayback: false };
      notice = 'Playback moved to another tab. Choose Resume to continue here.';
    } else {
      connection = { connection: message.connection, connectionError: message.connectionError, synthesisError: message.synthesisError,
        voiceError: message.voiceError, voices: message.voices, selectedVoice: message.voice };
      state = { ...message.state, segment: message.segment, awaitingPlayback: message.awaitingPlayback,
        estimate: message.estimate, needsApproval: message.needsApproval, cacheResult: message.cacheResult,
        previewing: message.previewing, previewOnly: message.previewOnly };
    }
    highlight();
    render();
  });
  document.addEventListener('keydown', event => {
    if (!visible) return;
    const name = promptReaderShortcut(event, reader.shortcuts ?? {});
    if (!name) return;
    event.preventDefault();
    event.stopPropagation();
    action(name);
  }, true);
  promptReaderPlayer.watchRecovery(() => visible && connection.connection === 'offline' &&
    ['macos-say-wav-v1', 'kokoro-v1.0-fp16'].includes(reader.provider), () => action('reconnect'));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && visible) configure().catch(cause => { if (visible) fail(cause); });
  });
  window.navigation?.addEventListener('currententrychange', () => {
    const next = location.pathname + location.search;
    if (path !== next) close();
    path = next;
  });
  window.addEventListener('pagehide', close);
})();
