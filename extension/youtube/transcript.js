const promptReaderYouTubeTranscript = (() => {
  const rowSelector = 'transcript-segment-view-model, ytd-transcript-segment-renderer';
  const timeSelector = '.ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp, [data-start-ms]';
  const textSelector = '.ytwTranscriptSegmentViewModelText, .segment-text, span[role="text"]';

  function parseTime(value) {
    const fields = value.trim().split(':');
    if (fields.length < 2 || fields.length > 3 || !fields.every((field, index) =>
      /^\d+$/.test(field) && (index === 0 || Number(field) < 60))) return undefined;
    const seconds = fields.reduce((total, field) => total * 60 + Number(field), 0);
    return Number.isFinite(seconds) ? seconds : undefined;
  }

  function rows(root) {
    return [...root.querySelectorAll(rowSelector)].filter(row => row.getClientRects().length);
  }

  function read(root, video, staleRows = new Map()) {
    const captions = [];
    for (const row of rows(root)) {
      if (staleRows.get(row) === row.textContent) continue;
      const timestamp = row.querySelector(timeSelector);
      const text = (row.querySelector(textSelector) ??
        [...row.querySelectorAll('.yt-core-attributed-string')].find(span => !timestamp?.contains(span)))?.textContent;
      const ms = row.dataset.startMs ?? timestamp?.dataset.startMs;
      const time = ms !== undefined && ms !== '' ? Number(ms) / 1000 : parseTime(timestamp?.textContent ?? '');
      if (text) captions.push({ time, text });
    }
    if (!captions.length && !staleRows.size) {
      const tracks = [...(video?.textTracks ?? [])].filter(track => ['captions', 'subtitles'].includes(track.kind));
      const track = tracks.find(track => track.mode === 'showing' && track.cues?.length) ??
        tracks.find(track => track.cues?.length);
      for (const cue of track?.cues ?? []) captions.push({
        time: cue.startTime, text: cue.getCueAsHTML?.().textContent ?? cue.text ?? '',
      });
    }
    return build(captions);
  }

  function build(captions) {
    const cues = [];
    const pieces = [];
    let offset = 0;
    for (const { time, text } of captions.slice().sort((a, b) => a.time - b.time)) {
      if (!Number.isFinite(time) || time < 0) continue;
      const words = text.replace(/\s+/gu, ' ').trim();
      if (!words) continue;
      if (offset + words.length > 1_000_000) throw new Error('This transcript exceeds the reader’s 1,000,000 character limit.');
      cues.push({ time, offset });
      pieces.push(words);
      offset += words.length + 2;
    }
    return { text: pieces.join('\n\n'), cues };
  }

  function cueAt(cues, target, key) {
    let first = 0;
    let last = cues.length - 1;
    while (first < last) {
      const middle = Math.ceil((first + last) / 2);
      if (cues[middle][key] <= target) first = middle;
      else last = middle - 1;
    }
    return cues[first];
  }

  function align(cues, segments) {
    return segments.map(([offset]) => cueAt(cues, offset, 'offset').time);
  }

  function transcriptButton(root) {
    return root.querySelector('ytd-video-description-transcript-section-renderer button, ' +
      'button[aria-label="Show transcript" i], button[title="Show transcript" i]') ??
      [...root.querySelectorAll('#description button, #description-inline-expander button')]
        .find(button => button.textContent.trim().toLowerCase() === 'show transcript');
  }

  return { read, build, cueAt, align, rows, transcriptButton };
})();
