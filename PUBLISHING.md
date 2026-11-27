# Publishing v1.0.0 after approval

Use the reviewed `PromptReader-1.0.0.tar.gz` export and its SHA-256 file. The development repository retains private commit metadata. The public repository starts from the extracted source, with a maintainer-approved public or GitHub noreply identity.

Before running any publication commands, confirm copyright-holder approval of the Apache-2.0 license, choose the public account or organization, approve the archive, and complete the manual sleep/wake and Wi-Fi checks described in [release verification](RELEASE_READINESS.md).

From the directory containing the archive and checksum, run:

```sh
shasum -a 256 -c PromptReader-1.0.0.tar.gz.sha256
public_assets_dir="$PWD"
public_work_dir="$(mktemp -d)"
tar -xzf "$public_assets_dir/PromptReader-1.0.0.tar.gz" -C "$public_work_dir"
cd "$public_work_dir/PromptReader-1.0.0"
git init -b main
printf 'GitHub owner: '; read -r public_owner
printf 'Approved Git display name: '; read -r public_name
printf 'Approved public or GitHub noreply email: '; read -r public_email
git config --local user.name "$public_name"
git config --local user.email "$public_email"
git add .
git commit -m 'PromptReader v1.0.0'
gh auth status
gh repo create "$public_owner/PromptReader" --public --source=. --remote=origin --push
gh api --method PUT "repos/$public_owner/PromptReader/private-vulnerability-reporting"
git tag -a v1.0.0 -m 'PromptReader v1.0.0'
git push origin v1.0.0
gh release create v1.0.0 \
  "$public_assets_dir/PromptReader-1.0.0.tar.gz" \
  "$public_assets_dir/PromptReader-1.0.0.tar.gz.sha256" \
  --repo "$public_owner/PromptReader" --verify-tag \
  --title 'PromptReader v1.0.0' --notes-file RELEASE_NOTES.md
```

The export includes the extension, standalone UI, local service and installer, tests, benchmarks, documentation, CI and issue templates, and synthetic media. It excludes Git history, credentials, private conversations, browser profiles, audio caches, model weights, and bundled native or Python binaries.

## Synchronized v1.2.2 release after approval

Use the audited `PromptReader-1.2.2.tar.gz` and Chrome ZIP from the same source snapshot. Use the confirmed Item ID and pinned build documented in [Chrome Store submission](CHROME_STORE_SUBMISSION.md). Regenerate both archives from the approved final pinned source if the Store package changes. Keep the release pending until the maintainer approves publication.

1. Verify both SHA-256 files and unpack the source into an empty directory. Confirm the source and manifest versions agree.
2. In a separate checkout of the existing public `sjyu0423/PromptReader` repository, overlay the reviewed export while preserving that checkout's `.git` directory and public history. Review additions, deletions and the final diff. Use a maintainer-approved public or GitHub noreply commit identity.
3. After approval, push the reviewed snapshot to the public repository. Preserve the already published [privacy policy](https://github.com/sjyu0423/PromptReader/blob/main/PRIVACY.md) and recheck signed-out access.
4. Tag that public snapshot `v1.2.2`, then prepare the GitHub release using [v1.2.2 notes](RELEASE_NOTES_1.2.2.md). Upload the audited source tarball and checksum, browser ZIP and checksum, and ZIP inventory. Publish alongside the corresponding approved Store version.
