# PromptReader

PromptReader reads ordinary webpages, completed ChatGPT responses, and YouTube transcripts aloud in Chrome. It also controls playback of the original YouTube video. New extension installs default to Browser TTS. Existing installs keep their saved provider. The standalone local web app still uses the optional backend. Choose **Kokoro** for optional offline neural speech or ElevenLabs for optional cloud speech. The reader defaults to **2×**, supports **0.75×–4×** in **0.25×** steps, and replays a sentence or paragraph at **1.5×** before restoring normal speed. It uses Node.js 22 or later, Chrome 123 or later, and no npm dependencies.

## Quick start with Browser TTS

Load the source folder as an unpacked extension in Chrome. On first install, the welcome page offers an optional local voice preview and a starting speed. **Get started** saves any choices you changed. **Skip** leaves defaults in place. You can close the tab or reopen it from **Settings → Open welcome page**. Updates leave the welcome page closed.

The toolbar offers **Open player**, reading actions for ordinary websites, and links to **Settings**, **Provider status**, and **Help & install**. ChatGPT and YouTube watch pages retain their dedicated players. The extension can play Browser TTS without the local service. Use the voice list and language filter to choose an installed voice. Chrome marks voices as **Local** or **Network**. Local voices work offline. To use a network voice, explicitly allow Chrome network voices, then pick one. Auto-read requires a local browser voice.

Browser speech retains the sentence and paragraph controls, 1.5× replay, Brain Rot Mode, and highlighting. The timeline shows estimated times and seeks by sentence. Pausing or changing the rate can restart the current sentence. The browser voice determines actual rate and pitch. Browser TTS exposes no reusable audio for caching. If a service-backed voice becomes unavailable, choose **Use Browser TTS**, then resume. [Browser speech measurements](../BROWSER_TTS.md)

## Install the optional speech service on macOS

macOS is the currently verified platform. The full setup was tested on Apple Silicon. Kokoro’s pinned wheels require Apple Silicon and macOS 14 or later. macOS speech uses the voices already installed in System Settings.

Download or clone the source into a folder you intend to keep. Open Terminal in that folder and run:

```sh
./install.sh --start
```

The installer checks Node.js and the macOS tools. If Node.js or the optional `uv` command is missing, it can install them with Homebrew after asking. Without Homebrew or an interactive terminal, it prints manual installation steps. If Homebrew supplies a versioned Node formula, add its `bin` directory to your shell PATH for subsequent `npm` commands.

The service runs on `http://127.0.0.1:4173` and keeps running when you close Terminal. Open that address for the standalone reader. If you already have a foreground `npm start` service on port 4173, stop it from its Terminal before starting the managed service. A distinct port and data directory are available for foreground development.

See the [release review](../RELEASE_READINESS.md) for privacy, licensing, benchmark instructions, and remaining verification.

### Service management

Run these commands from the source directory. The default install creates a manual launchd configuration. Login startup is opt-in.

| Command | Effect |
| --- | --- |
| `npm run service -- start` | Start the service under launchd. Starting again reuses the existing job. |
| `npm run service -- stop` | Stop the managed service now. The login preference is retained. |
| `npm run service -- restart` | Reload the service and apply install-time settings. |
| `npm run service -- status` | Check login startup, launchd, port 4173, and the log path. |
| `npm run service -- enable-login` | Register startup at the next macOS login. `./install.sh --login --start` also starts it now. |
| `npm run service -- disable-login` | Remove login registration. Use `stop` as well to stop the current instance. |
| `npm run service -- uninstall` | Stop and remove the agent configuration and service log. Keep installed models, user data, and Keychain entries. |

launchd retries unexpected service exits. When a local speech request fails, **Reconnect service** checks readiness without resuming narration. Click **Play** or **Retry** when you are ready. Brief connection failures get at most three readiness checks with backoff. A focused, visible reader can also recheck on browser network or page-return events after a failed connection. Browser TTS and native YouTube video controls operate independently.

**Provider status → Check local service** reports the backend and Kokoro model separately. The check neither starts a native process nor downloads anything. If the installed service is an older version, run `./install.sh` from the updated source and then `npm run service -- restart`. If the service is reachable and Kokoro assets are missing, use the optional installer below. The tested Kokoro kit used about 319 MiB on disk. Downloads and package caches can add space. If macOS blocks background items, check **System Settings → General → Login Items & Extensions**. The log is normally under `~/Library/Application Support/PromptReader/service.log`. For foreground debugging use `npm start`. [Apple’s launchd documentation](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)

## Pair the optional local service

For 1.2.3, update the extension and local service together. From the updated source directory, run `./install.sh` and then `npm run service -- restart`. The launcher uses the local installed copy, independent of the checkout. In Terminal run `npm run service -- pair` and enter the displayed code in the extension's **Settings → Local service pairing**. Browser TTS works without pairing. Keep the pairing code private. To revoke it, run `npm run service -- pair --rotate`, restart and pair the trusted profiles again.

To keep future service speech out of the disk cache, disable **Persistent cache** and save from the player's **Audio cache** settings. You can also clear the cache and change its idle expiration. Closing a reader ends the active session.

## Load the extension and read a response

1. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and select the source directory where you ran the installer. It contains `manifest.json`.
3. Open the extension's **Details** page. Under **Site access**, allow it to run on `https://chatgpt.com` and, for YouTube playback, `https://www.youtube.com`. Keep its loopback access enabled. Pin PromptReader from the Extensions menu if you want its toolbar action.
4. Open or refresh a signed-in [ChatGPT](https://chatgpt.com/) tab. Wait for an answer to finish, then click the small **PromptReader speaker** on that response. Click the toolbar icon for the latest completed response. To read selected text, highlight it on ChatGPT and choose **Read selected text with PromptReader** from Chrome's context menu.
5. Use the floating player to pause, replay, navigate, and change voice or speed. The move button cycles between corners. **Settings → Keyboard shortcuts** opens the shortcut editor.

### Read an ordinary webpage

Click PromptReader in the Chrome toolbar to open a reader for the current tab. Pick **Selected text**, **Main article**, or **Visible page**. Make a selection in the page before choosing **Selected text**. You can also right-click to start directly in the applicable mode. Use `chrome://extensions/shortcuts` to customize **Open PromptReader** (Control + Shift + Y on macOS by default) or assign a key to any of the three reading modes. On ChatGPT and YouTube watch pages, the toolbar and open shortcut still use their dedicated players.

**Main article** prefers an article, README, documentation body, or discussion thread. When no suitable article exists, it reads the visible page and says so. **Visible page** includes readable content below the fold in DOM order and skips common navigation, advertisements, page furniture, and hidden content. Expand any details you want included before choosing a mode. The reader takes a snapshot when you choose the mode, so choose it again to include newly rendered content. It keeps reading when you switch tabs. Starting narration in another tab hands that tab the shared audio session.

The panel shows the document title, host, extraction mode, current sentence and estimated reading time. Text highlighting follows matching DOM ranges. If a page replaces the source nodes, choose the mode again to highlight the new content. Mixed layouts may need a manual selection. Content is limited to the top-level accessible HTML document. Chrome internal pages, the Chrome Web Store, built-in PDF viewer, embedded frames, shadow-root content, and restricted content are unavailable. A **!** on the extension toolbar shows an access error. Hover over the icon for details. Pages larger than 1,000,000 extracted characters produce an error so you can select a smaller passage.

Page text stays in memory for the session and clears on close or navigation. The local audio cache can contain voiced page text. Disable or clear it in the reader settings if needed. Experimental ElevenLabs must be selected and explicitly allowed on the current page. That permission clears when you close the player or navigate.

### Player appearance

PromptReader defaults to dark mode. Under **Settings → Playback preferences → Theme**, choose **Light** or **Match ChatGPT**. The player remembers the theme, corner, and minimized state. The standalone reader has its own theme setting, including a system option.

Use the **1×, 1.5×, 2×, 3×, and 4×** presets or the adjacent speed selector for quarter steps. Minimize to keep play/pause, sentence navigation, and current speed in a small bar while Auto-read continues.

Click the timeline or drag its handle to seek. Hovering or dragging previews the destination sentence. **Est.** shows response time based on 180 words per minute at 1×, scaled to your normal speed. **Clip … (audio)** shows the exact position within a sentence’s audio when its duration is known. Other positions land at the start of the target sentence. Focus the timeline with **Tab**, then use **Left/Right** to seek by sentence or **Home/End** to jump to the first or last sentence. **Escape** cancels a drag. Seeking while paused stays paused, and previewing destinations uses no synthesis requests.

The response speaker appears with ChatGPT’s response actions when the toolbar can be identified. The current response has an outlined speaker and an accessible label. Use **Settings** for voice and provider controls, playback preferences, shortcuts, scrolling, the audio cache, and Diagnostics. ElevenLabs usage, voice settings, and API guidance appear when ElevenLabs is selected.

After updating the source, run `./install.sh` and `npm run service -- restart`. Click **Reload** on the PromptReader extension card at `chrome://extensions`, then refresh each ChatGPT or YouTube tab you want to use. If you move the source directory or replace Node.js, rerun the installer from the new location before restarting and relinking the unpacked extension as needed.

To uninstall, clear any saved audio from **Settings → Audio cache** first if you want it removed. Run `npm run service -- uninstall`, then remove the unpacked extension in Chrome. Remove the data directory separately if you want to delete the models and remaining preferences. Remove any **PromptReader ElevenLabs** item in Keychain Access if you set one up.

## Listen on YouTube

PromptReader opens automatically on desktop YouTube watch pages in **Original Video**. It leaves play and pause under YouTube’s control. Close the panel to hide it for that video in the current tab, including after a refresh. A different video opens the panel again. Click the PromptReader toolbar icon or use **Option + R** to reopen it manually.

Open **Reader settings → YouTube preferences** to turn automatic opening off, choose a default mode, or change whether the player remembers speed and position. The default speed and corner come from your saved reader settings. With remembering turned off, a new video starts with 1× and the bottom-right corner for the corresponding preference. Theme and minimized state are saved separately. Choosing **Transcript Reader** as the default opens its controls. Click **Load YouTube transcript** to prepare the captions, then **Play** to narrate.

- **Original Video** controls YouTube’s player directly and works with the speech service stopped. Use the existing speed presets or **Brain Rot Mode** for 4×. Click or drag the timeline to seek to an exact video time. With the timeline focused, the arrow keys move by five seconds and **Home/End** go to the start or end. Seeking preserves the video’s play or pause state.
- **Transcript Reader** pauses the original video and loads YouTube’s timed captions. If captions are missing or still loading, expand the video description, choose **Show transcript**, enable timestamps if hidden, and retry. Browser TTS can narrate timestamps without the speech service. For service-backed voices that are offline, start the service and use **Retry connection**, or switch to Browser TTS. Choose a voice and press **Play** to start narration. [YouTube transcript instructions](https://support.google.com/youtube/answer/15930243)
- Narration starts at the caption that matches the current video time. The reader timeline shows estimated narration time and the original **Video cue** separately. Dragging previews the caption and commits on release. The paused video follows the caption as narration advances. Seeking with YouTube’s own timeline or by clicking its caption rows selects the corresponding narration sentence. Switching to Original Video leaves the video ready at its current position.

Seeking inside narration audio uses exact clip offsets when its duration is known. Video synchronization follows caption boundaries, which can cover multiple sentences. Caption availability and accuracy depend on YouTube and the selected transcript language. Original Video seeking is unavailable during ads and when the player reports no fixed duration. YouTube transcript narration starts only after an explicit Play or replay action.

## Optional Kokoro setup

Kokoro runs locally on Apple Silicon and needs no account or API key. The optional setup installs Python 3.12 and hash-pinned Python wheels through `uv`. It verifies the SHA-256 digests of the FP16 model and voice pack before installing them. The model files total about 192 MB. [uv installation instructions](https://docs.astral.sh/uv/getting-started/installation/)

```sh
./install.sh --kokoro --start
npm run setup:kokoro -- --verify
```

If a trusted local kit already contains `model.onnx`, `voices.bin` and `venv/bin/python`, `npm run setup:kokoro -- --reuse /absolute/path/to/kit` verifies the two asset hashes and links the kit without downloading. The default is `~/Library/Application Support/PromptReader/kokoro`. Set `PROMPTREADER_KOKORO_DIR` to an absolute path during setup and installation for a separate location. An existing linked kit can be verified in place. Choose a separate location to download a replacement.

In Chrome, reload the unpacked extension, refresh ChatGPT and choose **Provider → Kokoro · local neural**. The standalone reader offers the same provider. During the first connection the player checks the installation and loads the model. **Kokoro model ready · offline** means the worker responded and exposed its voices. Try **Heart** or **Bella** for US English, **Fenrir** for another US English voice, or **Emma** for UK English. Search by name or language and use the favorite and preview controls. The selected voice persists. Choose a voice in the language you want read.

The installed pack exposes 41 voices across US and UK English, Spanish, French, Hindi, Italian and Brazilian Portuguese. Kokoro unloads after three minutes without a voice lookup or synthesis. A later request starts it again. Cached audio can play without reloading the model. To change the timeout, run `PROMPTREADER_KOKORO_IDLE_SECONDS=60 ./install.sh` and restart the service. Use `0` to keep the model resident. Auto-read defaults to on for Kokoro while the ChatGPT panel is open.

If assets are missing or damaged, rerun setup for the same installation directory and select **Check service**. If the model or dependency error appears after setup, verify that the service uses the same `PROMPTREADER_KOKORO_DIR` and the kit has the pinned Python environment, model and voice pack. A worker that exits or times out starts again when playback retries. Use **macOS · local** to continue at the same sentence if Kokoro remains unavailable.

## Optional experimental ElevenLabs setup

Selecting ElevenLabs sends each sentence you synthesize to ElevenLabs, including ChatGPT text and YouTube captions. Leave **Provider → macOS · local** selected for offline listening. Switching providers during reading keeps your sentence selected and waits for Play.

ElevenLabs is disabled by default in the service. To opt in, run `./install.sh --enable-elevenlabs` and `npm run service -- restart`. For foreground use, run `PROMPTREADER_ENABLE_ELEVENLABS=1 npm start`. To opt out again, run `npm run service -- install --disable-elevenlabs` and restart.

1. Create a free account at [ElevenLabs](https://elevenlabs.io/) or sign in to an existing one. Open **Developers → API Keys → Create API Key**. Give the key a name and allow **Text to Speech** and **Voices** read access. Set an account-side key credit quota if appropriate. Account plans, model access, and billing settings are controlled in ElevenLabs. [ElevenLabs API key setup](https://elevenlabs.io/docs/help-center/technical/how-do-i-authorize-myself-using-an-api-key)
2. Open **Keychain Access** with Spotlight, choose the **login** keychain, and press **Command-N**. Enter **PromptReader ElevenLabs** as the item name, **api-key** as the account name, and paste the API key into **Password**. Add the item. The local service retrieves it only when ElevenLabs is selected. If macOS asks for access, review the item and allow access for the running service. [Apple Keychain Access shortcuts](https://support.apple.com/guide/keychain-access/keyboard-shortcuts-kyca699a9058/mac)
3. Reload PromptReader at `chrome://extensions` and refresh ChatGPT once to pick up the update. Open the player and choose **Provider → ElevenLabs**. Use **Diagnostics → Check service** to list voices and verify the key without synthesizing audio.
4. Start with **Flash v2.5** and turn on **Free API candidates only** if you use the Free plan. For a newly created account, select a **Voice Design** voice you already own. PromptReader prefers a saved selection, then an owned Voice Design voice, then George or another listed pre-made default. If none are listed, choose a voice explicitly or use macOS speech. Search by voice name, category or description and use **☆** to keep a favorite near the top.
5. Set **Speed** to **2×** and click **Preview voice**. A new ElevenLabs preview synthesizes a short fixed sample and can use credits. It uses the same cache as playback and plays locally at your selected speed. Existing playback pauses when you preview.
6. Open **Settings → ElevenLabs usage & API** to set voice stability, similarity and compatible style options. **Save voice settings** applies them on the next manual Play. Enable **Auto-read** while ElevenLabs is selected only if you want newly completed responses to use the provider automatically.

Keep the key in Keychain Access. The extension UI has no key input. PromptReader calls the voice-list endpoint for connection checks and calls synthesis only for authorized playback, previews, and optional paid prefetching.

**Free API candidates** are based on voice category, ownership, and tier metadata. They can still be rejected by account, key, model, or quota limits. ElevenLabs lists some saved voices that the Free API cannot synthesize, including Community and Infinity Voice Library voices. Its legacy pre-made Default voices are limited to accounts created before March 2026 and scheduled to expire December 31, 2026. Creating a Voice Design voice can use credits. [ElevenLabs voice categories](https://elevenlabs.io/docs/overview/capabilities/voices) · [Default voice transition](https://elevenlabs.io/docs/help-center/product/voices/my-voices/what-are-default-voices)

### Usage, cache and recovery

- **Usage limits.** In **Settings → ElevenLabs usage & API**, set **Session credits**, **Monthly credits** and **Confirm above**, then choose **Save usage limits**. Defaults are 5,000 credits per playback session, 10,000 per UTC calendar month, and confirmation above 2,000 estimated characters. Enter zero for a hard session or monthly block on new paid synthesis. Cached audio remains playable. The usage display shows only this installation's ElevenLabs requests. Check your ElevenLabs dashboard for the account balance and billing period.
- **Estimate and approval.** The player estimates uncached input before reading. A long response waits for **Approve & resume**, including when paid Auto-read is enabled. The estimate allows one credit per submitted UTF-16 code unit, including any local pronunciation expansions. PromptReader uses the provider's `character-cost` receipt when available and retains the estimate for ambiguous requests. Playback speed and cached replays do not consume additional credits. [ElevenLabs generation cost metadata](https://elevenlabs.io/docs/api-reference/introduction)
- **Persistent cache.** Open **Settings → Audio cache**. The Chrome player saves audio locally by default, up to 128 MiB. Set **Cache MiB** to change the limit. Choose **Clear cache** to remove stored and in-memory clips. To remove the disk cache and stop writing new audio, uncheck **Persistent cache** and choose **Save cache settings**. In-memory replay remains available during the current browser session. Disk files live under `~/Library/Application Support/PromptReader` and can contain audible conversation content. Clearing audio leaves usage totals intact.
- **Transitions.** Paid prefetch is off by default. **Prefetch 1 paid sentence** reduces some gaps but can use credits for an unread sentence. Leaving it off limits paid requests to the current sentence. **Scroll to sentence** is optional.
- **Invalid key or offline.** Check the Keychain item name and account, unlock the login keychain if needed, verify permissions in ElevenLabs, and select **Check service**. If local diagnostics say the M2 endpoints are missing, restart the Node service from this checkout.
- **ElevenLabs request errors.** Open **Diagnostics** for the upstream HTTP status, provider code and sanitized message when ElevenLabs supplies them. **Check service** verifies voice discovery. If you get a plan restriction, pick a **Free API candidate** or switch to **macOS · local** at the same sentence. [ElevenLabs Text to Speech](https://elevenlabs.io/docs/overview/capabilities/text-to-speech)
- **Quota, rate limit, or interrupted audio.** The player holds the affected sentence. For a provider quota error, check both account credits and the API key cap under **Developers → API Keys**. PromptReader's own credit caps are under **Settings → ElevenLabs usage & API**. For a connection or audio failure, check your ElevenLabs usage before choosing **Retry**. PromptReader does not automatically retry a paid synthesis request.
- **Manual listening checklist.** Compare the same voice at 2× and 1.5×, try both slow-replay buttons on an already heard paragraph, and verify that Usage does not increase. Try the voice search, an API-sensitive technical phrase such as C++, navigation with highlighting, and switching back to macOS mid-paragraph. If testing paid Auto-read, use a short synthetic response well within your limit.

## Auto-read new responses

**Auto-read** is on by default for the local macOS provider. Open the player, then continue using ChatGPT normally. PromptReader waits for a new answer to finish and then starts it at the selected voice and normal speed. If another answer is playing, the new one replaces it from the beginning.

Minimizing keeps monitoring active. Closing stops playback and automatic reading. Turning Auto-read off leaves current playback alone and prevents future automatic starts. Existing conversation history stays silent when you open the panel or switch conversations. The panel stays open in the same tab as you navigate.

The setting is saved per provider. ElevenLabs requires its own explicit opt-in, and PromptReader never switches providers automatically.

## Shortcuts

| Default on macOS | Action |
| --- | --- |
| Option + Space | Play or pause |
| Option + Left | Replay sentence at 1.5× |
| Option + Up | Replay paragraph at 1.5× |
| Option + Right | Next sentence |
| Option + Down | Next paragraph |
| Option + R | Read latest completed response |
| Option + B | Toggle Brain Rot Mode |

The extension handles these combinations on ChatGPT outside editable fields. macOS, keyboard utilities, and Chrome can consume a combination before a page receives it. If a key does nothing, use the floating controls or open **Shortcuts** and select a different Option key or disable the binding. Option plus a letter or digit can be an alternative. Changes apply to open ChatGPT tabs.

**Brain Rot Mode** switches to **4×** and remembers your previous speed. Press it again to restore that speed, including after reopening Chrome. Picking a speed directly exits the preset. The speed can change while audio plays. Replay uses **1.5×** and then restores your normal speed, including **4×**. The status shows **Buffering** if the next clip is still loading. Playback waits at that sentence.

## Live diagnostics

On ChatGPT, open **Diagnostics** in the player or right-click the PromptReader toolbar icon and choose **Open PromptReader diagnostics**. This checks the local voice inventory even with no response selected. Opening Diagnostics does not read the existing conversation. Check the service status, detected and completed response counts, streaming count, voice count, and latest error. **Check service** reruns the probe after a restart. If the browser shows an answer but the detected count is zero, refresh the tab after reloading PromptReader. For a finished answer that the extension cannot classify, select its text and use Chrome's context menu.

If the diagnostics panel is unavailable, open Chrome DevTools on that ChatGPT tab and run these counts-only commands in **Console**. They report markup and player status without printing conversation text.

```js
console.table(Object.fromEntries(Object.entries({
  legacyAssistant: '[data-message-author-role="assistant"], [data-turn="assistant"]',
  rolloutAssistant: '[data-content-search-unit-key$=":assistant"], [data-chatgpt-search-unit-key$=":assistant"]',
  rolloutComplete: '[data-talvt-turn-state="complete"] [data-conversation-role="assistant"]',
  rolloutStreaming: '[data-talvt-turn-state="streaming"] [data-conversation-role="assistant"]',
  composerStopVisible: '[data-composer-trailing-controls] button[aria-label="Stop"], [data-testid="stop-button"]',
  promptReaderSpeakers: '[data-promptreader="speaker"]',
}).map(([name, selector]) => [name, [...document.querySelectorAll(selector)]
  .filter(node => name !== 'composerStopVisible' || node.getClientRects().length).length])));
document.querySelector('[data-promptreader="player"]')?.shadowRoot
  ?.querySelector('#diagnostics-output')?.textContent;
```

To check service reachability and count voices without Chrome or audio playback:

```sh
curl -fsS http://127.0.0.1:4173/api/voices | node -pe 'JSON.parse(require("fs").readFileSync(0, "utf8")).length'
```

## Troubleshooting and manual checks

- **Speaker buttons missing.** Check that PromptReader is enabled, site access is granted, and the ChatGPT tab was refreshed after installing or reloading. If a turn remains unavailable after it finishes, select the completed text and use the context menu.
- **Local service unavailable or rejected.** Run the start command above from this repository and keep port 4173 available. If it was already running from an earlier milestone, restart it to load the extension route. Use **Retry connection** or **Retry** in the player. An uncached failed segment stays selected.
- **Verify a regular session.** Read an individual completed answer, then use the toolbar and Option + R for the latest one. Highlight part of an answer and use the context menu. Check a response with lists, code, and math against what you hear.
- **Verify controls.** Begin at 2× with fresh preferences. Exercise play, pause, both navigation levels, slow replays, voice selection, minimize and close. Change the normal speed during replay and confirm it applies after the replay finishes.
- **Verify handoff and recovery.** Start in two ChatGPT tabs in sequence and listen for a clean handoff. Open a different conversation while playing and check that the old audio stops. Stop the local service and try an uncached sentence, then restart it and retry at the same segment.
- **Verify streaming and Auto-read.** With the panel open, send two prompts and check that each finished answer plays once. Try a regeneration, switch conversations, and check that history stays silent. Minimize to keep monitoring and close to stop. Turn Auto-read off and verify that manual reading still works. Confirm shortcuts leave the composer alone.

## Standalone reader and listening sample

Open [the standalone reader](http://127.0.0.1:4173) in Chrome while the local service is running.

### Manual listening test

1. Paste the sample below and select an installed voice. Try Samantha and an enhanced or premium voice if one is available. A fresh browser profile starts at 2×. Change the speed selector to 2× if the browser restores a saved preference.
2. Select **Play**. Read along with the highlight and listen for each sentence, decimal, list item, code line, and the final sentence. Check for clipped starts, unnatural pauses, and pronunciation errors.
3. Pause midway through a sentence, then resume. Try adjacent sentence and paragraph navigation both during playback and while paused. The cursor stays put when there is no adjacent target.
4. Select **Replay sentence at 1.5×**. After it finishes, the next segment should begin at the selected normal speed. Repeat with **Replay paragraph at 1.5×** and change the normal speed during the replay. The new preference should apply after the last segment in that paragraph.
5. Replay just-heard audio and compare the wait to the first uncached play. Exercise the 0.75× and 4× endpoints and switch voices. A voice switch starts the current segment from the beginning.

### Manual 4× listening checklist

1. With macOS speech selected, play a long answer containing both paragraphs and short list items. At 3.25×, 3.5×, 3.75× and 4×, check intelligibility, pitch, sentence boundaries, and the highlight.
2. At 3.5×, turn on **Brain Rot Mode** during a sentence. Toggle it off and confirm a return to 3.5× without starting the sentence over. Test **Option + B** and change the binding in **Shortcuts**.
3. At 4×, replay a cached sentence and paragraph. Listen for the change to 1.5× and confirm the next sentence returns to 4×. Pause, resume, and seek while the player shows **Buffering**.
4. Leave the preset active and enable local **Auto-read**. Open a fresh ChatGPT tab, start a new answer, and confirm 4× and synchronized highlighting after completion.
6. To test a generation failure, stop the service, paste a fresh sentence to force a cache miss, and select **Play**. Keep the reader tab open. Check that it stays at the failed segment and offers **Retry**. Restart the service on the same port and select **Retry**.

~~~~text
# Voltage check

Dr. Rivera measured 3.14 volts. The API returned HTTP 503 on the first try.

- Check the input, e.g. for trailing spaces.
- Try the same sentence again.

1. Pause after the first result. Then resume.
2. Compare the reading at two speeds.

```js
if (voltage > 3.14) {
  console.log("Try again.");
}
```

This is the final sentence.
~~~~

## Headless verification

```sh
npm test
CHROME_FOR_TESTING_BIN="/absolute/path/to/Google Chrome for Testing" npm run test:browser
npm run bench
npm run bench -- --core-only
npm run bench:cache
npm run bench:buffering
npm run bench:kokoro
```

Run the native Kokoro regressions with `PROMPTREADER_TEST_KOKORO=1 npm test` and add the same environment variable to the headless Chrome command. To export the same short technical passage as Samantha, Heart, Bella, Fenrir and Emma, run `npm run bench:kokoro -- /absolute/path/to/listening-samples`. The WAVs are at natural speed and are created without audio output. Listen at 1.5×, 2× and 4× to compare acronyms, decimals, pacing and clarity. [Voice engine comparison and licensing](../VOICE_ENGINES.md)

The browser suite requires a recent full [Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/) build with the DevTools `Extensions.triggerAction` command. On macOS the executable is inside the app at `Contents/MacOS/Google Chrome for Testing`. The suite loads an unpacked copy of the extension in a disposable headless profile. It uses local ChatGPT and YouTube watch-page fixtures, generated WAVs and a zero-gain Chrome audio graph for the timing and pitch check. Set `PROMPTREADER_TEST_NATIVE=1` on macOS to synthesize the browser probe with `say`. The native benchmarks write temporary WAVs without playing them. The buffering benchmark runs the production scheduler with a silent clock driven by WAV durations, comparing one-clip lookahead and adaptive lookahead. Its gap measurements exclude browser media startup. If running in a restricted sandbox, allow loopback sockets for HTTP tests and macOS speech access for native synthesis.

Set `PROMPTREADER_SCREENSHOTS` to an output directory when running the browser suite to capture the visual fixtures. The suite checks theme changes, both player layouts, keyboard focus, settings and provider visibility, a narrow viewport, a portrait viewport, high-DPI rendering, and 150% Chrome zoom.

The browser fixtures test the extension and simulated conversation changes. ElevenLabs integration tests inject a mock fetch implementation and a synthetic credential. No real ElevenLabs account, key, or credits are used by the tests. A live authenticated ChatGPT session, the native context menu, and audible voice quality require the manual checks above.

See [Architecture](../ARCHITECTURE.md), [Voice engine comparison and benchmarks](../VOICE_ENGINES.md), and [Roadmap](../ROADMAP.md).
