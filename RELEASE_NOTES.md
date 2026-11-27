# PromptReader v1.0.0

**Your AI talks too slowly. We fixed that.**

PromptReader is a local-first Chrome reader for ChatGPT and YouTube. It reads completed ChatGPT answers and timed YouTube captions, and lets you control the original YouTube video.

- Start at 2× or turn on **Brain Rot Mode** for 4×.
- Replay a sentence or a paragraph at 1.5×, then return to normal speed.
- Seek with the timeline, use keyboard shortcuts, and switch to a compact player.
- Choose installed macOS speech or free offline Kokoro neural voices. There is no mandatory subscription and PromptReader adds no telemetry.

On macOS with Apple Silicon, unpack the source archive and run `./install.sh --start`. Add `--kokoro` if you want local neural voices. Load the folder at `chrome://extensions` using **Load unpacked**. Login startup is opt-in.

ElevenLabs is experimental, disabled by default, and requires a user-supplied key. YouTube narration needs timed captions. Original video seeking requires fixed-duration media outside an ad. The release contains source and synthetic demonstration media. Model weights and third-party binaries are obtained separately.

Download both attached files and run `shasum -a 256 -c PromptReader-1.0.0.tar.gz.sha256` before extracting the archive.

Live YouTube was verified in both modes. A narrow layout may require using YouTube’s **Show transcript** control. Signed-in ChatGPT completion was tested with fixtures and remains unverified live. Physical Mac sleep/wake and machine-wide Wi-Fi transitions remain manual checks.
