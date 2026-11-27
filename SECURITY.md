# Security policy

Report vulnerabilities using **Security → Advisories → Report a vulnerability** once private vulnerability reporting is enabled on the public repository. Include the version, platform, impact, and minimal reproduction made from synthetic data. Keep secrets, conversations, and authentication files out of issues and logs.

## Trust boundaries

- The service binds to IPv4 loopback. Host and Origin validation blocks ordinary website access. Local native processes can forge headers. Run the service in a trusted macOS user session.
- macOS speech and Kokoro process source text locally. The optional Kokoro installer contacts upstream package and model sources and verifies downloads. PromptReader adds no telemetry.
- The audio cache contains audible source content. The service stores it under a private user data directory. Use **Settings → Audio cache** to clear it or disable disk persistence. OS backups may retain old data.
- Experimental ElevenLabs is off until enabled in the service. It sends text selected for cloud synthesis, and its key stays in macOS Keychain. Use a restricted, separately managed API key with credit limits if you opt in.
- Chrome permissions cover ChatGPT and YouTube content scripts, local storage, context menus, the offscreen playback document, and loopback speech requests.

See [release verification](RELEASE_READINESS.md) for the audit findings.
