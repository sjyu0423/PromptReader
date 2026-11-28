# PromptReader v1.2.3 security release

Upgrade from v1.2.2 to v1.2.3. Browser TTS continues to work without any setup. Optional macOS, Kokoro and experimental ElevenLabs speech now require local pairing. The extension authenticates the service before sending reading text and encrypts the local exchange. Paid Auto-read requires a trusted send or regenerate action, and diagnostics omit arbitrary provider messages.

The installer copies runtime code into the local PromptReader data directory before configuring launchd. The service can start independently of the source checkout or development volume.

- [Upgrade instructions](UPGRADE_1.2.3.md)
- [Security advisory](SECURITY_ADVISORY_1.2.3.md)
- [Validation and residual risks](SECURITY_VALIDATION_1.2.3.md)
- [Reviewer instructions](STORE_REVIEWER_GUIDE.md)

The synchronized release set contains the Chrome ZIP, source archive, their SHA-256 files, and the ZIP inventory. The Store package keeps the existing official extension ID and permission scope. The source archive excludes private development history, cached audio and model weights. The Chrome Web Store replacement is ready for manual submission. GitHub publication does not update the Store item.
