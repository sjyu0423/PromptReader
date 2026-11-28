# PromptReader

**Your AI talks too slowly. We fixed that.**

Listen faster. Think faster.

![PromptReader on a dark graphite background](docs/media/banner.png)

PromptReader reads webpages, ChatGPT answers, and YouTube transcripts aloud. It also speeds up the original YouTube video. Start at 2×, jump to 4× with Brain Rot Mode, or slow a sentence or paragraph to 1.5× for a quick replay.

**v1.2.3 security release · macOS on Apple Silicon · Chrome · Free local speech**

[Quick start](#quick-start) · [Voice providers](#voice-providers) · [Shortcuts](#shortcuts) · [Privacy](PRIVACY.md) · [User guide](docs/USER_GUIDE.md)

## See it in action

![The expanded PromptReader player highlighting a sentence in a synthetic conversation](docs/media/player.png)

[Play the silent ChatGPT demo](docs/media/chatgpt-demo.gif) · [Play the silent YouTube demo](docs/media/youtube-demo.gif)

| Kokoro voices | YouTube Original Video | YouTube Transcript Reader |
| --- | --- | --- |
| ![Searchable local Kokoro voice list](docs/media/kokoro.png) | ![Original Video mode with a draggable time slider](docs/media/youtube-original.png) | ![Transcript Reader at a paused video cue](docs/media/youtube-transcript.png) |

[Compact player](docs/media/compact.png) · [Standalone reader](docs/media/standalone.png) · [All screenshots and demo descriptions](docs/media/README.md)

The screenshots and animations use synthetic conversations and video captions. The demos are silent.

## What it does

- **Webpage reader.** Read a selection, the main article, or meaningful visible page content on demand.
- **ChatGPT Auto-read.** Read newly completed responses while the panel is open. Use the response speaker to read existing answers.
- **YouTube modes.** The player opens automatically on watch pages. Speed up the original video without the local speech service, or narrate timed captions with a local voice. Transcript seeking follows caption cues.
- **Playback from 0.75× to 4×.** Set quarter-step speeds and toggle Brain Rot Mode to jump to 4× and back.
- **Slow replay and interactive seeking.** Replay a sentence or paragraph at 1.5×. Drag or use the keyboard to seek. Cached audio is available for quick replays.
- **Local voices and a compact player.** Start with Chrome’s installed Browser TTS voices or add the optional speech service for macOS and Kokoro voices. Keep the controls handy in dark or light mode.

## Security update

Upgrade from 1.2.2 to 1.2.3. Browser TTS continues to work without setup. Optional macOS, Kokoro, and ElevenLabs speech now require a local pairing code before the extension sends reading text to the service. Upgrade the extension and service together. [Upgrade instructions](UPGRADE_1.2.3.md) · [Security advisory](SECURITY_ADVISORY_1.2.3.md)

## Quick start

**Verified platform:** macOS on Apple Silicon with desktop Chrome. The extension targets Chrome 123 or newer. Browser TTS starts without Terminal, Node.js, Python, or credentials. Voice availability depends on Chrome and the OS.

1. Download or clone the source into a folder you intend to keep.
2. In Chrome open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**. Pick the source folder containing `manifest.json`. Pin PromptReader if you want the toolbar button.
3. Use the welcome page to try a voice and set your starting speed, or skip it. On an ordinary website, open the toolbar and choose **Read selected text**, **Read main article**, or **Read visible page**. In ChatGPT click a response speaker. YouTube opens in **Original Video**. Choose **Transcript Reader** to listen to timed captions.

For optional macOS voices and the local web app, install a patched Node.js 22 or newer and run `./install.sh --start` from the source folder. For Kokoro on Apple Silicon with macOS 14 or later, use `./install.sh --kokoro --start`. [Installation and service guide](docs/USER_GUIDE.md#service-management)

To connect the extension to the updated service, run `npm run service -- pair` in Terminal. Enter the code in **Settings → Local service pairing**. Upgrade the extension and local service together. Rerun the installer before restarting the service after a source update. Browser TTS works without pairing. [Upgrade guide](UPGRADE_1.2.3.md)

## Voice providers

| Provider | Connection | Use it for |
| --- | --- | --- |
| Browser TTS (new installations) | Local by default | Speech without setup. The browser supplies available voices. |
| macOS speech | Local | Quick setup with voices installed through macOS |
| Kokoro | Local after setup | Free neural voices and optional voice previews |
| ElevenLabs **experimental** | Cloud with explicit opt-in | Users willing to supply a Keychain-stored API key and manage provider limits |

PromptReader has no mandatory subscription. [Browser speech measurements](BROWSER_TTS.md) · [Voice engine comparison](VOICE_ENGINES.md) · [Optional ElevenLabs setup](docs/USER_GUIDE.md#optional-experimental-elevenlabs-setup)

## Shortcuts

| macOS default | Action |
| --- | --- |
| Option + Space | Play or pause |
| Option + Left / Up | Replay sentence / paragraph at 1.5× |
| Option + Right / Down | Next sentence / paragraph |
| Option + R | Read the latest ChatGPT response, open the YouTube player, or read the main article in an open webpage player |
| Control + Shift + Y | Open PromptReader from Chrome |
| Option + B | Toggle Brain Rot Mode |

Customize playback shortcuts in **Settings → Keyboard shortcuts**. In `chrome://extensions/shortcuts` you can also bind each webpage reading mode. Tab to the timeline and use the arrow keys. In **Original Video** mode, seeking uses video time. In narration mode, the timeline estimates overall reading time and uses an exact clip position when that clip’s duration is known.

## Privacy

PromptReader adds **no telemetry**. Ordinary websites are accessed only after you activate the extension on the current tab. Extracted text stays in the active reading session. Local voices synthesize on your Mac. The speech service binds to loopback, checks the extension origin, and authenticates and encrypts extension requests and responses with a local installation key. Cached audio from service-backed voices can contain sensitive text and can be cleared or disabled in Settings. Browser TTS uses only local voices by default. Network browser voices require explicit consent and manual playback. Experimental ElevenLabs sends speech text only when selected. Webpage reading also requires approval on the current page. [Security and data handling](SECURITY.md) · [Security audit](SECURITY_AUDIT.md)

## Troubleshooting and limitations

- **Optional speech service offline:** choose **Reconnect service** or **Use Browser TTS**. Run `npm run service -- status` and check the reported log. If port 4173 is occupied by a foreground reader, stop that instance before starting the managed service.
- **Kokoro missing:** run `npm run setup:kokoro -- --verify` and choose **Check local service** under **Provider status**. The first uncached sentence after idle unloading can take longer.
- **YouTube captions missing:** expand the video description and select **Show transcript**, ensure timestamps are visible, then retry. Caption quality varies. Original Video seeks require a fixed-duration video outside an ad.
- **Webpage unavailable:** Chrome internal pages, the Chrome Web Store, PDFs, and embedded frames have restricted access. Use ordinary HTML pages. Open **Visible page** if the wrong article was detected. Text over 1,000,000 characters requires a smaller selection.
- **ChatGPT controls missing:** reload the unpacked extension and refresh the ChatGPT tab. Auto-read starts with new completed answers after you open the panel.

[Full user guide](docs/USER_GUIDE.md) · [Release verification and known limitations](RELEASE_READINESS.md)

## Development and roadmap

Use `npm test` for the automated suite. The [headless Chrome instructions](docs/USER_GUIDE.md#headless-verification) cover browser tests, native speech checks, and captures. See [Architecture](ARCHITECTURE.md), [Contributing](CONTRIBUTING.md), [Store preparation](CHROME_STORE_SUBMISSION.md), and the [Roadmap](ROADMAP.md).

## License

PromptReader’s own source is licensed under the Apache License 2.0. The source archive excludes model weights and third-party binaries. [License text](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Changelog](CHANGELOG.md)
