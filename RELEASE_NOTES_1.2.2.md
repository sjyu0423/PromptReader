# PromptReader v1.2.2

PromptReader reads webpages, ChatGPT answers and YouTube transcripts with local Chrome voices by default. Optional macOS and Kokoro speech need the separate local service. ElevenLabs remains experimental and opt-in.

This release prepares the Manifest V3 package for the Chrome Web Store. It adds a reproducible Chrome ZIP, public privacy policy, reviewer instructions and a fixed localhost origin allowlist for the official Store and development extension identities. Playback features and Chrome permission scope are unchanged.

## Downloads

- `PromptReader-1.2.2.tar.gz` and its SHA-256 file contain a clean source export for GitHub and include the optional macOS service.
- `PromptReader-1.2.2-chrome.zip`, its SHA-256 file and its contents inventory contain only the browser extension and its required notices. The ZIP uses the public key for Store Item ID `gmdkmpfnmhfdkmmifbenelellpidofop`. Browser TTS works without a backend. Existing local-service users should restart the service after updating to this source so it accepts the Store ID.
- [Setup and removal](docs/USER_GUIDE.md) · [Privacy](https://github.com/sjyu0423/PromptReader/blob/main/PRIVACY.md) · [Store reviewer instructions](STORE_REVIEWER_GUIDE.md)

Desktop Chrome on macOS and Apple Silicon is the verified platform. Local browser voice inventory and rate vary across platforms. YouTube Transcript Reader requires timed captions. Store submission and verification of the Store-signed distribution remain pending.
