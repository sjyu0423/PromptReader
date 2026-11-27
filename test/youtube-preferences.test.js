import assert from 'node:assert/strict';
import test from 'node:test';
import { youtubePlaybackSettings, youtubePreferences } from '../extension/settings.js';

test('YouTube activates by default with video controls and existing player preferences', () => {
  assert.deepEqual(youtubePreferences(), {
    autoOpen: true, rememberRate: true, rememberCorner: true, defaultMode: 'originalVideo',
  });
  assert.deepEqual(youtubePreferences({ autoOpen: false, rememberRate: false, rememberCorner: false,
    defaultMode: 'transcriptReader', unknown: true }), {
    autoOpen: false, rememberRate: false, rememberCorner: false, defaultMode: 'transcriptReader',
  });
  assert.equal(youtubePreferences({ defaultMode: 'unknown' }).defaultMode, 'originalVideo');
});

test('temporary YouTube speed never changes the saved shared setting', () => {
  const saved = { rate: 3.25, brainRotPreviousRate: null, youtube: youtubePreferences({ rememberRate: false }) };
  assert.equal(youtubePlaybackSettings(saved).rate, 1);
  assert.deepEqual(youtubePlaybackSettings(saved, { rate: 4, brainRotPreviousRate: 1 }), {
    ...saved, rate: 4, brainRotPreviousRate: 1,
  });
  assert.equal(saved.rate, 3.25);
  const remembered = { ...saved, youtube: youtubePreferences() };
  assert.equal(youtubePlaybackSettings(remembered, { rate: 4 }), remembered);
});
