export const browserAudio = {
  load(blob, events) {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    audio.preload = 'auto';
    let targetFraction;
    const seek = () => {
      if (targetFraction !== undefined && Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = audio.duration * Math.min(targetFraction, 0.999);
        targetFraction = undefined;
      }
    };
    const listeners = {
      ended: events.ended,
      waiting: () => events.waiting?.(),
      playing: () => events.playing?.(),
      loadedmetadata: () => {
        seek();
        events.duration?.(audio.duration);
      },
      timeupdate: () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          events.progress(Math.min(1, audio.currentTime / audio.duration));
        }
      },
      error: () => events.error(new Error(audio.error?.message || 'The browser could not decode the audio.')),
    };
    for (const [event, handler] of Object.entries(listeners)) audio.addEventListener(event, handler);
    audio.preservesPitch = true;
    audio.src = url;
    return {
      play: () => audio.play(),
      pause: () => audio.pause(),
      setRate: value => { audio.playbackRate = value; },
      seekFraction: value => {
        targetFraction = value;
        seek();
      },
      dispose: () => {
        for (const [event, handler] of Object.entries(listeners)) audio.removeEventListener(event, handler);
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        URL.revokeObjectURL(url);
      },
    };
  },
};
