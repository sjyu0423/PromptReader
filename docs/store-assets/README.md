# Chrome Web Store artwork

| Upload | File | Format |
| --- | --- | --- |
| Package icon | [icon-128.png](../../public/brand/icon-128.png) | 128×128 RGBA with a 96×96 mark and transparent padding |
| Screenshot 1 | [ChatGPT Auto-read](01-chatgpt-auto-read.png) | 1280×800 RGB PNG |
| Screenshot 2 | [Brain Rot Mode](02-brain-rot.png) | 1280×800 RGB PNG |
| Screenshot 3 | [YouTube](03-youtube.png) | 1280×800 RGB PNG |
| Screenshot 4 | [Universal webpage reader](04-universal-web.png) | 1280×800 RGB PNG |
| Screenshot 5 | [Browser voices and Kokoro](05-browser-voices.png) | 1280×800 RGB PNG |
| Small promo tile | [small-promo.png](small-promo.png) | 440×280 RGB PNG |
| Optional marquee | [marquee.png](marquee.png) | 1400×560 RGB PNG |

The screenshots show real PromptReader controls with scripted, synthetic sources and voice inventories in a disposable, muted Chrome profile. They contain no personal conversations, accounts, real channel content or browser profile data. The tiles use the existing PromptReader waveform mark and locally rendered backgrounds. Upload the tiles and screenshots separately from the extension ZIP. [Google image requirements](https://developer.chrome.com/docs/webstore/images)

Recreate the screenshots with `PROMPTREADER_STORE_SCREENSHOTS` and `PROMPTREADER_SCREENSHOTS` set to output directories when running `npm run test:browser`. The prerecorded demo plan is in [Store listing](../../STORE_LISTING.md#demo-video-storyboard).
