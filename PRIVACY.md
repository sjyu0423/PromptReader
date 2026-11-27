# PromptReader privacy policy

Effective for PromptReader 1.2.2.

PromptReader is an open-source Chrome extension for listening to webpages, ChatGPT responses and YouTube transcripts and controlling YouTube playback. The project does not require a PromptReader account, collect telemetry, sell user data, or use it for advertising or profiling.

## What PromptReader handles

On ordinary webpages, the extension processes selected text, the main article or visible content after you invoke a reading action. Its dedicated scripts recognize completed ChatGPT responses and YouTube watch pages. Opening the ChatGPT player enables its Auto-read setting for supported local voices by default. It reads new completed replies while the player is open, including when minimized. On YouTube, the player can open automatically. Narration uses available timed captions when you choose Transcript Reader. Original Video mode controls the video already on the page.

PromptReader uses the current page title, source, URL or video ID and playback position where needed to show the current reader, follow navigation or keep related controls synchronized. It does not collect browsing history, read Chrome cookies for authentication, or request microphone access. Text and extracted captions are held in active browser sessions as needed for playback, seeking and highlighting. The extension does not store an archive of webpage text, captions or conversations.

## Where speech is processed

- **Browser TTS** uses Chrome's speech API. Local voices process text on your device and are preferred by default. Network voices are disabled by default. If you enable them, explicitly select one and request playback or a preview, Chrome or the voice provider may send text to its network service under that provider's terms. Auto-read is blocked for browser network voices.
- **macOS speech and Kokoro** use an optional service on your own computer at `127.0.0.1:4173`. The extension sends the applicable text segments and settings over loopback and receives speech audio. The service checks the allowed PromptReader extension origins. Native speech and Kokoro inference run locally. Optional installation of Kokoro fetches dependencies and model files from upstream providers. This download does not include reading content.
- **ElevenLabs** is optional and experimental. You must enable it on the local service, configure your own API key and select the provider. Requests for voice inventory use the API key. When permitted synthesis is requested, the service sends the text being synthesized, voice ID, model and synthesis settings to ElevenLabs over HTTPS. For ordinary webpages this requires confirmation on the page. ChatGPT Auto-read for the provider is a separate opt-in. External synthesis can incur charges and the provider's data handling and retention apply. The key is read from macOS Keychain and is not stored in Chrome or sent with normal local speech requests. [ElevenLabs privacy policy](https://elevenlabs.io/privacy-policy)

## Storage, retention and deletion

Chrome local extension storage keeps preferences such as voice, playback speed, consent choices, shortcuts, layout, YouTube options and onboarding state until changed or the extension is removed. Session-only extension storage tracks active reader state. The audio engine can hold short-lived speech data in memory. Browser TTS does not expose reusable audio files to PromptReader.

If you use the optional service, synthesized audio can be cached in the local PromptReader data directory. Audio can reveal the source text. The disk cache defaults to a 128 MiB size limit and removes least recently used entries as needed. It has no fixed time expiry. Use **Settings → Audio cache** in the player with the service available to clear or disable disk caching. The service also stores cache and usage limits and, when ElevenLabs is used, local session and month counters. The counter file holds the most recently recorded UTC month and is replaced on the next recorded month. The optional launchd service maintains a local diagnostic log. Use synthetic text in any diagnostics submitted for support.

Remove the extension through Chrome to remove Chrome-held PromptReader settings. The optional service is separate. Its uninstall command removes the launchd configuration and service log and retains models, settings, cache and Keychain entries. To remove these as well, clear the cache or delete the PromptReader data directory and remove the Keychain item named **PromptReader ElevenLabs**. Remove any separately configured model directory if you no longer need it. Operating system backups and external voice providers follow their own retention rules. [Installation and removal guide](docs/USER_GUIDE.md)

## Limited Use and contact

PromptReader's use and transfer of information it receives through Chrome APIs adheres to the Chrome Web Store User Data Policy, including its Limited Use requirements. The project uses data to deliver the user-facing reading and playback functions described here. The maintainers do not receive reading content or credentials through the extension.

For privacy questions, use the repository's issues with a synthetic example. For a vulnerability, follow the private reporting instructions on the repository's Security tab. [Support](https://github.com/sjyu0423/PromptReader/issues) · [Private security reporting](https://github.com/sjyu0423/PromptReader/security/advisories/new)
