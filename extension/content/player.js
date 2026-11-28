/* global promptReaderTimeline */
var promptReaderPlayer = globalThis.promptReaderPlayer ?? (() => {
  const style = new CSSStyleSheet();
  style.replaceSync(`
    :host {
      color-scheme: dark;
      --panel: light-dark(#fff, #212121);
      --soft: light-dark(#f7f7f7, #292929);
      --surface: light-dark(#eee, #2f2f2f);
      --raised: light-dark(#e6e6e6, #383838);
      --line: light-dark(#d5d5d5, #424242);
      --text: light-dark(#222, #ececec);
      --secondary: light-dark(#505050, #b4b4b4);
      --muted: light-dark(#5d5d5d, #a2a2a2);
      --action: light-dark(#252525, #ececec);
      --on-action: light-dark(#fff, #222);
      --focus: light-dark(#345a86, #b9d0ed);
      --green: light-dark(#276344, #92c6a5);
      --red: light-dark(#9e3939, #f1abab);
      --warn: light-dark(#805419, #e1bc83);
      color: var(--text);
      font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    }
    :host([data-theme="light"]) { color-scheme: light; }
    [hidden] { display: none !important; }
    *, *::before, *::after { box-sizing: border-box; }
    p, h2, h3 { margin: 0; overflow-wrap: anywhere; }
    a { color: var(--text); text-underline-offset: .18em; }
    .sr-only {
      position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
      overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0;
    }
    .player {
      display: flex; flex-direction: column;
      width: 100%;
      max-height: calc(100dvh - 2 * var(--pr-inset, 1rem));
      overflow: hidden; isolation: isolate;
      background: var(--panel); border: 1px solid var(--line); border-radius: 1.125rem;
      box-shadow: 0 12px 34px light-dark(#0002, #0004);
    }
    .masthead {
      flex: none; display: flex; align-items: center; justify-content: space-between;
      gap: .625rem; padding: .625rem .75rem .625rem 1rem; border-bottom: 1px solid var(--line);
    }
    .brand, .window-tools, .compact-transport, .row {
      display: flex; align-items: center; min-width: 0; gap: .375rem;
    }
    .row { flex-wrap: wrap; }
    .brand { gap: .55rem; font-weight: 650; letter-spacing: -.015em; }
    .brand svg { width: 1.55rem; height: 1.55rem; padding: .24rem; border-radius: .43rem; color: #b7f4d9; background: #18372f; }
    .window-tools { gap: .125rem; }
    main {
      display: grid; gap: .875rem; padding: .875rem 1rem;
      overflow: auto; min-height: 0; scrollbar-width: thin;
    }
    main:has(.settings:not([hidden])) > :not(.settings) { display: none; }
    button, select, input { font: inherit; }
    button, select, input:not([type="checkbox"]) {
      max-width: 100%; min-width: 0;
      border: 1px solid var(--line); border-radius: .56rem; background: var(--soft); color: var(--text);
    }
    button {
      display: inline-flex; gap: .35rem; align-items: center; justify-content: center;
      min-height: 2rem; padding: .25rem .55rem; cursor: pointer; font-weight: 550; text-align: center;
    }
    button:hover:enabled { background: var(--raised); }
    button:active:enabled { background: var(--line); }
    button:disabled { opacity: .46; cursor: default; }
    :is(button, select, input, summary, a):focus-visible {
      outline: 2px solid var(--focus); outline-offset: 2px;
    }
    :is(button, label) svg { flex: none; width: 1.05rem; height: 1.05rem; }
    .icon-button { padding: 0; width: 2rem; flex: none; }
    .icon-button .button-label, .transport-primary .button-label {
      position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;
    }
    .quiet { border-color: transparent; background: transparent; color: var(--secondary); }
    .quiet[aria-expanded="true"], .quiet[aria-pressed="true"] { background: var(--surface); color: var(--text); }
    select, input:not([type="checkbox"]) { padding: .38rem .45rem; min-height: 2.125rem; }
    select { width: 100%; text-overflow: ellipsis; color: var(--text); }
    input[type="search"] { flex: 1 1 8rem; }
    input[type="number"] { width: 5.5rem; }
    input[type="checkbox"] { accent-color: var(--action); margin: 0; width: .88rem; height: .88rem; }
    label { display: inline-flex; align-items: center; gap: .4rem; min-width: 0; color: var(--secondary); }
    .field { flex-direction: column; align-items: stretch; gap: .25rem; font-size: .75rem; font-weight: 600; }
    .field select { font-size: .8rem; font-weight: 450; }
    .voice-panel { display: grid; gap: .4rem; min-width: 0; }
    .voice-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5rem; }
    .voice-utilities { display: flex; flex-wrap: wrap; gap: .375rem; align-items: center; min-width: 0; }
    .voice-utilities button { font-size: .75rem; }
    .voice-results { display: grid; gap: .2rem; padding: .25rem; border: 1px solid var(--line); border-radius: .6rem; background: var(--soft); }
    .voice-results button { justify-content: start; text-align: left; border-color: transparent; background: transparent; font-size: .76rem; overflow-wrap: anywhere; }
    #favorite[aria-pressed="true"] svg { fill: currentColor; }
    .reading-card {
      display: grid; gap: .55rem; min-width: 0; padding: .75rem;
      border: 1px solid var(--line); border-radius: .75rem; background: var(--soft);
    }
    .reading-meta { display: flex; align-items: center; justify-content: space-between; gap: .5rem; flex-wrap: wrap; }
    .reading-meta h2 { font-size: .73rem; font-weight: 650; color: var(--secondary); }
    #time { color: var(--secondary); font-size: .72rem; font-variant-numeric: tabular-nums; }
    #segment {
      min-height: 2.65em; max-height: 5em; overflow: auto; white-space: pre-wrap; font-size: .9rem; line-height: 1.42;
      scrollbar-width: thin;
    }
    #segment:empty::before { content: "Choose a response to start listening."; color: var(--muted); }
    .transport { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: .35rem; }
    .transport-core { display: flex; align-items: center; gap: .4rem; }
    .transport-primary {
      border-color: var(--action); background: var(--action); color: var(--on-action);
      width: 2.9rem; min-height: 2.9rem; padding: 0; border-radius: 50%; flex: none;
    }
    .transport-primary:hover:enabled { background: light-dark(#434343, #fff); }
    .transport-primary:active:enabled { background: light-dark(#444, #c7c7c7); }
    .transport-primary svg { width: 1.2rem; height: 1.2rem; }
    .replay { justify-content: center; gap: .375rem; }
    .replay button { font-size: .75rem; min-height: 1.9rem; }
    .speed-panel { display: grid; gap: .45rem; min-width: 0; }
    .speed-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: .35rem; }
    .speed-heading h2 { font-size: .75rem; font-weight: 650; color: var(--secondary); }
    .presets { display: grid; grid-template-columns: repeat(5,minmax(0,1fr)); gap: .2rem; padding: .23rem;
      border-radius: .625rem; background: var(--surface); border: 1px solid var(--line); }
    .presets button { padding: .15rem 0; min-height: 1.75rem; border-color: transparent; background: transparent; font-size: .75rem; }
    .presets button[aria-pressed="true"] { color: var(--on-action); background: var(--action); }
    .webpage-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 0; font-size: .92rem; }
    .source-modes { flex-wrap: wrap; }
    .source-modes button[aria-pressed="true"] { color: var(--on-action); background: var(--action); }
    #brainRot { font-size: .75rem; }
    #brainRot[aria-pressed="true"] { border-color: var(--secondary); background: var(--raised); }
    .utility { justify-content: space-between; font-size: .75rem; align-items: start; }
    .utility #diagnostics { min-height: 1.65rem; padding: .12rem .35rem; margin-top: -.14rem; }
    .status-line { display: flex; align-items: start; gap: .4rem; min-width: 0; flex: 1; }
    .dot { flex: none; width: .42rem; height: .42rem; margin-top: .32rem; border-radius: 50%; background: var(--muted); }
    .dot[data-phase="playing"] { background: var(--green); }
    .dot[data-phase="loading"] { background: var(--warn); }
    .dot[data-phase="error"] { background: var(--red); }
    #status { white-space: pre-line; color: var(--muted); }
    #status::first-line { color: var(--text); font-weight: 550; }
    #error { color: var(--red); padding: .65rem .75rem; border: 1px solid color-mix(in srgb, var(--red) 35%, var(--line));
      background: color-mix(in srgb, var(--red) 7%, var(--soft)); border-radius: .625rem; font-size: .78rem; }
    .muted { color: var(--muted); font-size: .75rem; }
    .notice-actions { align-items: start; }
    .settings, #diagnostic-details { margin: 0; padding: .6rem .7rem; background: var(--soft); border: 1px solid var(--line); border-radius: .75rem; }
    .settings { display: grid; gap: .15rem; }
    .settings-title { font-size: .89rem; font-weight: 650; padding-block: .16rem .4rem; }
    details, .settings-link { border-top: 1px solid var(--line); }
    summary { cursor: pointer; padding: .5rem .15rem; font-size: .78rem; font-weight: 600; }
    .settings-link button { justify-content: start; padding-inline: .15rem; width: 100%; font-size: .78rem; }
    .settings-body { display: grid; gap: .45rem; padding: .1rem .15rem .55rem; }
    .advanced-grid { display: flex; flex-wrap: wrap; gap: .4rem .6rem; }
    .advanced-grid label, .settings-body button { font-size: .75rem; }
    .settings-body > label > select { max-width: 10rem; }
    #diagnostics-output { white-space: pre-wrap; color: var(--secondary); font-size: .76rem; margin-bottom: .5rem; }
    #compact-speed { font-size: .75rem; font-variant-numeric: tabular-nums; color: var(--secondary); padding: 0 .28rem; white-space: nowrap; }
    .compact { width: max-content; max-width: 100%; border-radius: 2rem; }
    .compact .masthead { padding: .34rem .42rem; gap: .2rem; border-bottom: 0; justify-content: center; flex-wrap: wrap; }
    .compact .transport-primary { width: 2.15rem; min-height: 2.15rem; }
    .compact .brand, .compact #settings { display: none; }
    @media (max-width: 380px) {
      .masthead, main { padding-inline: .625rem; }
      .transport, .transport-core { gap: .2rem; }
      .reading-card { padding: .55rem; }
    }
    @media (max-height: 520px) {
      main { gap: .625rem; }
    }
  `);

  const shapes = {
    sound: 'M3 9v6h4l5 4V5L7 9H3m12 0a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12',
    wave: 'M5 11v3m4.5-6v9m4.5-13v16m4.5-12v8',
    play: 'M8 5.5 19 12 8 18.5z',
    pause: 'M9 5.5v13m6-13v13',
    stop: 'M6.5 6.5h11v11h-11z',
    retry: 'M20 11a8 8 0 1 0-2.4 6.7M20 5v6h-6',
    prev: 'M6 6v12m12-12-9 6 9 6z',
    next: 'M18 6v12M6 6l9 6-9 6z',
    prevParagraph: 'M5 6v12m8-11-5 5 5 5m6-10-5 5 5 5',
    nextParagraph: 'M19 6v12m-8-11 5 5-5 5m-6-10 5 5-5 5',
    paragraph: 'M13 19V5h-3a4 4 0 0 0 0 8h3m4-8v14m-4-14h6',
    settings: 'M4 7h4m4 0h8m-12-3v6M4 17h8m4 0h4m-4-3v6',
    close: 'm6 6 12 12M18 6 6 18',
    minimize: 'M5 12h14',
    expand: 'm6 15 6-6 6 6',
    move: 'M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3',
    star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z',
  };

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      'stroke-width': '1.65', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) {
      svg.setAttribute(key, value);
    }
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', shapes[name]);
    svg.append(path);
    return svg;
  }

  function setIcon(control, name) {
    const path = control.querySelector('path');
    if (path && path.getAttribute('d') !== shapes[name]) path.setAttribute('d', shapes[name]);
  }

  function node(tag, attrs = {}, text = '') {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
    element.textContent = text;
    return element;
  }

  function create(onAction, { youtube = false, webpage = false } = {}) {
    const host = node('div', { 'data-promptreader': 'player' });
    host.hidden = true;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.adoptedStyleSheets = [style];
    const region = node('section', { class: 'player', 'aria-label': 'PromptReader playback' });
    const header = node('header', { class: 'masthead' });
    const controls = new Map();
    function showSettings(open) {
      settings.hidden = !open;
      settingsButton.setAttribute('aria-expanded', String(open));
      if (open) {
        settingsTitle.focus({ preventScroll: true });
        settings.scrollIntoView({ block: 'nearest' });
        if (!cacheSettings.hidden) onAction('service-status');
      } else settingsButton.focus();
    }
    function button(action, label, description = label, glyph, className = '') {
      const control = node('button', { id: action, type: 'button', title: description, 'aria-label': description }, label);
      if (className) control.className = className;
      if (glyph) control.replaceChildren(icon(glyph), node('span', { class: 'button-label' }, label));
      control.addEventListener('click', event => {
        if (!event.isTrusted) return;
        if (action === 'settings') showSettings(settings.hidden);
        else if (action === 'voice-settings') {
          showSettings(false);
          provider.focus();
        } else if (action === 'showDiagnostics') {
          showSettings(false);
          onAction(action);
        } else if (action === 'favorite') onAction(action, voice.value);
        else if (action === 'saveLimits' || action === 'saveUsage') {
          const cache = action === 'saveLimits';
          const fields = [...limitInputs].filter(([id]) => id.startsWith('cache') === cache);
          if (fields.every(([, input]) => input.reportValidity())) {
            onAction('service-configure', { ...(cache && { cacheEnabled: cacheEnabled.checked }),
              ...Object.fromEntries(fields.map(([id, input]) => [id, input.valueAsNumber])) });
          }
        } else if (action === 'saveVoiceSettings') {
          if ([...audioInputs.values()].every(input => input.reportValidity())) {
            onAction('voiceSettings', { use_speaker_boost: boost.checked,
              ...Object.fromEntries([...audioInputs].map(([id, input]) => [id, input.valueAsNumber])) });
          }
        } else if (action === 'browserFallback') onAction('provider', 'browser-tts');
        else onAction(action);
      });
      controls.set(action, control);
      return control;
    }
    const brand = node('div', { class: 'brand' });
    brand.append(icon('wave'), node('strong', {}, 'PromptReader'));
    const compactTransport = node('div', { class: 'compact-transport', 'aria-label': 'Compact playback controls' });
    const compactSpeed = node('span', { id: 'compact-speed' });
    compactTransport.append(compactSpeed);
    const windowTools = node('div', { class: 'window-tools' });
    const settingsButton = button('settings', 'Settings', 'Settings', 'settings', 'icon-button quiet');
    settingsButton.setAttribute('aria-controls', 'reader-settings');
    settingsButton.setAttribute('aria-expanded', 'false');
    windowTools.append(settingsButton, button('position', 'Move', 'Move player to another corner', 'move', 'icon-button quiet'),
      button('minimize', 'Minimize', 'Minimize player', 'minimize', 'icon-button quiet'),
      button('close', 'Close', 'Close player', 'close', 'icon-button quiet'));
    header.append(brand, compactTransport, windowTools);
    const main = node('main');
    const modes = node('div', { class: 'row source-modes', role: 'group', 'aria-label': 'YouTube playback mode' });
    const loadTranscript = youtube ? button('loadTranscript', 'Load YouTube transcript') : undefined;
    if (youtube) modes.append(button('originalVideo', 'Original Video'), button('transcriptReader', 'Transcript Reader'));
    const webpageTitle = webpage && node('h2', { class: 'webpage-title' });
    const webpageSource = webpage && node('p', { class: 'muted' });
    const webpageOptions = webpage && node('div', { class: 'row source-modes', role: 'group', 'aria-label': 'Webpage reading mode' });
    const webLabels = { selection: 'Selected text', article: 'Main article', page: 'Visible page' };
    if (webpage) {
      for (const [mode, title] of Object.entries(webLabels)) webpageOptions.append(button(mode, title, `Read ${title.toLowerCase()}`));
      controls.get('selection').addEventListener('pointerdown', event => event.preventDefault());
    }
    const webCloud = webpage && button('allowCloud', 'Allow ElevenLabs on this page',
      'Allow ElevenLabs to receive text from this page until you close the player');
    const transport = node('div', { class: 'transport', role: 'group', 'aria-label': 'Playback and navigation' });
    const transportCore = node('div', { class: 'transport-core' });
    const primaryControls = [
      button('previousSentence', 'Previous sentence', 'Previous sentence', 'prev', 'icon-button quiet'),
      button('toggle', 'Play', 'Play', 'play', 'transport-primary'),
      button('nextSentence', 'Next sentence', 'Next sentence', 'next', 'icon-button quiet'),
    ];
    transportCore.append(...primaryControls);
    transport.append(button('previousParagraph', 'Previous paragraph', 'Previous paragraph', 'prevParagraph', 'icon-button quiet'),
      transportCore, button('nextParagraph', 'Next paragraph', 'Next paragraph', 'nextParagraph', 'icon-button quiet'),
      button('stop', 'Stop', 'Stop', 'stop', 'icon-button quiet'));
    const replay = node('div', { class: 'row replay', role: 'group', 'aria-label': 'Slow replay' });
    replay.append(button('replaySentence', 'Sentence 1.5×', 'Replay sentence at 1.5×', 'retry'),
      button('replayParagraph', 'Paragraph 1.5×', 'Replay paragraph at 1.5×', 'paragraph'));
    const preferences = node('div', { class: 'voice-panel', role: 'group', 'aria-label': 'Voice and provider' });
    const voiceFields = node('div', { class: 'voice-fields' });
    function label(text, control) {
      const element = node('label', {}, text);
      element.append(control);
      return element;
    }
    function field(text, control) {
      const element = label(text, control);
      element.className = 'field';
      return element;
    }
    function select(id, description) {
      return node('select', { id, 'aria-label': description });
    }
    function onChange(control, name = control.id) {
      control.addEventListener('change', event => {
        if (event.isTrusted) onAction(name, control.type === 'checkbox' ? control.checked : control.value);
      });
    }
    function checkbox(id) { return node('input', { id, type: 'checkbox' }); }
    const automatic = checkbox('autoRead');
    const automaticLabel = label('Auto-read', automatic);
    automaticLabel.prepend(automatic);
    onChange(automatic);

    const provider = select('provider', 'Speech provider');
    provider.add(new Option('Browser TTS · no setup', 'browser-tts'));
    provider.add(new Option('macOS · local', 'macos-say-wav-v1'));
    provider.add(new Option('Kokoro · local neural', 'kokoro-v1.0-fp16'));
    provider.add(new Option('ElevenLabs', 'elevenlabs'));
    const model = select('model', 'ElevenLabs model');
    const modelLabel = field('Model', model);
    const disclosure = node('p', { class: 'muted', id: 'cloud-disclosure' },
      'ElevenLabs receives the text being read and may use credits. Auto-read is opt-in for ElevenLabs.');
    const voiceRow = node('div', { class: 'voice-utilities' });
    const search = node('input', { id: 'voiceSearch', type: 'search', placeholder: 'Search voices', 'aria-label': 'Search voices', title: 'Press Enter to select the first matching voice' });
    const voice = select('voice', 'Voice');
    const favorite = button('favorite', '☆', 'Favorite voice', 'star', 'icon-button');
    const preview = button('preview', 'Preview voice', 'Preview voice', 'sound');
    const freeOnly = checkbox('freeApiOnly');
    freeOnly.title = 'Shows potential Free-plan voices based on ElevenLabs metadata. Your key, plan and model still determine synthesis access.';
    const freeFilter = label('Free API candidates only', freeOnly);
    freeFilter.prepend(freeOnly);
    const filteredVoice = node('p', { class: 'muted', id: 'filtered-voice' });
    const voiceLanguage = select('voiceLanguage', 'Voice language');
    const languageField = field('Language', voiceLanguage);
    const networkConsent = checkbox('browserNetwork');
    const networkLabel = label('Allow Chrome network voices to receive text from all reading sources', networkConsent);
    networkLabel.prepend(networkConsent);
    onChange(networkConsent);
    const browserNote = node('p', { class: 'muted' },
      'Local voices work offline. Network voices require permission and manual playback. Browser speech uses estimated time and sentence seeking. Speed is requested from the voice and may vary. Audio caching is unavailable.');
    const voiceResults = node('div', { class: 'voice-results', role: 'group', 'aria-label': 'Matching voices', hidden: '' });
    voiceFields.append(field('Provider', provider), field('Voice', voice), modelLabel);
    voiceRow.append(search, favorite, preview);
    preferences.append(voiceFields, languageField, voiceRow, voiceResults, freeFilter, filteredVoice, networkLabel, browserNote, disclosure);
    const transportPreferences = node('div', { class: 'speed-panel' });
    const speedHeading = node('div', { class: 'speed-heading' });
    const speedActions = node('div', { class: 'row utility' });
    const presets = node('div', { class: 'presets', role: 'group', 'aria-label': 'Playback speed presets' });
    const speedButtons = new Map();
    for (const speed of [1, 1.5, 2, 3, 4]) {
      const choice = node('button', { type: 'button', 'data-speed': speed, 'aria-pressed': 'false' }, `${speed}×`);
      choice.addEventListener('click', event => { if (event.isTrusted) onAction('rate', speed); });
      speedButtons.set(speed, choice);
      presets.append(choice);
    }
    const rate = select('rate', 'Normal playback speed');
    rate.title = 'Fine speed control, 0.75× to 4×';
    const brainRot = button('brainRot', 'Brain Rot Mode', 'Brain Rot Mode (4×)');
    speedHeading.append(node('h2', {}, 'Playback speed'), label('', rate));
    speedActions.append(brainRot, automaticLabel);
    transportPreferences.append(speedHeading, presets, speedActions);
    for (const control of [provider, model, voice, rate]) onChange(control);

    let inventory = [];
    let currentVoice = '';
    let favorites = [];
    let previewing = false;
    let voiceKey;
    let resultsKey;
    let languageKey;
    const categories = { premade: 'Pre-made default', generated: 'Voice Design', cloned: 'Instant clone',
      professional: 'Professional clone', high_quality: 'Studio quality', famous: 'Famous', unknown: 'Unknown category' };
    const eligibility = { candidate: 'Free API candidate', restricted: 'Free API restricted', unknown: 'Free API eligibility unknown' };
    function voiceCategory(item) {
      const category = Object.hasOwn(categories, item.category) ? categories[item.category] : 'Unknown category';
      if (item.library === 'infinity') return 'Infinity (Voice Library)';
      return item.library === 'community' ? `Community (Voice Library) · ${category}` : category;
    }
    const showFreeOnly = () => !freeFilter.hidden && freeOnly.checked;
    const filteredInventory = () => inventory.filter(item =>
      (!showFreeOnly() || item.freeApi === 'candidate') &&
      (networkLabel.hidden || ((!item.network || networkConsent.checked) &&
        (!voiceLanguage.value || voiceLanguage.value === item.language))));
    const networkLabelFor = item => item.network ? 'Network' : 'Local';
    function searchVoices(query) {
      return filteredInventory().filter(item =>
        !query || `${item.name || item.id} ${item.language} ${item.description || ''} ${freeFilter.hidden ? '' : voiceCategory(item)}`.toLocaleLowerCase().includes(query))
        .sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)));
    }
    function displayVoices(fallback) {
      const query = search.value.trim().toLocaleLowerCase();
      const matching = searchVoices(query);
      const results = query ? matching.slice(0, 4) : [];
      const searchKey = JSON.stringify(results.map(({ id, name, language }) => [id, name, language]));
      if (searchKey !== resultsKey) {
        voiceResults.replaceChildren(...results.map(item => {
          const option = node('button', { type: 'button' }, [item.name || item.id, item.language, !networkLabel.hidden && networkLabelFor(item)].filter(Boolean).join(' · '));
          option.addEventListener('click', event => { if (event.isTrusted) chooseSearchResult(item.id); });
          return option;
        }));
        voiceResults.hidden = !results.length;
        resultsKey = searchKey;
      }
      const selected = inventory.find(item => item.id === currentVoice);
      const selectedIsFiltered = selected && !filteredInventory().includes(selected);
      if (selected && !selectedIsFiltered && !matching.includes(selected)) matching.unshift(selected);
      const selectedIsVisible = Boolean(selected && !selectedIsFiltered);
      const empty = showFreeOnly() && inventory.length && !filteredInventory().length ? 'No Free API candidates' :
        matching.length ? 'Choose a voice' : query && inventory.length ? 'No matching voices' : fallback;
      const names = matching.map(item => [
        item.id, [`${favorites.includes(item.id) ? '★ ' : ''}${item.name || item.id}`, item.language,
          ...(!networkLabel.hidden ? [networkLabelFor(item)] : []),
          ...(!freeFilter.hidden ? [voiceCategory(item), eligibility[item.freeApi] ?? eligibility.unknown] : [])].filter(Boolean).join(' · '),
      ]);
      const key = JSON.stringify([names, selectedIsVisible, empty]);
      if (key !== voiceKey) {
        const options = names.map(([id, name]) => new Option(name, id));
        if (!selectedIsVisible) {
          const placeholder = new Option(empty, '');
          placeholder.disabled = options.length > 0;
          options.unshift(placeholder);
        }
        voice.replaceChildren(...options);
        voiceKey = key;
      }
      voice.value = selectedIsVisible ? currentVoice : '';
      voice.disabled = !matching.length;
      const isFavorite = favorites.includes(voice.value);
      write(favorite, isFavorite ? '★' : '☆');
      favorite.setAttribute('aria-pressed', String(isFavorite));
      favorite.disabled = !voice.value;
      preview.disabled = !voice.value && !previewing;
      filteredVoice.hidden = !selectedIsFiltered;
      write(filteredVoice, selectedIsFiltered ? `Current playback voice: ${selected.name || selected.id}. Choose a candidate to change it.` : '');
    }
    search.addEventListener('input', () => displayVoices('No voices available'));
    voiceLanguage.addEventListener('change', () => displayVoices('No matching voices'));
    freeOnly.addEventListener('change', event => {
      if (event.isTrusted) displayVoices('No voices available');
    });
    search.addEventListener('keydown', event => {
      const query = search.value.trim().toLocaleLowerCase();
      if (!event.isTrusted || !['Enter', 'Escape'].includes(event.key) || !query) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        search.value = '';
        displayVoices('No voices available');
        return;
      }
      const match = searchVoices(query)[0];
      if (match) chooseSearchResult(match.id);
    });
    function chooseSearchResult(id) {
      search.value = '';
      displayVoices('No voices available');
      voice.focus();
      onAction('voice', id);
    }

    const settings = node('div', { class: 'settings', id: 'reader-settings', role: 'region', 'aria-label': 'Reader settings', hidden: '' });
    const settingsTitle = node('h2', { class: 'settings-title', tabindex: '-1' }, 'Reader settings');
    settings.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        showSettings(false);
      }
    });
    function settingsGroup(id, title, ...items) {
      const section = node('details', { id });
      const body = node('div', { class: 'settings-body' });
      body.append(...items);
      section.append(node('summary', {}, title), body);
      return section;
    }
    const scroll = checkbox('autoScroll');
    const preload = checkbox('preloadPaid');
    const cacheEnabled = checkbox('cacheEnabled');
    onChange(scroll);
    onChange(preload);
    const preloadLabel = label('Prefetch 1 paid sentence', preload);
    const limitsRow = node('div', { class: 'advanced-grid' });
    const limitInputs = new Map();
    const cacheFields = node('div', { class: 'advanced-grid' });
    for (const [id, title, min, max] of [
      ['cacheMiB', 'Cache MiB', 1, 2048], ['cacheMaxAgeDays', 'Expire after idle days (0 = off)', 0, 365], ['monthlyCredits', 'Monthly credits', 0, 1000000],
      ['sessionCredits', 'Session credits', 0, 1000000], ['confirmAbove', 'Confirm above', 0, 1000000],
    ]) {
      const input = node('input', { id, type: 'number', min, max, step: 1, required: '' });
      limitInputs.set(id, input);
      const control = label(title, input);
      if (id.startsWith('cache')) cacheFields.append(control);
      else limitsRow.append(control);
    }
    const settingsRow = node('div', { class: 'advanced-grid' });
    const audioInputs = new Map();
    for (const [id, title] of [['stability', 'Stability'], ['similarity_boost', 'Similarity'], ['style', 'Style']]) {
      const input = node('input', { id, type: 'number', min: 0, max: 1, step: 0.05, required: '' });
      audioInputs.set(id, input);
      settingsRow.append(label(title, input));
    }
    const boost = checkbox('use_speaker_boost');
    const boostLabel = label('Speaker boost', boost);
    settingsRow.append(boostLabel, button('saveVoiceSettings', 'Save voice settings'));
    const usage = node('p', { class: 'muted', id: 'usage' });
    const cacheStatus = node('p', { class: 'muted', id: 'cache-status' });
    const localActions = node('div', { class: 'row' });
    const paidActions = node('div', { class: 'row' });
    const saveLimits = button('saveLimits', 'Save cache settings');
    localActions.append(saveLimits, button('service-clear', 'Clear cache'));
    const saveUsage = button('saveUsage', 'Save usage limits');
    paidActions.append(saveUsage, button('service-status', 'Refresh usage'));
    const theme = select('theme', 'Player theme');
    theme.add(new Option('Dark', 'dark'));
    theme.add(new Option('Light', 'light'));
    theme.add(new Option(youtube ? 'Match YouTube' : 'Match ChatGPT', 'auto'));
    onChange(theme);
    const voiceSettingsLink = node('div', { class: 'settings-link' });
    voiceSettingsLink.append(button('voice-settings', 'Voice & provider', 'Go to voice and provider controls', undefined, 'quiet'));
    const paidSettings = settingsGroup('paid-settings', 'ElevenLabs usage & API',
      node('p', { class: 'muted' }, 'Store your API key in macOS Keychain as PromptReader ElevenLabs. Enable Text to Speech and Voices Read in ElevenLabs.'),
      settingsRow, preloadLabel, usage, limitsRow, paidActions);
    const cacheSettings = settingsGroup('cache-settings', 'Audio cache', label('Persistent cache', cacheEnabled), cacheFields, cacheStatus, localActions);
    const diagnosticSettings = settingsGroup('diagnostic-settings', 'Diagnostics', button('showDiagnostics', 'Show diagnostics'));
    settings.append(settingsTitle, voiceSettingsLink,
      settingsGroup('playback-settings', 'Playback preferences', label('Theme', theme),
        node('p', { class: 'muted' }, 'Slow replay plays at 1.5× before restoring your normal speed.')),
      settingsGroup('shortcut-settings', 'Keyboard shortcuts', button('options', 'Edit keyboard shortcuts')),
      settingsGroup('highlight-settings', 'Highlighting & scrolling', label('Scroll to current sentence', scroll)),
      cacheSettings, paidSettings, diagnosticSettings, button('providerStatus', 'Provider status & setup'));
    if (youtube) voiceSettingsLink.after(button('youtubeOptions', 'YouTube preferences'));
    const status = node('p', { id: 'status', role: 'status' });
    const segment = node('p', { id: 'segment' });
    const timeline = promptReaderTimeline.create(shadow, (index, offset) => onAction('seek', { index, offset }));
    const time = node('span', { id: 'time', class: 'timeline-time', title: 'Estimated elapsed and total time at normal speed' });
    const readingMeta = node('div', { class: 'reading-meta' });
    const readingTitle = node('h2', {}, 'Current sentence');
    readingMeta.append(readingTitle, time);
    const readingCard = node('section', { class: 'reading-card', 'aria-label': 'Current sentence and progress' });
    readingCard.append(readingMeta, segment, timeline.element);
    const error = node('p', { id: 'error', role: 'alert' });
    const noticeActions = node('div', { class: 'row notice-actions' });
    noticeActions.append(button('approve', 'Approve & resume'), button('retry', 'Retry connection'),
      button('browserFallback', 'Use Browser TTS'), button('reconnect', 'Reconnect service'));
    const secondary = node('div', { class: 'row utility' });
    const statusLine = node('div', { class: 'status-line' });
    const dot = node('span', { class: 'dot', 'aria-hidden': 'true' });
    statusLine.append(dot, status);
    const diagnosticsButton = button('diagnostics', 'Diagnostics', 'Diagnostics', undefined, 'quiet');
    diagnosticsButton.setAttribute('aria-controls', 'diagnostic-details');
    secondary.append(statusLine, diagnosticsButton);
    const diagnosticDetails = node('div', { id: 'diagnostic-details', role: 'region', 'aria-label': 'PromptReader diagnostics' });
    const diagnosticOutput = node('p', { id: 'diagnostics-output' });
    diagnosticDetails.append(diagnosticOutput, button('checkService', 'Check service'));
    main.append(preferences, readingCard, transport, replay, transportPreferences,
      error, noticeActions, secondary, settings, diagnosticDetails);
    if (youtube) main.prepend(modes, loadTranscript);
    if (webpage) {
      main.prepend(webpageTitle, webpageSource, webpageOptions, webCloud);
      automaticLabel.hidden = true;
    }
    region.append(header, main);
    shadow.append(region);

    function write(element, text) {
      const target = element.querySelector('.button-label') ?? element;
      if (target.textContent !== text) target.textContent = text;
    }

    let renderedLimits;
    let renderedVoiceSettings;
    function render({ visible, state = {}, timeline: source, connection, connectionError, notice, minimized, corner, selectedVoice,
      voices = [], hasSession, diagnostic, counts = {}, latestError, synthesisError, voiceError, probing, autoRead,
      reader = {}, service, videoMode, gettingTranscript, webpageInfo, cloudBlocked }) {
      host.hidden = !visible;
      host.dataset.corner = corner;
      host.toggleAttribute('data-compact', minimized);
      region.classList.toggle('compact', minimized);
      main.hidden = minimized;
      compactTransport.hidden = !minimized;
      if (minimized && primaryControls[0].parentElement !== compactTransport) compactSpeed.before(...primaryControls);
      else if (!minimized && primaryControls[0].parentElement !== transportCore) transportCore.append(...primaryControls);
      const minimize = controls.get('minimize');
      setIcon(minimize, minimized ? 'expand' : 'minimize');
      write(minimize, minimized ? 'Expand' : 'Minimize');
      minimize.title = minimized ? 'Expand player' : 'Minimize player';
      minimize.setAttribute('aria-label', minimize.title);
      minimize.setAttribute('aria-expanded', String(!minimized));
      const count = state.count ?? 0;
      const original = youtube && videoMode === 'originalVideo';
      const isPlaying = state.status === 'playing' || state.status === 'loading';
      const play = controls.get('toggle');
      const label = original ? isPlaying ? 'Pause' : 'Play' : !count
        ? youtube ? 'Play transcript' : webpage ? 'Read main article' : hasSession && !state.previewOnly ? 'Retry' : 'Read latest' :
        isPlaying || (connection === 'connecting' && state.awaitingPlayback) ? 'Pause' :
        state.status === 'error' ? 'Retry' : state.status === 'paused' ? 'Resume' : 'Play';
      write(play, label);
      setIcon(play, label === 'Pause' ? 'pause' : label === 'Retry' ? 'retry' : 'play');
      play.title = label;
      play.setAttribute('aria-label', label);
      controls.get('stop').disabled = !count;
      controls.get('previousSentence').disabled = !count || state.index <= 0;
      controls.get('nextSentence').disabled = !count || state.index >= count - 1;
      controls.get('previousParagraph').disabled = !count || state.paragraph <= 0;
      controls.get('nextParagraph').disabled = !count || state.paragraph >= state.paragraphCount - 1;
      controls.get('replaySentence').disabled = controls.get('replayParagraph').disabled = !count;
      if (youtube) {
        for (const mode of ['originalVideo', 'transcriptReader']) {
          controls.get(mode).setAttribute('aria-pressed', String(mode === videoMode));
        }
        preferences.hidden = voiceSettingsLink.hidden = replay.hidden = original;
        automaticLabel.hidden = true;
        loadTranscript.hidden = original || Boolean(source);
        loadTranscript.disabled = Boolean(gettingTranscript);
        write(loadTranscript, gettingTranscript ? 'Loading transcript…' : 'Load YouTube transcript');
        segment.hidden = original;
        write(readingTitle, original ? 'Video time' : 'Current sentence');
        time.title = original ? 'Original video timestamp' : 'Estimated reading time and original video cue';
        play.disabled = original ? !state.videoReady : !source;
        controls.get('stop').disabled = original ? !state.videoReady : !count;
        for (const [id, text, disabled] of [
          ['previousSentence', 'Back 5 seconds', !state.position], ['nextSentence', 'Forward 5 seconds', state.position >= 1],
          ['previousParagraph', 'Back 15 seconds', !state.position], ['nextParagraph', 'Forward 15 seconds', state.position >= 1],
        ]) {
          const control = controls.get(id);
          const label = original ? text : control.querySelector('.button-label').textContent;
          control.title = label;
          control.setAttribute('aria-label', label);
          if (original) control.disabled = !count || disabled;
        }
      }
      if (webpage) {
        write(webpageTitle, webpageInfo.title);
        write(webpageSource, [webpageInfo.source, webLabels[webpageInfo.mode]].filter(Boolean).join(' · '));
        for (const mode of Object.keys(webLabels)) {
          const control = controls.get(mode);
          control.setAttribute('aria-pressed', String(mode === webpageInfo.mode));
          control.disabled = !reader.provider;
        }
        webCloud.hidden = !cloudBlocked;
        play.disabled = Boolean(cloudBlocked || !reader.provider);
      }
      const connectionFailed = ['offline', 'no-voices', 'incompatible', 'model-unavailable'].includes(connection);
      controls.get('retry').hidden = original || !connectionFailed || state.status === 'error';
      controls.get('retry').disabled = probing;
      const paid = reader.provider === 'elevenlabs';
      const browser = reader.provider === 'browser-tts';
      controls.get('reconnect').hidden = original || browser || paid || connection !== 'offline';
      controls.get('browserFallback').hidden = original || browser || paid || !connectionFailed;
      languageField.hidden = browserNote.hidden = networkLabel.hidden = !browser;
      networkConsent.checked = reader.browserNetwork === true;
      if (browser) {
        const languages = [...new Set(voices.filter(item => !item.network || networkConsent.checked).map(item => item.language))].filter(Boolean).sort();
        const key = JSON.stringify(languages);
        if (key !== languageKey) {
          const previous = voiceLanguage.value;
          voiceLanguage.replaceChildren(new Option('All languages', ''), ...languages.map(lang => new Option(lang, lang)));
          if (languages.includes(previous)) voiceLanguage.value = previous;
          languageKey = key;
        }
      }
      const kokoro = reader.provider === 'kokoro-v1.0-fp16';
      provider.value = reader.provider ?? 'browser-tts';
      provider.disabled = !reader.provider;
      if (!model.options.length && reader.models) {
        for (const [id, name] of Object.entries(reader.models)) model.add(new Option(name, id));
      }
      modelLabel.hidden = !paid;
      freeFilter.hidden = !paid;
      model.value = reader.model ?? '';
      disclosure.hidden = !paid;
      inventory = voices;
      currentVoice = selectedVoice ?? '';
      favorites = reader.favorites?.[reader.provider] ?? [];
      previewing = state.previewing;
      const voicePlaceholder = webpage && !connection ? 'Play or check service to load voices' : 'Checking voices…';
      displayVoices(connectionFailed ? 'No voices available' : voicePlaceholder);
      write(preview, state.previewing ? 'Stop preview' : paid ? 'Preview voice · may use credits' : 'Preview voice');
      preview.setAttribute('aria-label', paid ? 'Preview voice, may use credits' : 'Preview voice');
      const normal = String(state.normalRate ?? 2);
      if (rate.options.length === 0 && reader.rates) {
        for (const speed of reader.rates) rate.add(new Option(`${speed}×`, speed));
      }
      rate.value = normal;
      theme.value = reader.theme ?? 'dark';
      rate.disabled = brainRot.disabled = !reader.rates;
      for (const [speed, choice] of speedButtons) {
        choice.disabled = !reader.rates;
        choice.setAttribute('aria-pressed', String(speed === Number(normal)));
      }
      write(compactSpeed, `${state.rate ?? normal}×`);
      compactSpeed.setAttribute('aria-label', `Current speed ${state.rate ?? normal} times`);
      const previousRate = reader.brainRotPreviousRate;
      const boosted = typeof previousRate === 'number' && normal === '4';
      brainRot.setAttribute('aria-pressed', String(boosted));
      brainRot.title = boosted ? `Return to ${previousRate}×` : 'Brain Rot Mode (4×)';
      automatic.checked = autoRead === true;
      automatic.disabled = autoRead === undefined || (browser && (selectedVoice || reader.voice)?.startsWith('network:'));
      if (automatic.disabled) automatic.checked = false;
      controls.get('approve').hidden = !state.needsApproval;
      scroll.checked = reader.autoScroll === true;
      paidSettings.hidden = !paid || original;
      cacheSettings.hidden = original || browser;
      diagnosticSettings.hidden = diagnosticsButton.hidden = original;
      preload.checked = reader.preloadPaid === true;
      const v3 = reader.model === 'eleven_v3';
      boostLabel.hidden = v3;
      audioInputs.get('style').parentElement.hidden = v3;
      audioInputs.get('similarity_boost').parentElement.hidden = v3;
      if (renderedVoiceSettings !== JSON.stringify(reader.voiceSettings)) {
        renderedVoiceSettings = JSON.stringify(reader.voiceSettings);
        for (const [id, input] of audioInputs) input.value = reader.voiceSettings?.[id] ?? 0;
        audioInputs.get('stability').step = v3 ? 0.5 : 0.05;
        boost.checked = reader.voiceSettings?.use_speaker_boost ?? true;
      }
      if (renderedLimits !== JSON.stringify(service?.limits)) {
        renderedLimits = JSON.stringify(service?.limits);
        if (service?.limits) {
          cacheEnabled.checked = service.limits.cacheEnabled;
          for (const [id, input] of limitInputs) input.value = service.limits[id];
        }
      }
      controls.get('saveLimits').disabled = !service?.limits;
      saveUsage.disabled = !service?.limits;
      const month = service?.monthly;
      const current = service?.session;
      write(usage, month ? `Session: ${current.characters} characters, ${current.credits} credits. ` +
        `Month ${service.month}: ${month.characters} characters, ${month.credits} credits ` +
        `(${month.reportedCredits} reported, ${month.estimatedCredits} estimated).`
        : 'Refresh usage to see local session and monthly totals.');
      const cache = service?.cache;
      write(cacheStatus, cache ? `Cache ${service.limits.cacheEnabled ? 'on' : 'off'} · ${cache.entries} entries · ` +
        `${(cache.bytes / 1048576).toFixed(1)} MiB · ${cache.hits} disk hits` : '');
      const phase = { idle: 'Ready', loading: 'Buffering', playing: 'Playing', paused: 'Paused', error: 'Paused', ended: 'Complete' };
      const link = browser ? { connected: 'Browser voices ready', connecting: 'Checking browser voices',
        offline: 'Browser speech unavailable', 'no-voices': 'No eligible browser voices' } : { connected: 'Local service connected', connecting: 'Connecting to local service',
        offline: 'Local service unavailable', incompatible: 'Local service needs attention',
        'model-unavailable': 'Kokoro model not installed', 'no-voices': 'Local service connected · No voices available' };
      const kokoroState = probing || connection === 'connecting' ? 'Checking installation and loading the Kokoro model…'
        : connection === 'connected' ? 'Kokoro model ready · offline' :
          connection === 'model-unavailable' ? 'Local service connected · Kokoro model not installed' : link[connection] ?? 'Kokoro unavailable';
      const serviceLabel = kokoro ? kokoroState : link[connection] ?? '';
      dot.dataset.phase = state.status === 'error' || connectionFailed ? 'error' : state.status ?? 'idle';
      write(status, original ? (notice || `${phase[state.status]} · ${state.rate}×`) : count
        ? `${phase[state.status]} · ${state.rate}× · Segment ${state.index + 1}/${count} · Paragraph ${state.paragraph + 1}/${state.paragraphCount}\n${serviceLabel}${webpage && notice ? '\n' + notice : ''}`
        : [notice || 'Choose a completed response to read.', serviceLabel].filter(Boolean).join('\n'));
      disclosure.textContent = paid && state.estimate
        ? `ElevenLabs receives the text. Estimate: up to ${state.estimate} credits if uncached.` +
          (state.cacheResult === 'hit' ? ' Last audio was a disk cache hit.' : '')
        : 'ElevenLabs receives the text being read and may use credits.' + (youtube || webpage ? '' : ' Auto-read is opt-in for ElevenLabs.');
      write(segment, state.segment ?? '');
      timeline.update(state, source, time, visible && !minimized);
      const message = state.error || connectionError || (state.needsApproval
        ? 'This response exceeds your confirmation threshold. Approve & resume or select macOS speech.' : count && !webpage ? notice : '');
      write(error, message);
      error.hidden = !message;
      noticeActions.hidden = controls.get('approve').hidden && controls.get('retry').hidden && controls.get('browserFallback').hidden && controls.get('reconnect').hidden;
      const newlyOpened = !original && diagnostic && diagnosticDetails.hidden;
      diagnosticDetails.hidden = original || !diagnostic;
      if (newlyOpened && !minimized) diagnosticDetails.scrollIntoView({ block: 'nearest' });
      controls.get('diagnostics').setAttribute('aria-expanded', String(diagnostic));
      controls.get('checkService').disabled = probing;
      write(diagnosticOutput, [
        `Service: ${probing ? 'Checking' : link[connection] ?? 'Not checked'}`,
        ...(kokoro ? [kokoroState] : []),
        ...(youtube || webpage ? [] : [
          `Detected assistant responses: ${counts.detected}`,
          `Completed responses: ${counts.completed}`,
          `Streaming responses: ${counts.streaming}`,
        ]),
        `Available voices: ${voices.length}`,
        `Latest error: ${latestError || 'None'}`,
        ...[synthesisError, voiceError].filter(Boolean).map(detail => {
          const fields = [`HTTP ${detail.status}`, detail.code, detail.legacyCode,
            detail.type === detail.code ? undefined : detail.type, detail.message].filter(Boolean);
          return `ElevenLabs ${detail.operation.toLowerCase()}: ${fields.join(' · ')}`;
        }),
      ].join('\n'));
    }

    return { host, render, advancedOpen: () => !settings.hidden };
  }

  function watchRecovery(isOffline, reconnect) {
    let nextCheck = 0;
    function wake() {
      if (document.visibilityState === 'hidden' || !isOffline() || Date.now() < nextCheck) return;
      nextCheck = Date.now() + 30_000;
      reconnect();
    }
    for (const event of ['online', 'focus', 'pageshow']) window.addEventListener(event, wake);
    document.addEventListener('visibilitychange', wake);
  }

  return { create, icon, watchRecovery };
})();
