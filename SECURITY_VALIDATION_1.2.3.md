# PromptReader 1.2.3 release validation

## Launchd and migration

The development-volume job reached a registered PID but made no workspace and never answered health. The same code started directly and under launchd from a clean local copy. That comparison isolates the problem to running the job from the checkout location. It does not establish which macOS access rule caused the stall. macOS can restrict background access to removable, network and protected folders. [Apple filesystem privacy guidance](https://support.apple.com/guide/security/controlling-app-access-to-files-secddd1d86a6/web)

The installer now stages a private, content-addressed service copy in the local data directory and sets launchd's entry point and working directory there. No change to macOS privacy permissions is needed for the default installation. A disposable job configured from the development-volume checkout started successfully. A second job started after its disposable original source was removed, then passed crash recovery, restart, stop and uninstall. A separate migration started from the archived 1.2.2 service and preserved its login setting, service configuration, spending limit and cache marker after the 1.2.3 install and restart. The installed user service was left alone. Install again before restarting after a source update.

## Pairing review

The review followed each stage separately from implementation and used Node's independent AES-GCM API to verify the on-wire Web Crypto output. It did not involve an outside audit. The wire format and cryptographic primitives are unchanged.

- **Initial trust.** An owner-only file holds a 256-bit random installation secret. The terminal exposes it only on explicit interactive request. Chrome verifies a fresh encrypted response before saving a nonextractable key in extension-origin IndexedDB. The key and code are absent from extension settings exports. The validation change made the first file publication atomic for concurrent callers. It did not change key generation or derivation.
- **Framing and nonce handling.** AES-256-GCM uses independently random 96-bit IVs and 128-bit tags. Associated data binds version, direction, extension origin and route. Each response binds its request nonce, HTTP status and cache indicator. Independent decryption passed and context changes failed authentication. A 256-packet sample had no repeated IV. This is a probabilistic design. Request and response messages share the installation key, so deployments should remain well below the random-IV per-key invocation bound and rotate the key for unusually heavy or long-lived use. [NIST SP 800-38D](https://csrc.nist.gov/pubs/sp/800/38/d/final)
- **Replay and revocation.** The server authenticates and admits each request nonce once within a bounded time window. Speech requests must contain the current boot identifier. Tests rejected stale, repeated and previous-boot requests. Concurrent initial pairing returned one code. After rotation and service restart, the previous key failed and the replacement authenticated. **Forget pairing** deletes this profile's stored key. Rotation and restart are needed to revoke every profile.
- **Impersonation and mismatched versions.** Against a fake listener and the extracted v1.2.2 backend, the upgraded client sent only a protected pairing probe, then stopped. The fake did not receive the code or reading text. The new service rejected a legacy plaintext speech request before dispatch. The legacy extension itself cannot authenticate a listener. Switch it to Browser TTS before updating, then upgrade both components together.
- **Paid pathways.** In headless fixtures, synthetic clicks, submission events and DOM changes could not create paid consent or start paid Auto-read. A real send action preserved intended behavior. An ordinary synthesis payload could not raise configured caps. Accounting and duplicate-billing tests used mocked providers and synthetic keys.

## Release verification

- 92 Node, native and adversarial checks passed on patched Node 22.23.5. The dedicated replay suite passed again after adding a previous-instance replay assertion.
- 52 muted Chrome regression checks passed. Three additional package checks passed, covering the untouched ZIP, the actual 1.2.2 to 1.2.3 Store-ID upgrade and fail-closed behavior against the archived backend.
- The upgraded Chrome profile retained its saved provider, speech rate, theme, position, minimized state, network-voice choice, onboarding and YouTube preferences. The welcome page stayed closed, and Browser TTS read through a verified local voice without pairing. Speech output was intercepted.
- Launchd startup and recovery passed from the newly staged runtime. No real provider credentials, live ElevenLabs traffic or audible audio were used.

The original 1.2.2 ZIP and the 1.2.3 ZIP both retain their verified checksums. The current source export reproduces the ZIP byte for byte. The Store ID and Chrome permission scope are unchanged. Current privacy and reviewer copy distinguishes Browser TTS, paired local speech, the standalone local page, and explicitly selected external voices.

Retest the signed Store installation before marking distribution verified. Keep the public policy link synchronized with the approved 1.2.3 policy at release time. The GitHub release includes the advisory, source archive, extension ZIP and upgrade instructions. Store distribution and a signed Store-install check are still separate steps.

## Residual risks

A same-account compromise can read service files or control Chrome. A captured transcript of the local encrypted exchange has no forward secrecy if the installation key is later stolen. Pairing authenticates possession of the key. It cannot validate a code supplied by an attacker whom the user deliberately trusts. Local traffic sizes and timing remain observable, and a malicious local listener can cause an outage. A deliberate system-clock rollback can weaken same-boot replay timestamps. Outstanding third-party native-library review remains tracked in the [security audit](SECURITY_AUDIT.md). These limitations are outside the demonstrated fixes and do not imply a verified exploit against 1.2.3.
