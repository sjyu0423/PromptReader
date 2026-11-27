import { segmentSource } from '../public/core/segmentation.js';
import { speechText } from '../public/core/speech-text.js';

export const NO_BROWSER_VOICES = 'Chrome did not find an eligible speech voice. Install a system voice, then select Check service to try again.';

function voiceId(voice) {
  return (voice.localService === true ? 'local:' : 'network:') + JSON.stringify([voice.voiceURI, voice.lang]);
}

export function browserVoiceList(synthesis = globalThis.speechSynthesis, timeout = 1400) {
  function inventory() {
    return [...new Map((synthesis?.getVoices() ?? []).map(voice => {
      const id = voiceId(voice);
      return [id, { id, name: voice.name, language: voice.lang, network: voice.localService !== true, default: voice.default }];
    }).filter(([id]) => id.length <= 512)).values()];
  }
  const immediate = inventory();
  if (!synthesis || immediate.length) return Promise.resolve(immediate);
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(inventory()), timeout);
    function finish(voices) {
      clearTimeout(timer);
      synthesis.removeEventListener('voiceschanged', changed);
      resolve(voices);
    }
    function changed() {
      const voices = inventory();
      if (voices.length) finish(voices);
    }
    synthesis.addEventListener('voiceschanged', changed);
    changed();
  });
}

export function chooseBrowserVoice(voices, preferred, allowNetwork, language = globalThis.navigator?.language) {
  const local = voices.filter(voice => !voice.network);
  const lang = language?.toLowerCase();
  return (voices.find(voice => voice.id === preferred && (!voice.network || allowNetwork)) ??
    local.find(voice => voice.default) ??
    local.find(voice => voice.language.toLowerCase() === lang) ??
    local.find(voice => voice.language.toLowerCase().split('-')[0] === lang?.split('-')[0]) ??
    local[0])?.id ?? '';
}

// This adapter prepares text, not audio. The shared controller never buffers or caches its results.
export const browserSpeechText = {
  provider: { preload: false, retry: false },
  async get(document, index, voice) { return { text: speechText(segmentSource(document, index)), voice }; },
  keepPending() {},
  invalidate() {},
};

export function browserSpeechMedia(allowNetwork, {
  synthesis = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance,
  startTimeout = 8000, finishTimeout = 90_000,
} = {}) {
  return {
    load({ text, voice }, events) {
      let current;
      let rate = 1;
      let disposed = false;

      function cancel() {
        const previous = current;
        current = undefined;
        if (!previous) return;
        clearTimeout(previous.timer);
        synthesis.cancel();
        previous.resolve();
      }

      function play() {
        if (disposed || current) return Promise.resolve();
        const selected = synthesis?.getVoices().find(candidate => voiceId(candidate) === voice);
        if (!selected || !Utterance) return Promise.reject(new Error('This browser voice is unavailable. Choose another voice.'));
        if (selected.localService !== true && !allowNetwork()) {
          return Promise.reject(new Error('Allow network browser voices before using this voice.'));
        }
        const utterance = new Utterance(text);
        utterance.voice = selected;
        utterance.lang = selected.lang;
        utterance.rate = rate;

        return new Promise((resolve, reject) => {
          const ticket = { resolve, timer: setTimeout(() => fail('The browser voice did not start.'), startTimeout) };
          current = ticket;
          function fail(message) {
            if (ticket !== current) return;
            current = undefined;
            clearTimeout(ticket.timer);
            synthesis.cancel();
            const error = new Error(message);
            events.error(error);
            reject(error);
          }
          utterance.onstart = () => {
            if (ticket !== current) return;
            clearTimeout(ticket.timer);
            ticket.timer = setTimeout(() => fail('The browser voice stopped reporting progress.'), finishTimeout);
            resolve();
            events.playing?.();
          };
          utterance.onend = () => {
            if (ticket !== current) return;
            clearTimeout(ticket.timer);
            current = undefined;
            resolve();
            events.ended();
          };
          utterance.onerror = () => fail('Chrome could not play this utterance. Try this sentence again or choose another voice.');
          try { synthesis.speak(utterance); } catch { fail('Chrome rejected this utterance.'); }
        });
      }

      return {
        play,
        pause: cancel,
        dispose() { disposed = true; cancel(); },
        setRate(value) {
          if (value === rate) return;
          rate = value;
          if (current) {
            cancel();
            events.waiting?.();
            play().catch(events.error);
          }
        },
      };
    },
  };
}
