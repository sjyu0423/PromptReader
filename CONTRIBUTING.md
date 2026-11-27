# Contributing

Use synthetic examples for issues, tests, screenshots, and pull requests. Keep conversations, audio caches, API keys, Keychain output, and browser profiles out of the repository.

Run `npm test` before submitting. For changes touching the extension or transport, run the [muted headless Chrome suite](docs/USER_GUIDE.md). Use Node.js 22 or later. macOS on Apple Silicon is the verified platform. See [Architecture](ARCHITECTURE.md) for the existing module boundaries.

Keep patches focused. Document the behavior you tested, and call out anything that needs manual verification. Paid-provider tests use mocks. Before submitting, confirm you have the right to license the contribution under the project terms.
