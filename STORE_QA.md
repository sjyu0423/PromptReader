# PromptReader 1.2.2 release verification

## Tested

| Scope | Verification |
| --- | --- |
| Automated | 80 Node tests including Store public-key validation. Includes disposable launchd crash recovery, Kokoro installation checks, request authorization, and paid-provider consent and usage gates. |
| Headless Chrome | All 52 browser checks passed. The regression suite boots from the extracted ZIP and preserves the official item identity. A disposable copy points to an isolated loopback port and uses silent playback adapters. Tests cover first install and upgrade, Browser TTS offline, all webpage modes, ChatGPT Auto-read, YouTube auto-open and both player modes, speed and replay, seeking, voice selection, tab handoff, local service recovery and provider consent. With the official ID, Chrome played genuine macOS and Kokoro WAV responses through the silent adapter. Native timing checks use a muted audio context. |
| Exact ZIP | One additional clean-profile smoke test loads the unmodified extracted ZIP through Chrome's unpacked loader. Welcome discovers real installed local voices, the toolbar opens the article reader, the actual Browser TTS path selects a local voice, and Chrome's extension inventory confirms removal. Chrome reported `gmdkmpfnmhfdkmmifbenelellpidofop`, which matches the supplied public key and the maintainer-confirmed draft ID. The final speech output call is intercepted before audio plays. The test observes no HTTP request from the offscreen engine while reading the article. |
| Origin pinning | An isolated backend accepted the development origin and the pinned Store origin, each with its own CORS response. A different extension, an ordinary website and a request without Origin each returned HTTP 403. |
| Service migration | A disposable launchd job started from the previous development-only source. The in-place identity update and restart preserved login registration, settings, Kokoro location, and a synthesized WAV. The Store origin read the identical WAV from disk cache. Both pinned origins worked after restart. The running user service was left alone. |
| Public policy | Published only the approved policy to the existing public repository and verified signed-out access to the rendered page. The anonymous raw response matched `PRIVACY.md` byte for byte. [Public policy](https://github.com/sjyu0423/PromptReader/blob/main/PRIVACY.md) |
| Release assets | Compare two independent ZIP builds, validate archive and file digests, and open the unmodified extract. Inventory covers every entry. Inspect the five synthetic screenshots and two promo tiles at full and reduced sizes. |

## Package and compliance

The Manifest V3 ZIP uses a fixed file allowlist, fixed timestamps and modes, and includes Apache-2.0 and third-party notices. The ZIP contains the pinned Store public key. It has no development key, private signing material, server, npm runtime dependencies, history, model assets, caches or test fixtures. Two independent builds produced the same 296,820-byte ZIP with 45 files. The static audit covers known credential and private path patterns, asset references, and common remotely hosted code execution patterns. It supplements the runtime checks and source review.

Runtime JavaScript, CSS, icons and HTML are bundled. Extension-page CSP enforces self-hosted scripts and limits service traffic to loopback port 4173. Chrome speech network voices are opt-in. ElevenLabs uses HTTPS from the separate optional backend. Assessed permission scope remains the same. [Permission and privacy disclosures](CHROME_STORE_SUBMISSION.md)

## Pending manual and publication checks

Physical macOS sleep and wake and changing Wi-Fi or switching networks were not exercised. Recovery from an offline fixture, an actual extension worker stop, and a simulated browser online event was verified. Headless integration checks use synthetic ChatGPT and YouTube pages. Live signed-in ChatGPT behavior and live YouTube caption availability were not retested for this package. No audio was played aloud and no live ElevenLabs credits were used.

Pending approval, upload the rebuilt ZIP to the existing draft, fill in the listing and reviewer materials, and submit separately. Verify the Store-signed install and its optional service access when available. Confirm publisher attestations and whether the draft form requires a video. Coordinate the GitHub source release with the approved Store version. [Submission checklist](CHROME_STORE_SUBMISSION.md#6-submission-checklist-and-updates)
