# Security policy

Report vulnerabilities using **Security → Advisories → Report a vulnerability** once private vulnerability reporting is enabled on the public repository. Include the version, platform, impact, and minimal reproduction made from synthetic data. Keep secrets, conversations, and authentication files out of issues and logs.

## Trust boundaries

- The service binds to IPv4 loopback. Extension requests require an exact Host and Origin and per-installation pairing. The extension verifies its peer and encrypts speech requests and responses. Run the service in a trusted macOS user session because same-account malware can access local credentials or Chrome state.
- Chrome Browser TTS sends text only to an explicitly selected Chrome voice. Local voices are the default. Network voices require explicit opt-in and manual playback.
- macOS speech and Kokoro process source text locally. The optional Kokoro installer contacts upstream package and model sources and verifies downloads. PromptReader adds no telemetry.
- The audio cache contains audible source content. The service stores it under a private user data directory. Use **Settings → Audio cache** to clear it, disable disk persistence or configure idle expiration. OS backups may retain old data.
- Experimental ElevenLabs is off until enabled in the service. It sends text selected for cloud synthesis, and its key stays in macOS Keychain. Webpage reading requires explicit approval on the current page before using ElevenLabs. Use a restricted, separately managed API key with credit limits if you opt in.
- Chrome permissions cover ChatGPT and YouTube content scripts, local storage, context menus, the offscreen playback document, and loopback speech requests. Ordinary websites use temporary `activeTab` access and on-demand script injection. The worker checks the active document before accepting webpage requests. It keeps no browsing history or persistent webpage text.

See the [security audit](SECURITY_AUDIT.md) for the findings, tests and residual risks.
