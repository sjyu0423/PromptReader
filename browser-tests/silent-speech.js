// Injected into the disposable headless extension only. No browser speech or sound reaches the OS.
const voiceInventory = [
  { voiceURI: 'fixture-english', lang: 'en-US', name: 'Fixture English', localService: true, default: true },
  { voiceURI: 'fixture-french', lang: 'fr-FR', name: 'Fixture French', localService: true },
  { voiceURI: 'fixture-remote', lang: 'en-GB', name: 'Fixture Network', localService: false },
];

globalThis.silentSpeech = {
  history: [], current: undefined, maximum: 0, failure: false,
  finish() {
    const utterance = this.current;
    this.current = undefined;
    utterance?.onend();
  },
  fail() {
    this.current?.onerror();
  },
};

const mock = new EventTarget();
mock.getVoices = () => silentSpeech.empty ? [] : voiceInventory;
mock.speak = utterance => {
  const state = silentSpeech;
  state.maximum = Math.max(state.maximum, state.current ? 2 : 1);
  state.history.push({ text: utterance.text, rate: utterance.rate, voice: utterance.voice.name });
  state.current = utterance;
  queueMicrotask(() => {
    if (state.current === utterance) utterance.onstart();
  });
};
mock.cancel = () => {
  const utterance = silentSpeech.current;
  silentSpeech.current = undefined;
  queueMicrotask(() => utterance?.onerror());
};
Object.defineProperty(globalThis, 'speechSynthesis', { value: mock });
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
