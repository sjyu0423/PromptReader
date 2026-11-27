export const RECOVERY_DELAYS = [0, 300, 1000];

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export async function retryConnection(check, signal, delays = RECOVERY_DELAYS) {
  for (let attempt = 0; attempt < delays.length; attempt++) {
    signal?.throwIfAborted();
    if (delays[attempt]) await wait(delays[attempt], signal);
    try {
      return await check();
    } catch (error) {
      if (signal?.aborted || error.kind !== 'offline' || attempt === delays.length - 1) throw error;
    }
  }
}
