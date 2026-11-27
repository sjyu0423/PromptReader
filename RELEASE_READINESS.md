# PromptReader 1.0.0 release review

## Security and privacy

| Surface | Controls and findings |
| --- | --- |
| Local HTTP | The service binds to IPv4 loopback. It checks the Host header, restricts standalone calls to the local origin, and requires the pinned Chrome extension origin for extension routes. The health response contains the service name and version. |
| Chrome permissions | Manifest V3 uses storage, context menus, and an offscreen page for audio. Content scripts match ChatGPT and desktop YouTube. The extension’s network policy limits speech calls to localhost on port 4173. The manifest key is the public extension identity key. |
| Requests and errors | The service checks JSON type and size, provider and voice, synthesis length, and concurrency. HTTP header and request timeouts bound slow clients. Unexpected server errors return a fixed message. Provider diagnostics redact keys and submitted text. |
| Experimental ElevenLabs | The service requires explicit opt-in before key lookup, voice discovery, or paid synthesis. The key stays in macOS Keychain. Configurable session and monthly limits apply in the service. |
| Audio and temporary text | The private data directory uses mode 0700. New cache entries, configuration, service logs and temporary text use 0600. Cache WAVs contain audible source content and can be cleared in player settings. Synthesis removes temporary text and audio, and startup sweeps workspaces abandoned by crashed processes. |
| Dependencies | The Node application has zero npm dependencies. An OSV batch query returned no advisory IDs for the 16 pinned Kokoro Python packages on November 27, 2026. This package check does not cover the Node or Python runtime or every native library inside a wheel. [OSV API](https://google.github.io/osv.dev/post-v1-querybatch/) · [Node.js security releases](https://nodejs.org/en/blog/vulnerability) |
| Git history | A pattern scan of 14 pre-release commits found no common credential or private-key signatures and no tracked models, audio, usage files, or Chrome profiles. The private repository retains historical development paths and local author metadata. Publish the clean source export in a separate repository. |

PromptReader adds no telemetry. macOS speech and Kokoro render locally. Kokoro setup contacts the upstream release and package registry for installation. ElevenLabs receives text when users enable the provider and request cloud synthesis. ChatGPT and YouTube retain their own network and privacy behavior.

The pinned origin protects against ordinary web pages. Native local processes can forge HTTP headers. Leave experimental ElevenLabs disabled on shared or untrusted systems. File permissions protect against other ordinary accounts. Software running under your user account can read your files, and backups can retain deleted audio.

## Licensing and redistribution

The copyright holder approved Apache-2.0 for PromptReader’s own source. It provides permissive terms and an explicit patent grant. Keep the first release source-only and retain upstream component licenses. [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)

| Component | Distribution treatment |
| --- | --- |
| Kokoro v1.0 base weights | The upstream model card declares Apache-2.0. The FP16 ONNX artifact comes from the pinned kokoro-onnx release. For a future bundle, retain the upstream license and notices, document the conversion, and verify provenance. [Kokoro model card](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/README.md) · [Pinned release](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1) |
| Voice pack | The release supplies 54 voice styles and PromptReader exposes 41. The model repository documents voice styles and declares Apache-2.0. Verify per-voice provenance and attribution for the exact packed artifact before mirroring it. [Voice documentation](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md) |
| Python speech runtime | `kokoro-onnx` and ONNX Runtime declare MIT. The full Python closure also includes MIT-family, BSD, Apache-2.0, PSF, and mixed bundled-component terms. The requirements file records exact wheel hashes. Include applicable licenses and notices with any future redistribution. [kokoro-onnx license](https://github.com/thewh1teagle/kokoro-onnx/blob/main/LICENSE) · [ONNX Runtime license](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) |
| Phonemization | The MIT `espeakng-loader` wrapper loads GPL eSpeak NG, and Phonemizer also carries GPLv3 terms. Keep those wheels and binaries out of the release. Review whether a bundled combination is covered and how to supply license texts and corresponding source if distributing GPL binaries. The stdio worker boundary alone leaves that determination open. [Loader license](https://github.com/thewh1teagle/espeakng-loader/blob/main/LICENSE) · [eSpeak NG license](https://github.com/espeak-ng/espeak-ng/blob/master/COPYING) · [Phonemizer license](https://github.com/bootphon/phonemizer/blob/master/LICENSE) |
| SoundFile | The wrapper is BSD-licensed. The platform wheel can include LGPL libsndfile. Review binary notices, corresponding source, and library replacement requirements before packaging it. [SoundFile installation](https://github.com/bastibe/python-soundfile#installation) · [libsndfile licensing](https://libsndfile.github.io/libsndfile/) |
| Platform services | Node, Python, uv, Chrome, and macOS voices are installed separately. ElevenLabs is a user-configured network service. PromptReader’s source distribution contains no platform installers, voices, or credentials. |

## Verification and remaining checks

- Release validation passed 65 automated tests, including native Kokoro and disposable launchd, and 35 muted headless Chrome results. The checks include a clean installation in a path with spaces, reinstalling with updated settings, missing Node guidance, opt-in login configuration, background startup, crash recovery and uninstall.
- The v1.0.0 live smoke test mounted the ChatGPT content script in an anonymous profile and verified Original Video and the connected, paused Transcript Reader against the captioned TED video. Signed-in ChatGPT completion behavior was exercised in browser fixtures. [Live test video](https://www.youtube.com/watch?v=iG9CE55wbtY)
- Clean installation and native Kokoro inference passed with a temporary data directory. The installer verified newly downloaded assets and rejected a modified voice file. The launchd test used an isolated label and port, checked suspend/resume, recovered after SIGKILL, cleaned its temporary files, and uninstalled the job. Login registration was tested in a temporary home directory.
- Chrome timing checks measure warmed playback through a silent audio graph. First-clip startup latency varies with the browser and audio device.
- Browser regressions cover conversation navigation, automatic reading, multiple tabs, provider switching, YouTube navigation and cue sync, Chrome and service restart, long inputs, 4× playback, rapid controls, seeking, and closing the player. The restart test uses local fixtures while blocking the public ChatGPT and YouTube hosts.
- A narrower YouTube layout did not expose the transcript automatically during the M3.2 review. Use the page’s **Show transcript** control before retrying if automatic discovery fails.
- Actual Mac sleep/wake and whole-machine network transitions remain manual checks. The automated test temporarily suspends the local service process. For an end-to-end check, start a local-provider session, sleep and wake the Mac, then check the highlighted sentence, timeline position, and Retry. Disconnect Wi-Fi while a page is loaded and verify cached audio and local synthesis before reconnecting.
- The public repository starts with a separate source-only history. Physical sleep/wake, machine-wide Wi-Fi transitions, and live signed-in ChatGPT completion remain unverified. Models and third-party binaries are installed separately.

## Resource measurements from M3.2

Run `npm run bench:reliability` with a verified Kokoro kit. It measures a disposable Node service and its Kokoro worker over three idle seconds per phase. The benchmark uses an eight-second idle timeout to observe unloading and measures a subsequent uncached reload. It also drives six 10,000-word responses through the production controller at 4× with an accelerated silent clock and samples memory after collection. The post-GC samples detect retained growth under this workload. A separate `npm run bench:buffering` run uses real macOS WAV durations to model 4× playback. Both benchmarks generate audio in memory or temporary files without playing it.

| Apple M6, 16 GB | Resident memory | Idle CPU over 3 seconds |
| --- | --- | --- |
| Node service before first synthesis | 56.5 MiB | Below sampling resolution |
| Loaded Kokoro Python worker | 681.9 MiB | Below sampling resolution |
| Node service after Kokoro unloads | 53.3 MiB | Below sampling resolution |

The worker was gone after the idle interval. The next uncached synthesis, including worker restart, took 1.17 seconds. The accelerated 4× stress run completed all 6,000 clips. Post-GC JavaScript heap stayed between 8.95 and 8.97 MiB. Process RSS grew from 214.2 MiB after the first pass to 280.8 MiB at the end, with the last two samples essentially equal. This is a bounded workload measurement. It leaves long-running Chrome renderer and whole-system memory behavior unverified.

In the macOS synthesis benchmark, adaptive lookahead reduced total 4× inter-segment gaps from 4.60 to 2.40 seconds over 11 boundaries. It reduced the number of gaps above 20 ms from 11 to 6. The longest gaps still occurred when speech generation trailed playback.
