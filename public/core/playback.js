import { playbackRate, DEFAULT_RATE } from './preferences.js';
import { playbackSnapshot } from './state.js';

const MAX_LOOKAHEAD = 4;
const MAX_LOCAL_PREFETCH = 2;

export class PlaybackController {
  #document;
  #voice;
  #index = 0;
  #status = 'idle';
  #normalRate = DEFAULT_RATE;
  #replay;
  #error = '';
  #position = 0;
  #track;
  #revision = 0;
  #onChange;
  #buffer = new Map();
  #clipSeconds;
  #durations = new Map();
  #timelineRevision = 0;

  constructor({ generation, media, onChange = () => {} }) {
    this.generation = generation;
    this.media = media;
    this.#onChange = onChange;
  }

  get state() {
    return playbackSnapshot(this.#document, this.#index, this.#status, this.#normalRate,
      this.#replay, this.#error, this.#position, this.#durations.get(this.#index), this.#timelineRevision);
  }

  #publish() {
    this.#onChange(this.state);
  }

  setDocument(document, voice) {
    this.#document = document;
    this.#voice = voice;
    this.#clipSeconds = undefined;
    this.#durations.clear();
    ++this.#timelineRevision;
    this.stop();
  }

  setVoice(voice) {
    if (voice === this.#voice) return;
    this.#voice = voice;
    this.#clipSeconds = undefined;
    this.#durations.clear();
    ++this.#timelineRevision;
    this.discardBuffer();
    this.#replay = undefined;
    if (this.#document) this.#seek(this.#index, this.#active());
  }

  setRate(rate) {
    this.#normalRate = playbackRate(rate);
    this.#track?.setRate(this.state.rate);
    this.#fillBuffer();
    this.#publish();
  }

  #active() {
    return this.#status === 'playing' || this.#status === 'loading';
  }

  #release() {
    ++this.#revision;
    const track = this.#track;
    this.#track = undefined;
    track?.dispose();
  }

  discardBuffer() {
    this.#buffer.clear();
    this.generation.keepPending();
  }

  #lookahead() {
    const provider = this.generation.provider;
    if (provider?.preload === false) return 0;
    if (provider?.retry === false) return 1;
    const rate = this.state.rate;
    const clipMs = (this.#clipSeconds ?? 2) * 1000 / rate;
    const generationMs = this.generation.latencyMs ?? 120;
    // Leave an extra clip at extreme speeds to absorb variation between sentences.
    return Math.min(MAX_LOOKAHEAD, Math.ceil((generationMs + 75) / clipMs) + Number(rate > 3));
  }

  #trimBuffer(index, ahead) {
    for (const buffered of this.#buffer.keys()) {
      if (buffered < index || buffered > index + ahead) this.#buffer.delete(buffered);
    }
    this.generation.keepPending(this.#document, index, this.#voice, ahead);
  }

  #fillBuffer() {
    if (this.#status !== 'playing') return;
    const ahead = this.#lookahead();
    const parallel = this.generation.provider?.retry === false ? 1 : MAX_LOCAL_PREFETCH;
    let pending = 0;
    for (const entry of this.#buffer.values()) if (entry.pending) pending++;
    for (let index = this.#index + 1; index <= this.#index + ahead && this.#document.segments[index] && pending < parallel; index++) {
      if (this.#buffer.has(index)) continue;
      const entry = { pending: true, result: this.generation.get(this.#document, index, this.#voice) };
      this.#buffer.set(index, entry);
      pending++;
      const settled = () => {
        if (this.#buffer.get(index) !== entry) return;
        entry.pending = false;
        this.#fillBuffer();
      };
      entry.result.then(settled, settled);
    }
  }

  async play() {
    if (!this.#document || this.#active()) return;
    if (this.#status === 'ended') {
      this.#index = 0;
      this.#position = 0;
    }
    if (!this.#track) return this.#load();
    const track = this.#track;
    this.#status = 'loading';
    this.#publish();
    await this.#startTrack(track);
  }

  pause() {
    if (!this.#active()) return;
    this.#status = 'paused';
    if (this.#track) {
      ++this.#revision;
      this.#track.pause();
    } else {
      this.#release();
    }
    this.#trimBuffer(this.#index, 0);
    this.#publish();
  }

  stop() {
    this.#release();
    this.discardBuffer();
    this.#index = 0;
    this.#status = 'idle';
    this.#replay = undefined;
    this.#error = '';
    this.#position = 0;
    this.#publish();
  }

  moveSentence(delta) {
    this.seekSentence(this.#index + delta);
  }

  seekSentence(index) {
    if (this.#document && Number.isInteger(index)) this.#navigate(index);
  }

  seekTimeline(index, fraction) {
    if (!Number.isInteger(index) || !this.#document?.segments[index] || !Number.isFinite(fraction)) return;
    const play = this.#active();
    const position = this.#durations.has(index) ? Math.max(0, Math.min(fraction, 0.999)) : 0;
    this.#replay = undefined;
    if (index === this.#index && this.#track?.seekFraction) {
      this.#position = position;
      try {
        this.#track.setRate(this.#normalRate);
        this.#track.seekFraction(position);
      } catch (error) {
        return this.#fail('Playback', error);
      }
      this.#publish();
      this.#fillBuffer();
      return;
    }
    // Cancel stale preloads but keep requests still useful at the new position.
    this.#trimBuffer(index, play ? this.#lookahead() : 0);
    return this.#seek(index, play, position);
  }

  moveParagraph(delta) {
    if (!this.#document) return;
    const target = this.state.paragraph + delta;
    const paragraph = this.#document.paragraphs[target];
    if (paragraph) this.#navigate(paragraph.first);
  }

  #navigate(index) {
    if (!this.#document.segments[index] || index === this.#index) return;
    this.#replay = undefined;
    this.#seek(index, this.#active());
  }

  #seek(index, play, position = 0) {
    this.#release();
    this.#index = index;
    this.#status = 'paused';
    this.#position = position;
    this.#error = '';
    if (play) return this.#load();
    this.#trimBuffer(index, 0);
    this.#publish();
  }

  replaySentence() {
    if (!this.#document) return;
    this.#replay = { kind: 'sentence', last: this.#index };
    return this.#seek(this.#index, true);
  }

  replayParagraph() {
    if (!this.#document) return;
    const paragraph = this.#document.paragraphs[this.state.paragraph];
    this.#replay = { kind: 'paragraph', last: paragraph.last };
    return this.#seek(paragraph.first, true);
  }

  async #load() {
    const resumePosition = this.#position;
    this.#release();
    const revision = this.#revision;
    const document = this.#document;
    const index = this.#index;
    const voice = this.#voice;
    const provider = this.generation.provider;
    const retained = provider?.retry === false || provider?.preload === false ? this.#lookahead() : MAX_LOOKAHEAD;
    this.#trimBuffer(index, retained);
    const buffered = this.#buffer.get(index)?.result;
    this.#status = 'loading';
    this.#error = '';
    this.#publish();

    let audio;
    const attempts = this.generation.provider?.retry === false ? 1 : 2;
    for (let attempt = 0; attempt < attempts; ++attempt) {
      try {
        // A paid prefetch failure is reported at its sentence. Retry must be explicit.
        audio = await (attempts === 1 && buffered ? buffered : this.generation.get(document, index, voice));
        break;
      } catch (error) {
        if (revision !== this.#revision) return;
        if (attempt === attempts - 1) {
          this.#fail('Synthesis', error);
          return;
        }
      }
    }
    if (revision !== this.#revision) return;

    let track;
    try {
      track = this.media.load(audio, {
        ended: () => {
          if (track === this.#track && this.#active()) this.#advance();
        },
        progress: position => {
          if (track !== this.#track) return;
          this.#position = position;
          this.#publish();
        },
        duration: seconds => {
          if (track !== this.#track || !Number.isFinite(seconds) || seconds <= 0) return;
          this.#durations.set(index, seconds);
          this.#clipSeconds = this.#clipSeconds === undefined ? seconds : this.#clipSeconds * 0.75 + seconds * 0.25;
          this.#publish();
          this.#fillBuffer();
        },
        waiting: () => {
          if (track !== this.#track || this.#status !== 'playing') return;
          this.#status = 'loading';
          this.#publish();
        },
        playing: () => this.#markPlaying(track),
        error: error => {
          if (track === this.#track) this.#fail('Playback', error);
        },
      });
      this.#track = track;
      track.setRate(this.state.rate);
      if (resumePosition) track.seekFraction?.(resumePosition);
      this.#buffer.delete(index);
      await this.#startTrack(track);
    } catch (error) {
      if (revision === this.#revision) this.#fail('Playback', error);
    }
  }

  async #startTrack(track) {
    const revision = this.#revision;
    try {
      await track.play();
      if (revision === this.#revision) this.#markPlaying(track);
    } catch (error) {
      if (revision === this.#revision) this.#fail('Playback', error);
    }
  }

  #markPlaying(track) {
    if (track !== this.#track || this.#status !== 'loading') return;
    this.#status = 'playing';
    this.#publish();
    this.#fillBuffer();
  }

  #advance() {
    if (this.#replay?.last === this.#index) this.#replay = undefined;
    if (this.#index + 1 < this.#document.segments.length) {
      return this.#seek(this.#index + 1, true);
    }
    this.#release();
    this.discardBuffer();
    this.#status = 'ended';
    this.#position = 1;
    this.#publish();
  }

  #fail(stage, error) {
    if (stage === 'Playback') {
      this.#durations.delete(this.#index);
      this.generation.invalidate(this.#document, this.#index, this.#voice);
    }
    this.#release();
    this.discardBuffer();
    this.#status = 'error';
    this.#error = `${stage} failed at segment ${this.#index + 1}. ${error?.message ?? error} Select Retry to try this segment again.`;
    this.#publish();
  }
}
