// This script is injected into the test-only unpacked copy before the engine loads.
const urls = new Map();
const makeUrl = URL.createObjectURL.bind(URL);
const revokeUrl = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = blob => {
  const url = makeUrl(blob);
  urls.set(url, blob);
  return url;
};
URL.revokeObjectURL = url => {
  urls.delete(url);
  revokeUrl(url);
};

globalThis.silentMedia = { tracks: [], maxActive: 0 };
globalThis.Audio = class SilentAudio extends EventTarget {
  constructor() {
    super();
    silentMedia.tracks.push(this);
  }

  async play() {
    this.active = true;
    silentMedia.maxActive = Math.max(silentMedia.maxActive, silentMedia.tracks.filter(track => track.active).length);
    this.decoded ??= await new OfflineAudioContext(1, 1, 22050)
      .decodeAudioData(await urls.get(this.src).arrayBuffer());
  }

  pause() { this.active = false; }
  removeAttribute() { this.src = ''; }
  load() {}
  end() {
    this.active = false;
    this.dispatchEvent(new Event('ended'));
  }
};
