# Upgrade to PromptReader 1.2.3

Users on 1.2.2 should upgrade to 1.2.3. [GitHub release and verified downloads](https://github.com/sjyu0423/PromptReader/releases/tag/v1.2.3)

Keep the same Chrome installation to preserve preferences. Store users update the existing Store extension once the new version is available. Unpacked users replace or update the existing source folder and choose **Reload** on its card in `chrome://extensions`. The ZIP and source checkout use different extension IDs. Switching between them creates a separate settings profile.

## Browser TTS only

Update the extension, refresh any open ChatGPT or YouTube tab, and continue using Browser TTS. There is nothing to pair and no service to install.

## If you use macOS, Kokoro or ElevenLabs

1. In your existing player, select **Browser TTS** before updating. Stop the optional service if you need to pause the upgrade.
2. Update the extension and extract the 1.2.3 source archive. From that source folder, run the following. The installer puts an owner-only copy of the service code in the data directory and keeps installed models, audio cache, usage limits, and the Keychain entry. Existing login startup registration is preserved.

   ```sh
   ./install.sh
   npm run service -- restart
   npm run service -- status
   ```

3. Run `npm run service -- pair` in Terminal. In Chrome, open **PromptReader Settings → Local service pairing**, enter the code and click **Pair service**. Use the code shown by your own installation. Keep it out of support messages and screenshots.
4. Return to the player and choose your previous provider. If it remains offline, use **Provider status → Check local service**. YouTube Original Video mode works without the service.

Launchd now runs from the local service copy. Updating the source alone does not refresh that copy. Run `./install.sh` before restarting after future source updates. If you configured a custom data or Node location, keep it on a volume available to launchd at login. No broader macOS storage permissions are needed for the default installation.

## If pairing fails or a code needs revoking

Check that the installed service and extension are both 1.2.3 and that the service reports ready. **Forget pairing** removes the credential from this Chrome installation. To revoke every profile using the old code, run `npm run service -- pair --rotate`, restart the service, then pair only the profiles you trust. The previous code stops working when the updated service restarts.

The older extension sends native requests using its legacy plaintext protocol. The new service rejects them before synthesis. Keep the older extension on Browser TTS until the upgrade is complete. If a rollout cannot be completed, stay on Browser TTS and leave the optional service stopped.
