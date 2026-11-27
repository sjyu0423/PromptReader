# PromptReader roadmap

| Milestone | Scope |
| --- | --- |
| **M0 · Voice engine and playback foundation** | Local macOS synthesis, sentence and paragraph transport, slow replay, cache, headless tests, and voice engine evaluation. |
| **M1 · ChatGPT Chrome extension** | Unpacked Manifest V3 integration with ChatGPT speakers, latest and selection actions, floating controls, a shared local audio session, and fixture-based browser verification. |
| **M1.1 · Live ChatGPT compatibility** | Support the signed-in rollout turn markup and diagnose completion, streaming, and voice connectivity independently. |
| **M1.2 · Automatic response playback** | Detect and read new completed ChatGPT answers while the panel is open, with per-provider opt-in and history deduplication. |
| **M2 · ElevenLabs and premium listening experience** | Optional ElevenLabs models, Keychain credentials, credit protection, persistent cache, synced highlights, and preserved native playback. |
| **M2.1 · Extreme speed playback** | 0.75×–4× transport, Brain Rot Mode, adaptive local buffering, headless Chrome timing and pitch verification, and Apple Silicon throughput benchmarks. |
| **M2.2 · Kokoro local neural speech** | Optional offline ONNX worker, local voice previews and preferences, cache integration, and native comparison at high playback speeds. |
| **M3.0 · Reader UI overhaul** | Dark, light and ChatGPT-matched themes, compact transport, speed presets, organized settings, and headless layout verification. |
| **M3.0.1 · Interactive playback timeline** | Click, drag, and keyboard seeking with sentence previews, estimated response time, and exact offsets for known audio clips. |
| **M3.1 · YouTube playback** | Native video playback through 4×, narration of timed YouTube captions, shared timeline controls, and video cue synchronization. |
| **M3.2 · Installation and reliability** | Portable macOS setup, optional launchd startup, checksum-pinned Kokoro installation, idle unloading, and release review. |
| **M3.3 · Public release preparation** | v1.0.0 branding and demos, installation verification, and a clean source-only public release. |
| **M3 · Prototype validation and reliability** | Test representative long transcripts, browser and service lifecycle changes, latency, and listening quality. |
| **M4.0 · Universal webpage reader** | Read selected, article, or visible page text on demand with temporary tab access and shared playback. |
| **M4.0.1 · YouTube automatic activation** | Open the reader on desktop watch pages and playlist transitions, with native playback independent of the speech service. |
| **M4.1 · Standalone Browser TTS** | Read without the optional local service using Chrome Web Speech and installed system voices. |
| **M4.2 · Onboarding and service recovery** | First-install welcome, toolbar reading actions, optional provider setup and bounded reconnection. |
| **M4.3 · Chrome Web Store preparation** | Prepare and verify the extension ZIP, listing, privacy policy, reviewer instructions and graphics. The draft ID is verified and the policy is public. Store submission and release publication await approval. |
| **Future · AI reading modes** | Explore optional Smart, Key Points, Summary, and explanations alongside the original Full mode. |
| **M5 · Claude Code integration** | Add a Claude Code text source that feeds the shared reader. |
| **M6 · Codex integration** | Add a Codex text source that feeds the shared reader. |

## M3 starting point

Measure real listening gaps on representative long-form answers at 2× and 4×. Compare bounded paragraph alignment and cached sentence slicing with the current sentence engine. Investigate browser media startup at clip boundaries, improve visual anchors for tables and math, and validate quota behavior and recovery across real account tiers with user-authorized synthesis.
