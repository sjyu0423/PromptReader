# Changelog

## 1.2.3 security release

- Require per-installation pairing and authenticated encryption for extension-to-service speech and settings.
- Gate paid Auto-read on a trusted submission, suppress ambiguous duplicate charges, and omit upstream error text from diagnostics.
- Limit local requests and worker output. Protect cache paths, isolate standalone cache entries, and add configurable idle expiry.

## 1.2.2

- Build an allowlisted Chrome Web Store ZIP with reproducible bytes, SHA-256 and a file inventory.
- Document privacy, permissions, reviewer checks and Store publication. Prepare five screenshots, an icon and promo tiles.
- Pin the verified Store origin alongside the existing unpacked extension origin. Publish the approved privacy policy independently of the release.

## 1.2.1

- Open a dismissible welcome page on first install with local voice preview, speed setup, and provider instructions.
- Add a toolbar menu for webpage reading, dedicated players, settings, and provider status.
- Distinguish local service failures from missing Kokoro assets. Reconnect with bounded backoff and retain the current sentence without automatically resuming.

## 1.2.0

- Default to Browser TTS on new extension installs and preserve existing providers.
- Add local and network voice labels, language filtering, and an offline fallback for unavailable service-backed voices.
- Read ChatGPT, webpages and YouTube transcripts through the shared controller without running the optional service.

## 1.1.1

- Automatically open PromptReader on YouTube watch pages and playlist video changes.
- Save YouTube activation, default mode, speed and corner preferences. Closing hides the current video’s panel in that tab.
- Keep native video controls available while the speech service is stopped. Load transcript captions and start narration on request.

## 1.1.0

- Read selected text, the main article, or visible content on ordinary websites using temporary tab access.
- Preserve webpage structure and highlight the current sentence when its source is available.
- Reuse the shared playback, seeking, voice, and cache controls. Require explicit page consent for ElevenLabs.

## 1.0.0

- Added PromptReader branding, Chrome icons, installation guides, and silent product demonstrations.
- Preserved ChatGPT Auto-read, YouTube Original Video and Transcript Reader, local macOS and Kokoro speech, 4× playback, slow replay, and interactive seeking.
- Prepared a source-only public export, pinned CI actions, release instructions, and third-party notices.
- Improved portable service diagnostics and validated clean installation, upgrades, and uninstallation.
- ElevenLabs remains experimental and requires explicit opt-in.

## 0.8.0

- Added the macOS installer, optional launchd startup, dependency and model integrity checks, Kokoro idle unloading, and private temporary speech workspaces.

## 0.7.0 and earlier

- Added YouTube modes, interactive seeking, dark and light themes, Kokoro, Brain Rot Mode, and the ChatGPT integration. See the [roadmap](ROADMAP.md) for milestone details.
