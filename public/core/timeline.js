var promptReaderTimeline = globalThis.promptReaderTimeline ?? (() => {
  const style = new CSSStyleSheet();
  style.replaceSync(`
    .playback-timeline { position: relative; min-width: 0; }
    .playback-timeline [hidden] { display: none; }
    .playback-timeline input[type="range"] {
      --thumb: 14px;
      appearance: none; display: block; box-sizing: border-box; width: 100%;
      min-height: 0; height: 28px; margin: 0; border: 0; padding: 0; border-radius: 4px;
      background: transparent; cursor: pointer; touch-action: none;
    }
    .playback-timeline input:disabled { opacity: .45; cursor: default; }
    .playback-timeline input:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .playback-timeline input::-webkit-slider-runnable-track {
      height: 4px; border-radius: 4px;
      background: linear-gradient(to right, var(--action, var(--accent)) var(--fill, 0%), var(--raised) var(--fill, 0%));
    }
    .playback-timeline input::-webkit-slider-thumb {
      appearance: none; width: var(--thumb); height: var(--thumb); margin-top: -5px;
      border: 1px solid var(--raised); border-radius: 50%; background: var(--action, var(--accent));
    }
    .playback-timeline input::-moz-range-track {
      height: 4px; border-radius: 4px;
      background: linear-gradient(to right, var(--action, var(--accent)) var(--fill, 0%), var(--raised) var(--fill, 0%));
    }
    .playback-timeline input::-moz-range-thumb {
      width: 12px; height: 12px; border: 1px solid var(--raised);
      border-radius: 50%; background: var(--action, var(--accent));
    }
    .timeline-preview {
      position: absolute; z-index: 1; inset: auto 0 100%; display: grid; gap: .22rem;
      padding: .45rem .6rem; border: 1px solid var(--line); border-radius: .5rem;
      background: var(--panel, var(--surface)); color: var(--text); font-size: .75rem; pointer-events: none;
      overflow-wrap: anywhere; text-align: start;
    }
    .timeline-preview span {
      display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
    }
    .timeline-preview span:empty { display: none; }
    .timeline-time { color: var(--secondary); font-size: .72rem; font-variant-numeric: tabular-nums; }
    @media (forced-colors: active) {
      .playback-timeline input[type="range"] { appearance: auto; }
    }
  `);

  const precision = 1_000_000;
  const clamp = value => Math.min(1, Math.max(0, value));
  function clock(seconds, tenths = false) {
    const value = Math.floor(seconds);
    const time = `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
    return tenths ? `${time}.${Math.floor(seconds * 10) % 10}` : time;
  }

  function create(root, onSeek) {
    if (!root.adoptedStyleSheets.includes(style)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, style];
    const element = document.createElement('div');
    element.className = 'playback-timeline';
    const input = document.createElement('input');
    input.id = 'progress';
    input.type = 'range';
    input.min = '0';
    input.max = '1';
    input.step = String(1 / precision);
    input.value = '0';
    input.disabled = true;
    input.setAttribute('aria-label', 'Playback timeline');
    input.setAttribute('dir', 'ltr');
    const preview = document.createElement('div');
    preview.id = 'timeline-preview';
    preview.className = 'timeline-preview';
    preview.hidden = true;
    preview.setAttribute('aria-hidden', 'true');
    const timestamp = document.createElement('strong');
    const sentence = document.createElement('span');
    preview.append(timestamp, sentence);
    element.append(input, preview);

    let model;
    let state = {};
    const durations = new Map();
    let sampledAt;
    let frame;
    let pointer;
    let hover;
    let pending;
    let timeLabel;
    const total = () => model.segments.at(-1)[2];
    const start = index => model.segments[index - 1]?.[2] ?? 0;
    const location = (index, offset) => (start(index) + offset * (model.segments[index][2] - start(index))) / total();

    function target(fraction) {
      const position = fraction * total();
      let first = 0;
      let last = model.segments.length - 1;
      while (first < last) {
        const middle = Math.floor((first + last) / 2);
        if (model.segments[middle][2] <= position) first = middle + 1;
        else last = middle;
      }
      const index = first;
      const base = start(index);
      const offset = clamp((position - base) / (model.segments[index][2] - base));
      return { index, offset };
    }

    function estimate(fraction) {
      return clock(total() * fraction * 60 / (180 * state.normalRate));
    }

    function describe(index, offset, precise = false) {
      if (model.videoDuration) return `Video ${clock(offset * model.videoDuration, precise)}`;
      const duration = durations.get(index);
      const label = `Est. ${estimate(location(index, offset))} · Sentence ${index + 1}/${model.segments.length}`;
      const cue = model.videoTimes ? ` · Video cue ${clock(model.videoTimes[index], precise)}` : '';
      const audio = duration ? ` · Clip ${clock(duration * Math.min(offset, .999), precise)} (audio)` : '';
      return label + cue + audio;
    }

    function paint(now) {
      frame = undefined;
      if (input.disabled) return;
      const { index, position, status, rate, duration } = state;
      const advancing = status === 'playing' && duration && now - sampledAt < 350;
      const offset = advancing ? clamp(position + Math.max(0, now - sampledAt) * rate / (1000 * duration)) : position;
      const current = pending ?? { index, offset };
      const fraction = location(current.index, current.offset);
      const dragged = pointer === undefined ? undefined : hover;
      const value = Math.round((dragged ?? fraction) * precision) / precision;
      if (input.valueAsNumber !== value) input.valueAsNumber = value;
      input.style.setProperty('--fill', `${value * 100}%`);
      if (timeLabel) {
        const label = model.videoDuration
          ? `${clock(fraction * model.videoDuration)} / ${clock(model.videoDuration)}`
          : `Est. ${estimate(fraction)} / ${estimate(1)}` +
            (model.videoTimes ? ` · Video ${clock(model.videoTimes[current.index])}` : '');
        if (timeLabel.textContent !== label) timeLabel.textContent = label;
      }
      const selected = dragged === undefined ? current : target(dragged);
      const accessible = describe(selected.index, selected.offset);
      if (input.getAttribute('aria-valuetext') !== accessible) input.setAttribute('aria-valuetext', accessible);
      if (advancing && !pending && !document.hidden) frame = requestAnimationFrame(paint);
    }

    function redraw() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      paint(performance.now());
    }

    function showPreview(fraction) {
      hover = fraction;
      preview.hidden = fraction === undefined;
      if (fraction === undefined) return;
      const { index, offset } = target(fraction);
      const [from, to] = model.segments[index];
      timestamp.textContent = model.videoDuration || durations.has(index)
        ? describe(index, offset, true) : `${describe(index, 0, true)} · Start of sentence`;
      sentence.textContent = model.text.slice(from, to).trim();
    }

    function cancelDrag() {
      const captured = pointer;
      pointer = undefined;
      if (captured !== undefined && input.hasPointerCapture(captured)) input.releasePointerCapture(captured);
      showPreview(undefined);
    }

    function update(next, source, label, enabled = true) {
      if (source !== model || next.timelineRevision !== state.timelineRevision) {
        cancelDrag();
        durations.clear();
        pending = undefined;
      }
      model = source;
      const wasDisabled = input.disabled;
      input.disabled = !enabled || !next.count || !source?.segments.length;
      timeLabel = label;
      if (input.disabled) {
        if (!wasDisabled) cancelDrag();
        pending = undefined;
        input.value = '0';
        input.style.removeProperty('--fill');
        input.removeAttribute('aria-valuetext');
        if (label && label.textContent) label.textContent = '';
      }
      if (next.duration) durations.set(next.index, next.duration);
      else if (next.status === 'error') durations.delete(next.index);
      const changed = next.index !== state.index || next.position !== state.position || next.status !== state.status ||
        next.duration !== state.duration || next.rate !== state.rate;
      if (changed) {
        sampledAt = performance.now();
        pending = undefined;
      }
      const refreshPreview = next.duration !== state.duration || next.normalRate !== state.normalRate;
      state = next;
      if (refreshPreview && hover !== undefined) showPreview(hover);
      redraw();
    }

    function fromPointer(event) {
      const bounds = input.getBoundingClientRect();
      // The range's thumb center travels between the half-thumb insets.
      return clamp((event.clientX - bounds.left - 7) / Math.max(1, bounds.width - 14));
    }

    async function commit(index, requested) {
      const selection = { index, offset: model.videoDuration ? requested : durations.has(index) ? Math.min(requested, .999) : 0 };
      pending = selection;
      redraw();
      try {
        await onSeek(index, requested);
      } finally {
        if (pending === selection) {
          pending = undefined;
          redraw();
        }
      }
    }

    input.addEventListener('pointerdown', event => {
      if (input.disabled || pointer !== undefined || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      input.focus({ preventScroll: true });
      pointer = event.pointerId;
      input.setPointerCapture(pointer);
      showPreview(fromPointer(event));
      redraw();
    });
    input.addEventListener('pointermove', event => {
      if (input.disabled || pointer !== undefined || event.pointerType === 'touch') return;
      showPreview(fromPointer(event));
    });
    // Keep tracking the held pointer if Chromium transfers capture during a drag.
    document.addEventListener('pointermove', event => {
      if (event.pointerId !== pointer) return;
      if (event.pointerType === 'mouse' && !event.buttons) cancelDrag();
      else showPreview(fromPointer(event));
      redraw();
    }, true);
    document.addEventListener('pointerup', event => {
      if (event.pointerId !== pointer) return;
      const { index, offset } = target(fromPointer(event));
      cancelDrag();
      commit(index, offset);
    }, true);
    document.addEventListener('pointercancel', event => {
      if (event.pointerId !== pointer) return;
      cancelDrag();
      redraw();
    }, true);
    window.addEventListener('blur', () => {
      if (pointer === undefined) return;
      cancelDrag();
      redraw();
    });
    input.addEventListener('pointerleave', () => { if (pointer === undefined) showPreview(undefined); });
    input.addEventListener('keydown', event => {
      if (input.disabled || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (pointer !== undefined) {
        if (event.key !== 'Tab') event.preventDefault();
        if (event.key === 'Escape') {
          cancelDrag();
          redraw();
        }
        return;
      }
      const index = pending?.index ?? state.index;
      if (model.videoDuration) {
        const step = 5 / model.videoDuration;
        const current = pending?.offset ?? state.position;
        const destinations = { ArrowLeft: current - step, ArrowDown: current - step,
          ArrowRight: current + step, ArrowUp: current + step, Home: 0, End: 1,
          PageDown: current - .1, PageUp: current + .1 };
        if (!Object.hasOwn(destinations, event.key)) return;
        event.preventDefault();
        showPreview(undefined);
        commit(0, clamp(destinations[event.key]));
        return;
      }
      const last = model.segments.length - 1;
      const destinations = {
        ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1,
        Home: 0, End: last,
        PageDown: target(clamp(location(index, 0) - .1)).index,
        PageUp: target(clamp(location(index, 0) + .1)).index,
      };
      if (!Object.hasOwn(destinations, event.key)) return;
      event.preventDefault();
      showPreview(undefined);
      commit(Math.max(0, Math.min(last, destinations[event.key])), 0);
    });
    input.addEventListener('input', () => {
      if (input.disabled || pointer !== undefined) return;
      const { index, offset } = target(input.valueAsNumber);
      commit(index, offset);
    });
    return { element, update };
  }

  return { create };
})();
