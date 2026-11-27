# Architecture

The reader uses a dependency-free Node.js local service and native browser ES modules. Chrome owns playback and the reading view. The local service provides macOS and Kokoro synthesis and calls ElevenLabs when selected in the extension. The standalone reader and the Chrome extension share the transport, normalization, and playback core.

| Component | Responsibility |
| --- | --- |
| `public/core/ingestion.js` | Validates the source and preserves the original string. |
| `public/core/segmentation.js` | Builds paragraph and segment ranges with contiguous UTF-16 offsets. |
| `public/core/local-provider.js` | Implements the client provider contract over same-origin HTTP. |
| `server/macos-provider.js` | Enumerates system voices, renders neutral-rate PCM WAVs via `say`, and checks that files have audio frames. |
| `public/core/generation.js` | Requests audio for a source range, measures generation latency, and scopes cache keys to provider, voice, and source text. |
| `public/core/cache.js` | Keeps a 32 MiB, per-reader, in-memory LRU and deduplicates pending synthesis. |
| `public/core/playback.js` | Owns transport commands, cursor, replay range, adaptive lookahead, and async lifecycle. |
| `public/core/state.js` | Produces a UI-readable snapshot of transport state and progress. |
| `public/core/timeline.js` | Shared slider for pointer previews, keyboard seeking, and progress display. |
| `public/core/browser-audio.js` | Adapts `HTMLAudioElement`, applies pitch-preserving playback rate, and releases object URLs. |
| `public/core/preferences.js` | Validates and persists the selected voice and normal speed in browser storage. |
| `public/app.js` | Binds the controls and renders the highlighted source, progress, and errors. |

## Text and audio flow

Blank lines divide prose paragraphs. Markdown headings, list items, and fenced blocks are also paragraph-navigation targets. Wrapped prose and indented list continuation lines use the English `Intl.Segmenter` sentence rules with guards for common abbreviations and list ordinals. Fenced code uses one playable segment per nonblank line. Very long sentences or lines are split at whitespace where possible, with a 420 UTF-16-unit cap on the synthesis input. Concatenating the original slices reproduces the source, including whitespace and markup. The reader renders the slices as text.

The client provider supplies `id`, `listVoices()`, and `synthesize({ text, voice, signal })` returning a Blob. The browser applies speed and pitch preservation after synthesis so all rates share the same cached audio. Local lookahead uses moving estimates of synthesis latency and clip duration at the active rate. It aims one to four sentences ahead, with up to two in flight, and reserves extra lookahead above 3×. Playback begins as soon as the current clip can play. A seek cancels obsolete pending requests and retains useful audio. Stopping clears pending work. The interface reports **Buffering** while synthesis or the browser holds the current sentence. Normalized speech input removes surrounding whitespace, escapes macOS speech command delimiters, and labels fence markers and symbol-only spans for audible output. Source text and offsets are preserved independently of this normalization.

The server binds to IPv4 loopback. The standalone UI routes accept local same-origin requests. Separate extension routes require the exact Chrome extension origin derived from the public manifest key. Requests are size-limited, and concurrent native synthesis is capped at two processes. It validates the requested voice against the enumerated list and passes it to `say` as a process argument. Input is written to a temporary file and sent to `say` in file-output mode. Each synthesis removes the temporary text and WAV after serving or failing. The active reader retains recent WAVs in memory. The standalone page stores voice and speed preferences in browser storage.

## Transport behavior

- **Play** loads the current segment. **Pause** holds the existing audio position or pauses at the start if synthesis is pending. **Stop** resets the cursor and any replay.
- Navigation during playback starts the chosen segment. Navigation while paused moves the cursor and keeps playback paused. Previous and next paragraph select the first segment of the adjacent paragraph.
- A replay starts at the beginning of its selected sentence or paragraph at 1.5×. When the replay range ends, playback continues at the current normal speed or marks the document complete. Seeking, stopping, or changing voices ends the override. Changing the normal rate during replay updates the rate to restore.
- Only the current track can advance the cursor. Revisions make late synthesis or play failures harmless after a newer command. A current native synthesis failure retries once and then offers Retry on the same segment. Optional paid lookahead remains limited to one sentence and is off by default. A failed paid prefetch is held for that sentence and requires explicit Retry. A media failure also offers Retry on that segment and evicts the cached audio.
- Timeline positions are weighted by sentence word counts so the full response can be navigated before synthesis. The controller remembers decoded clip durations for the current source and voice. A seek uses the exact offset when the duration is known or the sentence start when it is unknown. A paused seek defers loading until playback resumes. An active seek retains useful preloads and applies the existing provider limits at the new position.


## Chrome extension

| Component | Responsibility |
| --- | --- |
| `extension/content/extraction.js` | Finds assistant turns and completion signals in the rendered DOM. Serializes visible content in order, including list ordinals, table rows, code, and KaTeX source where available. |
| `extension/content/content.js` | Observes DOM and conversation URL changes, attaches one speaker per turn, handles local shortcuts, and manages in-memory session state in the selected tab. |
| `extension/content/auto-read.js` | Tracks per-conversation response identities, first-seen generation, settled completions, and replay deduplication. |
| `extension/content/player.js` | Renders the expanded and compact transports, voice search, and settings in an isolated Shadow DOM. |
| `extension/worker.js` | Validates message senders, routes toolbar and context-menu actions, and serializes commands to the single audio document. |
| `extension/engine.js` | Hosts the shared M0 playback controller in a Chrome offscreen document. Retires the old owner before a new owner starts playback. |
| `extension/extension-provider.js` | Makes credential-free requests from the extension origin to the fixed loopback endpoint. |
| `extension/settings.js` and `extension/options.js` | Keep the preferences and configurable Option key bindings in Chrome local storage. |

The content script checks positive completion signals such as completed status, copy and feedback controls, or a subsequent turn. It rejects visible streaming markers and the latest turn while the composer shows a Stop button. The signed-in rollout uses assistant search-unit markers and a scoped response body. The reader recognizes its explicit turn state and ignores hidden composer Stop controls. ChatGPT DOM selectors are heuristics. An unfamiliar incomplete or completed turn can remain unavailable until its DOM provides a completion signal. Navigation invalidates stale turns while the replacement conversation renders.

Auto-read observes new scoped streaming turns and trusted submissions from the ChatGPT composer. It waits briefly for a completed answer's content to settle. Completed history and later DOM remounts are baselined without playback. A newly completed answer starts a fresh controller session, including after a slow replay. The worker also checks that the panel is open and Auto-read is enabled for the current provider before it accepts an automatic start. When ChatGPT replaces a provisional first-prompt URL with its server conversation ID, the pending answer stays attached to the same panel. The open-panel flag is tab-scoped in Chrome session storage so it survives navigation. This state contains no conversation text.

The service worker can probe the loopback voice inventory without creating a playback session. The diagnostics panel combines that result with DOM counts and the latest error. The service worker routes audio commands under the requesting tab and an ephemeral session ID. One offscreen document owns the active source, Blob audio cache, and media element. Tab removal, full navigation, a conversation change, or closing the player retires the appropriate session. When Chrome closes an idle audio document, the source tab can recreate it at the last sentence on explicit resume. That recovery restarts the sentence from the beginning. The standalone localhost page is an independent reader.

The expanded and compact layouts move the same play/pause and sentence controls between containers. Speed presets and the quarter-step selector send the existing rate command. The expanded layout shares the standalone reader’s accessible slider. The engine sends sentence offsets when opening a response so pointer previews stay in the content script. Only a committed seek goes back to the engine. Appearance defaults to dark and can follow the host theme. Page-level styles target the response speaker and the named highlight. Provider-specific settings and all other controls are contained in the player’s shadow root.

### YouTube watch pages

The YouTube content adapter uses the same shadow player, timeline, stored shortcuts, and worker preferences. Original Video reads time, duration, and rate from YouTube’s native video element. Only a committed timeline seek writes its playback position. The adapter waits for a finite duration and defers controls during ads. The content script watches Navigation API events and YouTube navigation events for video-ID changes. It detaches media listeners and disconnects observers when the panel closes or leaves the watch route. A per-tab dismissal in extension session storage survives refreshes of the same video and clears on another video or Chrome restart. The extension reads durable YouTube preferences from local storage. Original Video and the unloaded Transcript Reader open without contacting the speech service.

Transcript Reader reads timed rows from YouTube’s visible transcript and can also use native caption cues already loaded by the browser. It records the text offset and original video timestamp of each caption before handing the text to the shared speech engine. Engine segment offsets map the narration timeline back to video cues. The adapter seeks the paused video when narration crosses a cue and handles native video seeks without feeding its own seek back to the speech controller. Transcript playback uses the same audio cache, provider limits, and playback state as ChatGPT. Opening the transcript prepares a paused session. Route changes retire that session and discard rows carried over from the previous video.

Voice, normal speed, the previous speed saved by Brain Rot Mode, per-provider Auto-read, panel corner, minimize state, and shortcut settings persist. The worker serializes speed preference changes and updates the active audio document in place. New Auto-read sessions use that stored speed. Source text and playback position live in memory. When persistent caching is enabled, the local service stores generated audio on disk under hashed request keys. The manifest requests `storage`, `contextMenus`, `offscreen`, `activeTab`, and `scripting`, with dedicated ChatGPT and YouTube content injection and an IPv4 loopback request permission. The extension CSP limits network access to its own origin and `127.0.0.1:4173`. The public manifest key stabilizes the development extension ID. The origin check prevents ordinary web pages and other extension origins from accessing the extension route. A local process can construct HTTP headers, so this is a browser-origin boundary. The service checks Host, origin, text length, and the installed voice allowlist. The extension contacts the loopback service only. The local service forwards the sentence to ElevenLabs when that provider is selected. [Chrome extension network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests), [Manifest key](https://developer.chrome.com/docs/extensions/reference/manifest/key), [Chrome offscreen documents](https://developer.chrome.com/docs/extensions/reference/api/offscreen)

## On-demand webpage source

Toolbar, Chrome commands, and context menu events grant temporary `activeTab` access. The worker injects the reader into the top document and authorizes only that active document ID. It stores the tab-to-document grant in extension session storage without retaining titles, URLs, or text. Normal page visits leave no mounted reader. ChatGPT and YouTube watch pages continue to use their dedicated adapters.

The webpage adapter produces a source with the document title, host, extraction mode, original narration mode (`full`), normalized text, and a mapping from emitted offsets to source DOM ranges. Semantic markup and site-specific article roots guide extraction. The visible-page fallback preserves ordered blocks. Hidden and commonly non-content nodes are excluded before serialization. Extraction works against the currently rendered document and does not fetch more page content. The source descriptor leaves Smart, Key Points, and Summary transformations as future work.

The adapter hands the source text to the existing offscreen engine, which returns timeline offsets. The player maps current offsets back to connected text ranges for highlighting, without rewriting the page. Navigation and close release the snapshot and session. Multiple tabs share one engine, and changing the focused tab leaves that engine running. Web sessions never Auto-read. ElevenLabs requires page-specific consent before the worker can start or reconfigure a web session to send text to the provider. [Chrome activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) · [Chrome commands](https://developer.chrome.com/docs/extensions/reference/api/commands)

## Browser TTS

The offscreen document owns Web Speech utterances alongside the existing WAV player. Both use the shared sentence and paragraph controller. The Browser TTS adapter passes sentence text to Web Speech without an audio cache or prefetch queue. It advances on a terminal speech event, cancels stale utterances on navigation and session handoff, and pauses with an error when a voice stalls. Pause and rate changes use safe sentence restarts. The timeline receives no exact duration or fractional seek support from Browser TTS.

First installation defaults to Browser TTS, while upgrades preserve explicit settings and keep the previous macOS default for profiles without a saved choice. Chrome marks network and local voices. The adapter checks consent against the actual voice again before speaking. Network voices require explicit selection and consent, and the worker blocks network Auto-read. Voice discovery stays inside the offscreen document. Playback state survives service-worker recreation while that document remains open. [Browser speech measurements](BROWSER_TTS.md)

## Setup and recovery

The extension worker only opens welcome when it sees a fresh install without an existing provider or prior installation marker. It persists the offer before opening the tab. The welcome preview uses the shared audio owner and accepts local browser voices only. Setup pages have a separate message route with exact extension-page checks. The toolbar uses Chrome's temporary action grant and verifies the active tab before injecting the webpage reader.

Readiness retries are limited to three checks, with 300 ms and 1 s delays for transport failures. Kokoro discovery first uses the protected model-status endpoint so missing files can be reported without loading the model. Closing or replacing a session aborts its readiness retries. A visible reader that lost the service can request a throttled readiness check after focus, page return or a network event. Reconnection preserves the selected sentence and requires a playback command. The extension leaves native process recovery to launchd and manual service commands.

## macOS service lifecycle

The installer records the resolved Node executable and source directory in a private launchd configuration. Manual start bootstraps it in the current user’s GUI domain. Login startup additionally writes a LaunchAgent in the user’s LaunchAgents directory. The foreground and managed service both listen on IPv4 loopback. A bound port prevents a duplicate listener. launchd restarts unexpected exits, and a graceful stop closes sockets, the Kokoro process, and the current temporary speech workspace.

## Local neural speech

`server/kokoro.js` starts one isolated Python process when Kokoro is selected. Its private line-delimited stdin/stdout protocol exposes the voice inventory and numbered synthesis requests. `server/kokoro-worker.py` keeps one FP16 Kokoro 82M model in a CPU ONNX Runtime session with four intra-op threads and thread spinning disabled. The worker converts the waveform to 24 kHz mono PCM WAV at natural output speed. Its queue serializes inference with bounded service concurrency. A canceled queued request is dropped before dispatch. An in-progress inference may finish locally, after which canceled audio is discarded. A crash, corrupt protocol reply or timeout retires the worker and the next request can launch a fresh process. Raw Python errors and conversation text stay out of diagnostics. Telemetry is disabled before loading ONNX Runtime.

The worker exits after a configurable idle interval, defaulting to 180 seconds. Queued work holds the worker open. A voice lookup or uncached segment reloads the model. Cached audio can play with the worker unloaded. Pause cancels future preloads and closing the reader drops the session and cancels pending work. ChatGPT scans ignore unrelated page mutations. YouTube watches media changes while its panel is open.

The standalone same-origin route accepts only Kokoro requests. The Chrome route keeps the existing pinned extension-origin checks. Kokoro never enters the paid reservation path. Voice settings and favorites are per provider. WAV cache keys include the Kokoro model version, chosen voice and normalized text, with speed applied after retrieval. The same controller drives adaptive lookahead, highlighting, sentence and paragraph navigation, and slow replay.

The pinned v1.0 export supports phoneme timing in the underlying library. A continuous paragraph renderer needs a verified mapping from normalized source offsets to phoneme boundaries. M2.2 keeps sentence clips so highlight, replay, and seek boundaries remain exact.

## Optional premium service

| Component | Responsibility |
| --- | --- |
| `server/elevenlabs.js` | Reads the Keychain item in the backend, paginates voices, sends fixed-origin requests, sanitizes errors, decodes the transport format into WAV and records cost metadata. |
| `server/speech-service.js` | Validates requests, checks for reusable audio, shares in-flight synthesis, caps concurrency, reserves quota and reconciles receipts. |
| `server/speech-storage.js` | Writes checksummed audio and atomically updates local settings and the usage ledger. |
| `extension/content/extraction.js` | Maps a sentence back to rendered ChatGPT text nodes for a non-mutating CSS highlight. |

The audio cache key covers normalized text, provider, model, voice, synthesis settings, and format version. Output speed does not participate. Disk clips are checksummed and evicted by last access. Clearing or disabling persistence invalidates pending writes. The session cache shares promises, and backend requests share one synthesis while at least one consumer remains. When the last consumer cancels, the provider aborts. An upstream provider may still charge after dispatch. The persisted reservation prevents cancellation or restart from forgetting that possible charge.

A paid playback session reserves the normalized text length before dispatch. Successful `character-cost` receipts replace the estimate. Definitive rejections release the reservation. Ambiguous outcomes retain it. Monthly accounting uses UTC calendar months and covers PromptReader only. The app cap cannot predict a provider charge higher than its reserved estimate. A provider-side API key quota is independent.

The backend reads the Keychain secret by service and account only. Its output is captured in process memory and the Keychain value is sent to the fixed ElevenLabs TLS origin in the authentication header. Credentials do not travel over loopback. Chrome checks permission, and the localhost endpoint verifies the pinned extension origin. A local process running as the current user remains within the local trust boundary.

ElevenLabs receives requests at natural synthesis speed, with model-compatible controls. The reader removes limited digital silence at PCM boundaries, preserves local pitch at all playback speeds, and keeps sentence-level requests. Highlighting uses visible text ranges and can be omitted for a sentence rendered as math, a table, or unsupported markup while audio continues.

## Limits

English segmentation heuristics can misclassify ambiguous abbreviations. Markdown handling covers ATX headings, simple lists, and fenced blocks. Technical pronunciation and punctuation in mixed text depend on the chosen voice. Short sentences or slow synthesis can exhaust the bounded buffer at 4×. Each sentence still starts a separate browser media element, so decode and startup can introduce additional gaps. Long inputs can outgrow the session cache and old audio may need regeneration. Chrome manages pitch preservation and autoplay behavior. The voices listed at startup reflect the OS inventory at that time. Restart the service after adding voices. The service targets macOS. The extension uses its fixed loopback port. A paid provider is unnecessary.
