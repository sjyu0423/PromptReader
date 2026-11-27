import { REPLAY_RATE } from './preferences.js';

export function playbackSnapshot(document, index, status, normalRate, replay, error, position, duration, timelineRevision) {
  const segment = document?.segments[index];
  return {
    status, index, normalRate, error, position, duration, timelineRevision,
    rate: replay ? REPLAY_RATE : normalRate,
    replay: replay?.kind ?? null,
    count: document?.segments.length ?? 0,
    paragraph: segment?.paragraph ?? 0,
    paragraphCount: document?.paragraphs.length ?? 0,
  };
}
