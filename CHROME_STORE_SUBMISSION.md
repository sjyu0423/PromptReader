# PromptReader Chrome Web Store submission guide

Use the 1.2.3 instructions below to replace the 1.2.2 Store package. The original submission guidance follows. The draft exists and the approved privacy policy is public. Draft package replacement, submission, fees and release publication require approval. Use the [listing copy](STORE_LISTING.md), [reviewer guide](STORE_REVIEWER_GUIDE.md), [policy](PRIVACY.md), [graphics](docs/store-assets/README.md) and [verification notes](STORE_QA.md).


## Manually submit the 1.2.3 security replacement

1. Download **PromptReader-1.2.3-chrome.zip** and its checksum from the [v1.2.3 GitHub release](https://github.com/sjyu0423/PromptReader/releases/tag/v1.2.3). In the download folder, run `shasum -a 256 -c PromptReader-1.2.3-chrome.zip.sha256`.
2. Sign in to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) and select the existing PromptReader item `gmdkmpfnmhfdkmmifbenelellpidofop`. Check its current review state. If an active submission locks the package, use the dashboard's review controls to withdraw it before replacing the package. Keep the same item. Under **Package**, choose **Upload New Package** and confirm that the dashboard shows version **1.2.3**.
3. Under **Privacy practices**, keep the [public privacy policy URL](https://github.com/sjyu0423/PromptReader/blob/main/PRIVACY.md) and check that the declarations match the updated policy. In the reviewer instructions, explain that default Browser TTS and YouTube Original Video work without a backend, credentials or pairing. The optional service authenticates and encrypts extension traffic after local pairing. Include the [reviewer instructions](STORE_REVIEWER_GUIDE.md).
4. Confirm the existing distribution settings and manually **Submit for Review**. If the dashboard offers deferred publishing, use it if you want to approve the rollout after review. Once the update is available, confirm the signed installation reports the same item ID and version, then test Browser TTS and the paired local providers. [Google's update instructions](https://developer.chrome.com/docs/webstore/update)

## 1. Publisher account

1. Use the intended publisher's Google account in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole). If it is new, the account owner reviews the developer agreement, confirms the displayed one-time registration fee and completes registration when authorized. [Google registration](https://developer.chrome.com/docs/webstore/register)
2. Set the publisher name and verify the monitored contact email. Enable 2-Step Verification before submitting or updating. Complete any identity or trader and distribution prompts shown for the publisher and target regions. Review what Google will display publicly. [Account setup](https://developer.chrome.com/docs/webstore/set-up-account) · [2-Step Verification policy](https://developer.chrome.com/docs/webstore/program-policies/two-step-verification)

## 2. Draft upload and identity

Build with Node.js 22 or newer and Info-ZIP. Run these commands from the source root.

```sh
npm run package:chrome
(cd release-output && shasum -a 256 -c PromptReader-1.2.2-chrome.zip.sha256)
unzip -t release-output/PromptReader-1.2.2-chrome.zip
```

The confirmed Store Item ID is `gmdkmpfnmhfdkmmifbenelellpidofop`. The public key in `server/store-identity.json` derives that ID, and clean-profile Chrome loaded the extracted ZIP under the same ID. The source checkout keeps its development ID, `ndmhihlckkelmhpeaiojbbijednlechl`. The service allows only these two extension origins. The production ZIP contains the Store public key. [Google manifest key documentation](https://developer.chrome.com/docs/extensions/reference/manifest/key)

1. On the intended draft's **Package** tab, check the Item ID and choose **View public key**. To reproduce the source check, run `node --input-type=module -e "import { storeIdentity } from './server/extension-origin.js'; console.log(storeIdentity.id)"`. The build and local service reject an invalid key or a key that derives a different ID than the configured ID.
2. Verify the checksum and use the extracted ZIP for pre-upload testing. Keep the draft item ID fixed through future updates. The final signed Store installation should report the same ID and be tested with the updated optional service as soon as it is available.
3. After approval, replace the draft package with the rebuilt ZIP. If the dashboard requires a higher version for the replacement, increment both manifest and source, then regenerate and test both release archives before submitting. [Google upload instructions](https://developer.chrome.com/docs/webstore/publish)

## 3. Migrate the optional local speech service

- Existing development installs can keep using their existing ID. For Store installs, update to the source release containing the verified Store pin. If launchd uses the same checkout path, run `npm run service -- restart` there. If moving folders, stop the old job, run `./install.sh --start` from the new folder, and re-enable login startup only if desired. Check `npm run service -- status`, then **Provider status → Check local service**. This preserves the data directory, model files and Keychain entries.
- Store and development IDs have separate Chrome preference storage. Record desired speeds, voice and shortcuts before removing the old extension. Disable or remove the unpacked extension before using the Store copy in the same profile. Enter any desired preferences in the Store copy. Browser TTS works while this migration is pending.
- The service binds to loopback and checks both the HTTP Host and exact allowed Origin. It returns CORS only for the matching allowed origin. A public key establishes Chrome's identity mapping and is not a secret. Local native processes or developer-mode profiles can spoof trust signals. Use a trusted local OS and Chrome profile. There is no wildcard, request-supplied pin or runtime trust override.

## 4. Privacy practices

Use **“Read aloud content from a webpage, ChatGPT response or YouTube transcript, with listening controls including control of the original YouTube video.”** for the single purpose field. Answer **No** for remote code. The package runs bundled code. Local audio and diagnostics are data. No remote JavaScript, executable models or native binaries are included. [Google privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)

| Dashboard disclosure | Proposed answer and implementation |
| --- | --- |
| Website content | Select. Text from reading actions or enabled site integrations is processed locally and can be sent to a user-selected external voice. |
| Web history | Select conservatively. PromptReader uses the current URL, page title and YouTube video ID as needed for activation or playback. It has no history permission or browsing-history log. |
| Authentication information | Select for the optional ElevenLabs key. It is configured in macOS Keychain and used by the local service with ElevenLabs, never stored in the extension. PromptReader does not read site passwords or cookies. |
| Personal communications | Select conservatively. Requested webpage text can include communications, and responses can repeat material supplied by the reader. There is no inbox integration or separate collection. |
| Personally identifiable information, health, financial, location data | No dedicated collection. The reader can incidentally process any of these when part of text the user chose to read. Keep the website content disclosure broad and ask Google for clarification if its form requires additional categories for incidental content. |
| User activity | No dedicated activity collection, interaction telemetry, keystroke logs or click tracking. A user action can invoke a playback command. |
| Use certifications | Confirm no sale or transfer outside approved cases, no use or transfer beyond the single purpose, and no use or transfer for lending or creditworthiness. Processing by an explicitly selected provider exists only to synthesize speech. Confirm the certifications against the final build before entering them. |

Enter the [public privacy policy URL](https://github.com/sjyu0423/PromptReader/blob/main/PRIVACY.md). Signed-out HTTPS access was verified and the public Markdown matches the approved source. Chrome's policies cover data handled on the device too. Keep the listing, dashboard and in-product disclosure consistent. [Google User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) · [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use)

### Permission justifications

| Manifest entry | Dashboard answer |
| --- | --- |
| `activeTab` | Temporarily access the active ordinary webpage when the user clicks the toolbar, chooses a context menu action or uses an extension shortcut. Read only the requested selection, article or visible text. |
| `scripting` | Inject the packaged extractor and player after the user grants temporary access. This also makes it possible to highlight the currently spoken sentence. |
| `contextMenus` | Provide right-click reading actions and the ChatGPT diagnostics entry. |
| `offscreen` | Maintain one extension playback document for speech and audio while the toolbar is closed or the user changes tabs. |
| `storage` | Store local preferences and consent settings, and track running reader sessions across extension worker suspension. |
| `http://127.0.0.1/*` | Contact the optional local speech service. Chrome host permissions have no port scope. The extension uses port 4173 and its extension-page CSP allows only that loopback endpoint for service connections. |
| `https://chatgpt.com/*` content-script match | Add response speaker buttons and detect new completed assistant turns while the user has opened the player with Auto-read enabled. Ordinary websites do not get this script. |
| `https://www.youtube.com/*` content-script match | Detect desktop watch pages and single-page video navigation, show the panel automatically if enabled, read timed captions and control native video playback. |
| `commands` manifest entry | Expose user-configurable shortcuts for the reader and webpage modes. This is a manifest feature and adds no keyboard capture permission. |

## 5. Listing, assets and reviewer notes

Use the name, descriptions, category, pricing and links from [Store listing](STORE_LISTING.md). Upload the five prepared 1280×800 screenshots in numbered order and the 440×280 small tile. The 128×128 icon ships in the ZIP. The 1400×560 marquee is optional. The video storyboard is ready if the account requires a video or the maintainer chooses to supply one. Google guidance on the listing editor and asset requirements differs, so confirm the actual draft form's video requirement. [Image dimensions](https://developer.chrome.com/docs/webstore/images) · [Listing fields](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)

Paste the standalone steps and public MDN article link from the [reviewer guide](STORE_REVIEWER_GUIDE.md) in the test instructions. Explain that ChatGPT may require its own account and YouTube narration needs timed captions. The basic test needs neither site, no backend and no paid service.

## 6. Submission checklist and updates

- [ ] Account contact verified, 2-Step Verification enabled and any required trader or distribution disclosures complete.
- [x] Final ZIP checksum, inventory and extracted package tests pass. The confirmed Item ID matches the public key and Chrome. Isolated legacy service migration passed.
- [x] Public HTTPS policy opens signed out.
- [ ] Enter the privacy URL and verify the dashboard disclosures and permission explanations against the final package.
- [ ] Review all assets, listing and reviewer instructions in the actual draft.
- [ ] Obtain explicit approval to submit. Choose deferred publishing if publication timing also requires approval. Review does not guarantee acceptance.
- [ ] After approval to publish, coordinate the signed Store version and the clean GitHub release with matching source and checksums. Keep private development Git history separate.
- [ ] For updates, increase the version, repackage and re-test all files, revise any changed privacy/listing fields, upload to the same item, and submit for review again. Review approval and availability can differ by channel. [Google submission and deferred publishing](https://developer.chrome.com/docs/webstore/publish) · [Updating an item](https://developer.chrome.com/docs/webstore/update)
