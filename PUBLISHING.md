# Preparing a PromptReader release

Review the source, automated checks, installation instructions, dependencies, and [known verification gaps](RELEASE_READINESS.md) before tagging. Keep releasable assets source-only. Keep credentials, conversations, local caches, model weights, and installed dependencies out of the repository and archive.

Once the release commit is reviewed, run the following from a verified checkout of the public repository. Set the tag to the version being released and update RELEASE_NOTES.md before tagging.

```sh
tag=v1.0.0
version="${tag#v}"
release_files="$(mktemp -d)"
asset="PromptReader-$version.tar.gz"
git tag -a "$tag" -m "PromptReader $tag"
git archive --format=tar --prefix="PromptReader-$version/" "$tag^{tree}" | gzip -n > "$release_files/$asset"
(cd "$release_files" && shasum -a 256 "$asset" > "$asset.sha256" && shasum -a 256 -c "$asset.sha256")
git push origin "$tag"
gh release create "$tag" "$release_files/$asset" "$release_files/$asset.sha256" \
  --verify-tag --title "PromptReader $tag" --notes-file RELEASE_NOTES.md
```

The archive includes the extension, standalone UI, local service and installer, tests, benchmarks, documentation, CI, issue templates, and synthetic media. Git history and local state are excluded.
