# Browser TTS decision and measurements

PromptReader uses Web Speech `speechSynthesis` in its existing Chrome offscreen document. That document owns the shared player across tabs and survives service-worker suspension while it remains open. Browser TTS needs no backend and adds no extension permissions. The alternative, `chrome.tts`, requires the `tts` permission. Its calls and events would have to cross from the playback document to the extension service worker because offscreen documents expose only the extension runtime API. Both APIs can return native start and end events. PromptReader advances at sentence boundaries and does not depend on word boundary events. [Chrome offscreen documents](https://developer.chrome.com/docs/extensions/reference/api/offscreen) · [Chrome TTS permission and events](https://developer.chrome.com/docs/extensions/reference/api/tts) · [Web Speech voice metadata](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService)

## Real measurements on Apple Silicon

Measurements used Chrome for Testing 156 on macOS, with Chrome’s normal autoplay policy, a disposable profile, a synthetic English passage, and utterance volume zero. Both APIs eventually reported 180 voices in this profile. Web Speech marked all 180 local. An early `chrome.tts.getVoices()` call returned zero before initialization. Inventory varies with the machine and profile. No network voice was available for live verification.

| Requested rate | Web Speech duration | Effective rate | `chrome.tts` duration | Effective rate |
| --- | ---: | ---: | ---: | ---: |
| 1× | 5.128 s | 1.00× | 5.119 s | 1.00× |
| 2× | 2.577 s | 1.99× | 2.587 s | 1.98× |
| 3× | 1.797 s | 2.85× | 1.764 s | 2.90× |
| 4× | 1.228 s | 4.18× | 1.218 s | 4.20× |

Effective rates divide each API’s measured 1× duration by the measured duration at the requested rate. This is one passage with Samantha, so other voices may limit or interpret speed differently. Web Speech reached its first start event in 7.9 ms in the recorded comparison run and around 1.0–2.8 ms on subsequent calls. `chrome.tts` reached start in 6.4 ms in its comparison run and 0.5–1.4 ms subsequently. These measurements start at the call to speak, after voice discovery. Each warm utterance reported 19 word boundaries. Listening quality and pitch were not assessed in the muted benchmark.

With the offscreen renderer’s network disabled, Web Speech reported `navigator.onLine === false`, kept its local inventory, and completed at both 1× and 4×. It then completed 30 consecutive 4× utterances over 36.8 seconds. That is a renderer-offline test. It leaves system-wide Wi-Fi transitions unverified.

| Disposable Chrome processes | Sum of process RSS | CPU over 3 idle seconds |
| --- | ---: | ---: |
| Before opening the speech document | 1,089.2 MiB across 11 processes | 5.10% of one core |
| After speaking | 998.1 MiB across 9 processes | 7.01% of one core |

These are short measurements of the whole test browser. Summed RSS double-counts shared memory, and the process mix changed between samples. They cannot isolate the extension’s incremental footprint. Browser TTS runs without the Node service or Kokoro worker. The prior local-service review measured about 56.5 MiB for idle Node and 681.9 MiB for a loaded Kokoro worker. Native Chrome WAV playback applies its requested speed after decoding and hit approximately 2.0 seconds for an 8-second clip at 4× in the regression fixture. The WAV route still offers cached audio and exact clip seeks. [Local service measurements](RELEASE_READINESS.md)

Run the benchmark from the source folder.

```sh
CHROME_FOR_TESTING_BIN="/absolute/path/to/Google Chrome for Testing" npm run bench:browser-speech
```

The comparison adds `tts` only to a disposable benchmark copy. The regular extension uses its existing permissions. An end-to-end smoke test used two real Samantha utterances with the backend unreachable. Both completed after DevTools stopped the extension worker during playback. Deterministic regressions use fake voices, including a fake network voice. They exercise consent, cross-tab handoff, autoplay controls, unavailable voices and the local-provider fallback.

## Limitations and store preparation

Browser voice and platform availability vary. Apple Silicon macOS and headless desktop Chrome were verified. Windows and Linux are unverified. Browser speech provides no reusable audio, exact clip duration, or sample-level seeking. Resume and rate changes restart the current sentence. Stored network permission and explicit voice selection are required for remote browser speech. Auto-read uses local voices only.

Chrome Web Store packaging and submission remain separate work. The listing still needs production assets and reviewer instructions, an accessible public privacy policy and accurate data-use disclosures, and verification that any Store-assigned extension identity interoperates with the optional service’s origin allowlist. [Chrome Web Store publishing](https://developer.chrome.com/docs/webstore/publish) · [User data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
