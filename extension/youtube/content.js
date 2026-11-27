/* global promptReaderPlayer, promptReaderShortcut, promptReaderYouTubeTranscript */
(() => {
  const captions = promptReaderYouTubeTranscript;
  const player = promptReaderPlayer.create(action, { youtube: true });
  document.documentElement.append(player.host);
  const send = message => chrome.runtime.sendMessage({ target: 'worker', ...message });
  const mediaEvents = ['loadedmetadata', 'durationchange', 'playing', 'play', 'pause',
    'waiting', 'timeupdate', 'seeking', 'seeked', 'ratechange', 'ended', 'emptied'];
  const preferences = new Set(['provider', 'model', 'voiceSettings', 'favorite', 'autoScroll', 'preloadPaid', 'rate', 'brainRot', 'theme']);
  const resumeCommands = new Set(['seek', 'toggle', 'retry', 'previousSentence', 'nextSentence',
    'previousParagraph', 'nextParagraph', 'replaySentence', 'replayParagraph']);
  const skip = { previousSentence: -5, nextSentence: 5, previousParagraph: -15, nextParagraph: 15,
    replaySentence: -5, replayParagraph: -15 };
  const corners = ['bottom-right', 'bottom-left', 'top-left', 'top-right'];
  let visible = false;
  let watchId;
  let mode = 'originalVideo';
  let video;
  let videoModel;
  let videoRevision = 0;
  let lastAd = false;
  let staleRows = new Map();
  let settings = {};
  let settingsTicket = 0;
  let session;
  let transcript;
  let narrationModel;
  let narration = {};
  let connection;
  let connectionError = '';
  let voiceError;
  let synthesisError;
  let voices = [];
  let selectedVoice;
  let service;
  let diagnostics = false;
  let error = '';
  let scriptSeek;
  let cueIndex;
  let loadTicket = 0;
  let gettingTranscript = false;
  let frame;

  function watchPage() {
    const id = new URLSearchParams(location.search).get('v');
    return location.pathname === '/watch' && /^[\w-]{11}$/.test(id ?? '') ? id : undefined;
  }

  function isAd() {
    return Boolean(video?.closest('#movie_player')?.matches('.ad-showing, .ad-interrupting'));
  }

  function videoDuration() {
    return video && !isAd() && Number.isFinite(video.duration) && video.duration > 0 &&
      !video.closest('#movie_player')?.classList.contains('ytp-live') ? video.duration : 0;
  }

  function render() {
    const original = mode === 'originalVideo';
    const duration = videoDuration();
    if (duration !== videoModel?.videoDuration) {
      videoModel = duration ? { videoDuration: duration, segments: [[0, 0, duration]], text: '' } : undefined;
    }
    const normalRate = settings.rate ?? 2;
    const usable = Boolean(video && !isAd());
    const state = original ? {
      videoReady: usable, count: duration ? 1 : 0, index: 0, paragraph: 0, paragraphCount: 1,
      status: !usable ? 'idle' : video.ended ? 'ended' : video.paused ? 'paused' :
        video.readyState < 3 || video.seeking ? 'loading' : 'playing',
      position: duration ? Math.min(1, video.currentTime / duration) : 0,
      duration, rate: usable ? video.playbackRate : normalRate, normalRate, timelineRevision: videoRevision,
    } : { normalRate, ...narration };
    const notice = original ? (isAd() ? 'Controls are available after the ad.' : !video ? 'Waiting for the YouTube video…' :
      !duration ? 'Seeking is available for videos with a fixed duration.' : '') :
      gettingTranscript ? 'Opening the YouTube transcript…' : narrationModel ? '' :
        error || 'Open the video description and select Show transcript if captions are available.';
    player.host.dataset.theme = settings.theme === 'auto' ? (document.documentElement.hasAttribute('dark') ? 'dark' : 'light') :
      settings.theme ?? 'dark';
    player.render({
      visible: visible && Boolean(watchId), minimized: settings.minimized, corner: settings.corner ?? corners[0],
      videoMode: mode, gettingTranscript,
      state, timeline: original ? videoModel : narrationModel, reader: settings, hasSession: Boolean(session),
      connection: original ? undefined : connection, connectionError: original ? error : connectionError || error,
      selectedVoice, voices, voiceError, synthesisError, service, diagnostic: diagnostics,
      latestError: error || narration.error || connectionError,
      notice,
    });
  }

  function closeNarration(keepModel = false) {
    const previous = session;
    session = undefined;
    cueIndex = undefined;
    if (keepModel && narrationModel) narration = { ...narration, status: 'paused' };
    else {
      narration = {};
      transcript = narrationModel = undefined;
    }
    if (previous) send({ type: 'control', session: previous, action: 'close' }).catch(() => {});
  }

  function applyRate() {
    if (visible && mode === 'originalVideo' && video && !isAd() && settings.rate) {
      video.preservesPitch = true;
      video.playbackRate = settings.rate;
    }
  }

  function seekVideo(seconds, fromReader = false) {
    const duration = videoDuration();
    if (!duration) return;
    const time = Math.max(0, Math.min(duration, seconds));
    if (Math.abs(video.currentTime - time) < .05) return;
    if (fromReader) scriptSeek = time;
    video.currentTime = time;
  }

  function alignVideo() {
    if (!narrationModel || cueIndex === narration.index || !narration.count || narration.previewOnly) return;
    const time = narrationModel.videoTimes[narration.index];
    if (time === undefined) return;
    cueIndex = narration.index;
    video?.pause();
    seekVideo(time, true);
  }

  function fromVideo(time) {
    if (!transcript?.cues.length || !narrationModel) return;
    const cue = captions.cueAt(transcript.cues, time, 'time');
    const index = narrationModel.segments.findIndex(([, end]) => end > cue.offset);
    if (index < 0 || index === narration.index) return;
    // Preserve the position picked on the original video while selecting its matching sentence.
    cueIndex = index;
    action('seek', { index, offset: 0 });
  }

  function onMedia(event) {
    if (!visible || event.target !== video || watchPage() !== watchId) return;
    if (mode === 'transcriptReader') {
      if (event.type === 'play' && !video.paused && !isAd()) switchMode('originalVideo');
      if (event.type === 'seeked' && !isAd()) {
        const ownSeek = scriptSeek !== undefined && Math.abs(video.currentTime - scriptSeek) < .2;
        scriptSeek = undefined;
        if (!ownSeek) fromVideo(video.currentTime);
      }
      return;
    }
    if (['loadedmetadata', 'play'].includes(event.type)) applyRate();
    render();
  }

  function scan() {
    const id = watchPage();
    if (watchId !== id) {
      if (watchId) staleRows = new Map(captions.rows(document).map(row => [row, row.textContent]));
      watchId = id;
      ++loadTicket;
      gettingTranscript = false;
      closeNarration();
      mode = 'originalVideo';
      error = connectionError = '';
      scriptSeek = undefined;
      ++videoRevision;
    }
    const watch = document.querySelector('ytd-watch-flexy[video-id]');
    const currentWatch = !watch || watch.getAttribute('video-id') === id;
    const next = visible && id && currentWatch ? document.querySelector('#movie_player video.html5-main-video, #movie_player video') : null;
    if (next !== video) {
      for (const type of mediaEvents) video?.removeEventListener(type, onMedia);
      video = next;
      for (const type of mediaEvents) video?.addEventListener(type, onMedia);
      ++videoRevision;
      applyRate();
    }
    const ad = isAd();
    if (ad !== lastAd) {
      lastAd = ad;
      ++videoRevision;
      if (!ad) {
        applyRate();
        if (mode === 'transcriptReader') { cueIndex = undefined; alignVideo(); }
      }
    }
    if (visible) render();
  }

  function scheduleScan() {
    if (!visible || frame !== undefined) return;
    frame = requestAnimationFrame(() => { frame = undefined; scan(); });
  }

  const watchedMedia = '#movie_player, video.html5-main-video, ytd-watch-flexy';
  function changesMedia(record) {
    if (record.type === 'attributes') {
      return ['video-id', 'dark'].includes(record.attributeName) || record.target.id === 'movie_player';
    }
    const selector = record.target.closest?.('#movie_player') ? `${watchedMedia}, video` : watchedMedia;
    return [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === Node.ELEMENT_NODE &&
      (node.matches(selector) || node.querySelector(selector)));
  }
  const observer = new MutationObserver(records => {
    if (records.some(changesMedia)) scheduleScan();
  });
  async function refreshSettings() {
    const ticket = ++settingsTicket;
    const result = await send({ type: 'settings' });
    if (result?.settings && ticket === settingsTicket) {
      if (settings.rate !== result.settings.rate) {
        settings = result.settings;
        applyRate();
      } else settings = result.settings;
      render();
    }
  }

  function openPanel() {
    if (!watchPage()) return;
    visible = true;
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['class', 'dark', 'video-id'] });
    scan();
    refreshSettings().catch(showError);
  }

  function showError(cause) {
    error = cause.message || 'Refresh this YouTube tab and open PromptReader again.';
    render();
  }

  async function openNarration({ command = 'seek', seconds = video?.currentTime ?? 0, value, resume = false } = {}) {
    const id = session = crypto.randomUUID();
    const cue = captions.cueAt(transcript.cues, seconds, 'time');
    const startOffset = value ? narrationModel.segments[value.index][0] : cue.offset;
    const result = await send({ type: 'open', session: id, text: transcript.text, action: command,
      value: command === 'seek' ? { index: 0, offset: value?.offset ?? 0 } : undefined,
      startOffset, resume, provider: settings.provider });
    if (id !== session) return;
    if (!result?.ok || !result.timeline) {
      closeNarration(Boolean(narrationModel));
      throw new Error(result?.error || 'The transcript reader could not open. Refresh the video and try again.');
    }
    narrationModel = { text: transcript.text, segments: result.timeline, videoTimes: captions.align(transcript.cues, result.timeline) };
    alignVideo();
    render();
  }

  async function loadTranscript() {
    if (gettingTranscript || mode !== 'transcriptReader') return;
    const ticket = ++loadTicket;
    gettingTranscript = true;
    error = '';
    render();
    let clicked = false;
    let expanded = false;
    const deadline = performance.now() + 6500;
    try {
      while (ticket === loadTicket && watchPage() === watchId) {
        const result = captions.read(document, video, staleRows);
        if (result.cues.length) {
          transcript = result;
          await openNarration();
          return;
        }
        const trigger = captions.transcriptButton(document);
        if (trigger?.getClientRects().length && !clicked) {
          trigger.click();
          clicked = true;
        } else if (!expanded && !clicked) {
          const expander = document.querySelector('#description-inline-expander #expand, #description #expand');
          if (expander?.getClientRects().length) {
            expander.click();
            expanded = true;
          }
        }
        if (performance.now() >= deadline) {
          throw new Error('No timed captions found. In the video description, choose Show transcript and turn timestamps on, then try again.');
        }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    } finally {
      if (ticket === loadTicket) {
        gettingTranscript = false;
        render();
      }
    }
  }

  function switchMode(next) {
    if (mode === next) return;
    if (next === 'transcriptReader' && isAd()) {
      showError(new Error('Wait until the ad finishes, then open Transcript Reader.'));
      return;
    }
    mode = next;
    error = connectionError = '';
    diagnostics = false;
    ++loadTicket;
    gettingTranscript = false;
    if (next === 'transcriptReader') {
      video?.pause();
      loadTranscript().catch(showError);
    } else {
      closeNarration();
      applyRate();
    }
    render();
  }

  async function action(name, value) {
    const id = watchId;
    try {
      if (watchPage() !== watchId) return;
      if (['originalVideo', 'transcriptReader'].includes(name)) return switchMode(name);
      if (name === 'loadTranscript') return await loadTranscript();
      if (name === 'close') {
        ++loadTicket;
        gettingTranscript = false;
        visible = false;
        observer.disconnect();
        closeNarration();
        mode = 'originalVideo';
        scan();
        return render();
      }
      if (name === 'minimize' || name === 'position') {
        const patch = name === 'minimize' ? { minimized: !settings.minimized } :
          { corner: corners[(corners.indexOf(settings.corner) + 1) % corners.length] };
        Object.assign(settings, patch);
        render();
        await chrome.storage.local.set(patch);
        return;
      }
      if (name === 'options') return await send({ type: 'options' });
      if (preferences.has(name)) {
        const result = await send({ type: session ? 'reader-preference' : 'idle-preference', session, preference: name, value });
        if (!result?.ok) throw new Error(result?.error || 'Unable to save preference.');
        if (watchId !== id) return;
        settings = result.settings;
        applyRate();
        return render();
      }
      if (name === 'diagnostics' || name === 'showDiagnostics') {
        diagnostics = name === 'showDiagnostics' || !diagnostics;
        return render();
      }
      if (name === 'checkService') {
        const result = await send({ type: 'probe' });
        if (watchId !== id) return;
        ({ connection, voices, voice: selectedVoice, error: connectionError, providerError: voiceError } = result);
        return render();
      }
      if (name.startsWith('service-')) {
        const result = await send({ type: name, session, value });
        if (result?.error) throw new Error(result.error);
        service = result?.service;
        return render();
      }
      if (mode === 'originalVideo') {
        if (!video || isAd()) return;
        if (name === 'seek') seekVideo(value.offset * videoDuration());
        else if (name === 'toggle') {
          if (video.paused) await video.play();
          else video.pause();
        } else if (name === 'stop') { video.pause(); seekVideo(0); }
        else if (Object.hasOwn(skip, name)) seekVideo(video.currentTime + skip[name]);
        return render();
      }
      if (!session && transcript && resumeCommands.has(name)) {
        const command = ['toggle', 'retry', 'replaySentence', 'replayParagraph'].includes(name) ? name : 'seek';
        return await openNarration({ command, value: name === 'seek' ? value : undefined });
      }
      if (!session) return;
      if (name === 'stop' && narrationModel) {
        cueIndex = 0;
        seekVideo(narrationModel.videoTimes[0], true);
      }
      const mark = session;
      const result = await send({ type: 'control', session: mark, action: name, value });
      if (mark !== session) return;
      if (result?.error) throw new Error(result.error);
      if (result?.missing && resumeCommands.has(name)) {
        const command = ['retry', 'toggle', 'replaySentence', 'replayParagraph'].includes(name) ? name : 'seek';
        await openNarration({ command, value: name === 'seek' ? value : undefined,
          resume: ['playing', 'loading'].includes(narration.status) });
      }
    } catch (cause) {
      if (watchId === id && visible) showError(cause);
    }
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === 'latest') return openPanel();
    if (message.type !== 'engine-state' || !session || message.owner?.session !== session || watchPage() !== watchId) return;
    if (message.replaced) {
      closeNarration(true);
      return render();
    }
    ({ connection, connectionError, synthesisError, voiceError, voices, voice: selectedVoice } = message);
    narration = { ...message.state, segment: message.segment, awaitingPlayback: message.awaitingPlayback,
      estimate: message.estimate, needsApproval: message.needsApproval, cacheResult: message.cacheResult,
      previewing: message.previewing, previewOnly: message.previewOnly };
    if (narration.status !== 'idle') alignVideo();
    render();
  });
  document.addEventListener('keydown', event => {
    if (!watchPage()) return;
    const name = promptReaderShortcut(event, settings.shortcuts ?? { latest: 'KeyR' });
    if (!name || (!visible && name !== 'latest')) return;
    event.preventDefault();
    event.stopPropagation();
    if (name === 'latest') openPanel();
    else action(name);
  }, true);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && watchPage()) refreshSettings().catch(cause => { if (visible) showError(cause); });
  });
  window.navigation?.addEventListener('currententrychange', scheduleScan);
  document.addEventListener('yt-navigate-finish', () => {
    scheduleScan();
    if (watchPage()) refreshSettings().catch(() => {});
  });
  window.addEventListener('pagehide', () => {
    visible = false;
    observer.disconnect();
    ++loadTicket;
    gettingTranscript = false;
    closeNarration();
    mode = 'originalVideo';
    scan();
    render();
  });
  scan();
  if (watchPage()) refreshSettings().catch(() => {});
})();
