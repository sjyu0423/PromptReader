# PromptReader Chrome Web Store reviewer guide

**The standalone test uses Chrome and an installed local system voice.** It requires no PromptReader account, Node.js, Python, Kokoro, local speech service, pairing code, API key or purchases. Use desktop Chrome on macOS for the verified configuration.

## Fastest test

1. Install the extension. The welcome tab should open once. It lists local voices and offers an optional preview and starting speed. Choose **Get started** or **Skip**. Settings can reopen welcome later.
2. Open this public article and pin the PromptReader toolbar icon if it is inside the Extensions menu. [MDN Overview of HTTP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Overview)
3. Click the icon and choose **Read main article**. Confirm that the floating player identifies the article and starts using a local browser voice. Try pause, next sentence and the progress handle. Browser TTS reports an estimated timeline and seeks by sentence.
4. Select a short paragraph on MDN and choose **Read selected text** via the toolbar or the selection context menu. Use **Read visible page** to try the broader mode. Change tabs while reading to confirm the shared player continues. Starting playback in another tab takes ownership and avoids overlap.
5. Click **Brain Rot Mode** to request 4×, click it again to restore the prior speed, and try **Replay sentence** or **Replay paragraph** for temporary 1.5×. Actual Browser TTS rates depend on the selected voice.
6. Open **Provider status** from the toolbar to see the browser voice count. If there are zero local voices, install a voice using the operating system and select **Refresh voices**. No backend connection is needed.

## Dedicated site checks

- **ChatGPT** · Use a normal ChatGPT account if the site requires sign-in. Ask for a short synthetic response. Click the speaker beside a completed answer. With the panel open and **Auto-read** enabled, ask a new question and verify that it starts after generation finishes. Previously completed answers should stay silent on opening.
- **YouTube** · Visit a public desktop watch page with timed captions. The panel opens in **Original Video** without starting the video. Play or seek using the panel and try changing the speed. Switch to **Transcript Reader** and load captions. If needed, expand the description, choose **Show transcript**, and enable timestamps. Some videos do not expose captions. Original Video mode stays available without a voice service.

The separately installed macOS and Kokoro providers and experimental ElevenLabs are optional. Offline Browser TTS and YouTube video controls remain available while the service is stopped. There is no shared reviewer login. [Public privacy policy](https://github.com/sjyu0423/PromptReader/blob/main/PRIVACY.md)

For 1.2.3, pairing is limited to separately installed speech providers. On the default Browser TTS path, skip pairing and use the steps above. The pair form is in Settings for users who have installed the service. [Optional upgrade and pairing guide](UPGRADE_1.2.3.md)
