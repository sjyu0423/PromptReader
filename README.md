# PromptReader

**Your AI talks too slowly. We fixed that.**

Listen faster. Think faster.

![PromptReader on a dark graphite background](docs/media/banner.png)

PromptReader reads ChatGPT answers and YouTube transcripts aloud. It also speeds up the original YouTube video. Start at 2×, jump to 4× with Brain Rot Mode, or slow a sentence or paragraph to 1.5× for a quick replay.

**v1.0.0 · macOS on Apple Silicon · Chrome · Free local speech**

[Quick start](#quick-start) · [Voice providers](#voice-providers) · [Shortcuts](#shortcuts) · [Privacy](#privacy) · [User guide](docs/USER_GUIDE.md)

## See it in action

![The expanded PromptReader player highlighting a sentence in a synthetic conversation](docs/media/player.png)

[Play the silent ChatGPT demo](docs/media/chatgpt-demo.gif) · [Play the silent YouTube demo](docs/media/youtube-demo.gif)

| Kokoro voices | YouTube Original Video | YouTube Transcript Reader |
| --- | --- | --- |
| ![Searchable local Kokoro voice list](docs/media/kokoro.png) | ![Original Video mode with a draggable time slider](docs/media/youtube-original.png) | ![Transcript Reader at a paused video cue](docs/media/youtube-transcript.png) |

[Compact player](docs/media/compact.png) · [Standalone reader](docs/media/standalone.png) · [All screenshots and demo descriptions](docs/media/README.md)

The screenshots and animations use synthetic conversations and video captions. The demos are silent.

## What it does

- **ChatGPT Auto-read.** Read newly completed responses while the panel is open. Use the response speaker to read existing answers.
- **YouTube modes.** Speed up the original video or narrate timed captions with a local voice. Transcript seeking follows caption cues.
- **Playback from 0.75× to 4×.** Set quarter-step speeds and toggle Brain Rot Mode to jump to 4× and back.
- **Slow replay and interactive seeking.** Replay a sentence or paragraph at 1.5×. Drag or use the keyboard to seek. Cached audio is available for quick replays.
- **Local voices and a compact player.** Choose an installed macOS voice or optional Kokoro neural speech. Keep the controls handy in dark or light mode.

## Quick start

**Verified platform:** macOS on Apple Silicon with desktop Chrome. Use Chrome 123 or later and Node.js 22 or later. Kokoro requires macOS 14 or later on Apple Silicon. Windows, Linux, Intel Macs, and mobile browsers are outside this release’s verified support.

1. Download and extract the [v1.0.0 source archive](https://github.com/sjyu0423/PromptReader/releases/tag/v1.0.0), or clone this repository into a folder you intend to keep. Open Terminal in the folder containing `install.sh`.
2. Start the managed speech service.

   ```sh
   ./install.sh --start
   ```

3. In Chrome open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**. Pick the source folder containing `manifest.json`. Pin PromptReader if you want the toolbar button.
4. In ChatGPT click the speaker beside an answer. On a YouTube watch page open the toolbar player and select **Original Video** or **Transcript Reader**.

For offline neural speech, use `./install.sh --kokoro --start`. Installation verifies package, model, and voice-pack hashes. The service keeps running when Terminal closes. Login startup is opt-in. See the [installation and service guide](docs/USER_GUIDE.md#service-management) for dependencies, updates, and uninstalling.

## Voice providers

| Provider | Connection | Use it for |
| --- | --- | --- |
| macOS speech | Local | Quick setup with voices installed through macOS |
| Kokoro | Local after setup | Free neural voices and optional voice previews |
| ElevenLabs **experimental** | Cloud with explicit opt-in | Users willing to supply a Keychain-stored API key and manage provider limits |

PromptReader has no mandatory subscription. [Voice engine comparison](VOICE_ENGINES.md) · [Optional ElevenLabs setup](docs/USER_GUIDE.md#optional-experimental-elevenlabs-setup)

## Shortcuts

| macOS default | Action |
| --- | --- |
| Option + Space | Play or pause |
| Option + Left / Up | Replay sentence / paragraph at 1.5× |
| Option + Right / Down | Next sentence / paragraph |
| Option + R | Read latest ChatGPT response or open the YouTube player |
| Option + B | Toggle Brain Rot Mode |

Customize shortcuts in **Settings → Keyboard shortcuts**. Tab to the timeline and use the arrow keys. In **Original Video** mode, seeking uses video time. In narration mode, the timeline estimates overall reading time and uses an exact clip position when that clip’s duration is known.

## Privacy

PromptReader adds **no telemetry**. Local voices synthesize on your Mac. The speech service is bound to loopback and checks the Chrome extension origin. Local native applications can construct their own HTTP headers. Cached audio can contain sensitive text and can be cleared or disabled in Settings. Experimental ElevenLabs sends submitted speech text to the provider when enabled. [Security and data handling](SECURITY.md)

## Troubleshooting and limitations

- **Reader offline:** run `npm run service -- status` and check the reported log. If port 4173 is occupied by a foreground reader, stop that instance before starting the managed service.
- **Kokoro missing:** run `npm run setup:kokoro -- --verify` and choose **Check service**. The first uncached sentence after idle unloading can take longer.
- **YouTube captions missing:** expand the video description and select **Show transcript**, ensure timestamps are visible, then retry. Caption quality varies. Original Video seeks require a fixed-duration video outside an ad.
- **ChatGPT controls missing:** reload the unpacked extension and refresh the ChatGPT tab. Auto-read starts with new completed answers after you open the panel.

[Full user guide](docs/USER_GUIDE.md) · [Release verification and known limitations](RELEASE_READINESS.md)

## Development and roadmap

Use `npm test` for the automated suite. The [headless Chrome instructions](docs/USER_GUIDE.md#headless-verification) cover browser tests, native speech checks, and captures. See [Architecture](ARCHITECTURE.md), [Contributing](CONTRIBUTING.md), and the [Roadmap](ROADMAP.md).

## License

PromptReader’s own source is licensed under the Apache License 2.0. The source archive excludes model weights and third-party binaries. [License text](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Changelog](CHANGELOG.md)
