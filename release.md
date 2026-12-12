# Publishing a notarized macOS build

`bun run release` builds the universal macOS app on your Mac, signs it with your Developer ID certificate, has Apple notarize it, and staples the result. It then **replaces** the macOS files in the GitHub release for the current version (the version in `src-tauri/tauri.conf.json`). The GitHub Actions release workflow can't produce a notarized build, so this runs locally.

It replaces exactly three assets: `Branch.Visualizer_universal.app.tar.gz` (the updater bundle), its `.sig`, and `latest.json`. It builds no DMG: Macs get the notarized build through Check for Updates, and the release's `.dmg` stays the unnotarized one from GitHub Actions. In `latest.json` only the four `darwin-*` signatures change. The Linux files and the release notes stay as they are.

The script doesn't create tags or releases. See [Before you run it](#before-you-run-it).

## Before you run it

The tag and its GitHub release must exist **before** `bun run release`. Otherwise `check` stops with `release vX.Y.Z not found`.

1. **Bump the version.** Set it in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and the `branch-visualizer` entry in `Cargo.lock`. Then commit and push.
2. **Create and push the tag.** It must match the version in `tauri.conf.json` exactly, with a leading `v`:
   ```sh
   V=$(jq -r .version src-tauri/tauri.conf.json)
   git tag -a "v$V" -m "Branch Visualizer v$V" && git push origin "v$V"
   ```
3. **Make sure the GitHub release for that tag exists** and already has `Branch.Visualizer_universal.app.tar.gz`, its `.sig`, and `latest.json`. The tag push starts `.github/workflows/release.yml`, which builds every platform one after the other and publishes the release (about 20 minutes). Wait for it to finish; if it ran after this script, it would overwrite the notarized files. If Actions is unavailable, build and create it locally (see [Releasing a new version](#releasing-a-new-version)).
4. **Confirm both exist:**
   ```sh
   git ls-remote --tags origin "v$V"
   gh release view "v$V" --json assets -q '.assets[].name'
   gh release download "v$V" -p latest.json -O - | jq -c '.platforms | keys'
   ```
   `latest.json` must list the four `darwin-*` keys as well as the `linux-*` ones. The workflow's two legs used to run in parallel and race to write it; v1.4.0 shipped with the macOS entries missing, so Macs were never offered the update. If they're missing, see [latest.json is missing the macOS entries](#troubleshooting).

`bun run release check` also checks all of this.

## Publishing

```sh
cd /path/to/branch-Visualizer
export APPLE_ID="your@appleid.email"
export APPLE_TEAM_ID="xxx"
export APPLE_APP_PASSWORD="xxxx-xxxx-xxxx-xxxx"

bun run release check   # verifies everything, changes nothing
bun run release yes     # builds, notarizes, uploads
```

To keep the password out of your shell history, enter it at a prompt instead of the `export` line:

```sh
read -s "APPLE_APP_PASSWORD?App-specific password: "; export APPLE_APP_PASSWORD; echo
```

Optional overrides:

| Variable | Default |
|---|---|
| `APPLE_SIGNING_IDENTITY` | the `Developer ID Application: … (xxx)` identity in your keychain for `APPLE_TEAM_ID` |
| `TAURI_SIGNING_PRIVATE_KEY` | contents of `~/.tauri/branch-visualizer.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | empty |

### What `check` verifies

- `package.json` and `tauri.conf.json` have the same version.
- The signing identity is in the keychain.
- The `x86_64-apple-darwin` Rust target is installed.
- `gh` is logged in.
- The release for `v<version>` exists and has all four assets that will be replaced.
- Apple accepts your Apple ID, app-specific password and team ID. Nothing is submitted for notarization.

### What `yes` does

It runs every `check` step, then:

1. **Builds** the universal app with `tauri build --bundles app` (no DMG). The build signs it with the hardened runtime, notarizes it, staples it, and signs the updater tarball.
2. **Verifies** before uploading anything:
   - Gatekeeper reports `source=Notarized Developer ID` for the app.
   - The stapled ticket validates on the app and on the app inside the updater tarball.
3. **Patches `latest.json`.** It downloads the live file and swaps in the new macOS signature. It aborts if anything other than signatures would change.
4. **Uploads** the three files with `gh release upload --clobber`.
5. **Confirms** the live `latest.json` carries the new signature. GitHub's cache can delay this by about a minute.

The script stops at the first failure. Every check runs before the upload, so a failed run leaves the live release untouched.

## Troubleshooting

- **Apple rejects a notarization.** The output includes a submission ID. Fetch Apple's explanation with:
  ```sh
  xcrun notarytool log <submission-id> --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_PASSWORD"
  ```
- **`E0463` / "the x86_64-apple-darwin target may not be installed".** Homebrew's `rustc` is being picked up instead of rustup's. The script already puts `~/.cargo/bin` first on `PATH`. If this still happens, run `rustup target add x86_64-apple-darwin`.
- **`check` says the release has no asset named …** The release is missing a file, or the version in `tauri.conf.json` doesn't match the release. Fix the release first; the script won't create new assets.
- **The confirmation step reports the old signature.** GitHub's CDN is still serving the cached file. Wait a minute, then check:
  ```sh
  curl -sL https://github.com/wannabeepolymath/git-branch-Visualizer/releases/latest/download/latest.json | jq .platforms
  ```

- **`latest.json` is missing the macOS entries** (`check` fails with `latest.json has no darwin entries`). Add them from the release's own `.sig`, then upload:
  ```sh
  R=wannabeepolymath/git-branch-Visualizer; D=$(mktemp -d)
  gh release download "v$V" -R $R -p latest.json -p Branch.Visualizer_universal.app.tar.gz.sig -D $D
  U="https://github.com/$R/releases/download/v$V/Branch.Visualizer_universal.app.tar.gz"
  jq --rawfile s $D/Branch.Visualizer_universal.app.tar.gz.sig --arg u "$U" \
    '.platforms += reduce ("darwin-aarch64","darwin-x86_64","darwin-aarch64-app","darwin-x86_64-app") as $k ({}; .[$k] = {signature: $s, url: $u})' \
    $D/latest.json > $D/fixed.json && mv $D/fixed.json $D/latest.json
  gh release upload "v$V" -R $R --clobber $D/latest.json
  ```

## Notes

- **The version doesn't change.** People who already updated to this version keep their current build. New downloads, and updates from older versions, get the notarized one.
- **Don't re-run the GitHub "Release" workflow for a version you've published this way.** It would overwrite these files with an un-notarized build.
- **Pushing to `main` triggers CI.** The Release workflow runs only on tag pushes.

## Releasing a new version

`bun run release` only replaces the macOS files in an existing release. A new version needs:

1. **Bump the version** in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` (and the `branch-visualizer` entry in `Cargo.lock`). Commit, push, then tag: `git tag -a vX.Y.Z -m "…" && git push origin vX.Y.Z`.
2. **Create the release with every platform's assets.** Either:
   - let `.github/workflows/release.yml` do it (the normal path); or
   - build locally:
     - macOS: the same `tauri build` with `--config src-tauri/tauri.release.conf.json`.
     - Linux: in an `ubuntu:22.04` `--platform linux/amd64` container with `APPIMAGE_EXTRACT_AND_RUN=1`.

     Then generate `latest.json` and create the release with `gh release create … --verify-tag --draft`. Check it, then publish it with `gh release edit … --draft=false`.
3. **Run `bun run release check`, then `bun run release yes`** to swap in the notarized macOS build.
