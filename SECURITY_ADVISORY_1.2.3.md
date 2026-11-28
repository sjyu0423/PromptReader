# Security advisory for PromptReader 1.2.3

**Severity** High for the optional local service and paid speech configurations.

**Affected release** PromptReader 1.2.2 with its optional service. Older builds using the same Origin-only design should be treated as potentially affected.

**Fixed release** PromptReader 1.2.3. Upgrade from 1.2.2. [GitHub release](https://github.com/sjyu0423/PromptReader/releases/tag/v1.2.3)

The optional service relied on the Chrome extension Origin header to authenticate native requests. A local program could impersonate the extension or replace a missing listener. In some configurations this could expose reading text or trigger paid synthesis. Opted-in ElevenLabs Auto-read could also start from site DOM changes without a new user send action. The audits found no evidence of exploitation or leaked credentials, and confirmed no critical finding.

The 1.2.3 extension and service now require an installation-specific pairing code before using local speech. They authenticate and encrypt requests and responses. Paid ChatGPT Auto-read requires a fresh trusted send or regenerate action. The patch also limits ambiguous retries, removes free-form provider diagnostic text and hardens local resource handling.

Users who only use local Browser TTS can keep reading while upgrading. When using optional native providers, select Browser TTS before the transition, then upgrade the extension and service together. For unexpected ElevenLabs usage, review the provider account and rotate the provider API key if needed. The local pairing code and the ElevenLabs API key are separate. [Upgrade guide](UPGRADE_1.2.3.md) · [Security audit](SECURITY_AUDIT.md)

Report suspected issues privately using the repository’s Security tab. Include the PromptReader version, provider and a description using synthetic content. Keep keys, pairing codes, and reading content out of reports.
