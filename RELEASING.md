# Releasing a new version of Rhythm AI

## Quick steps

```bash
# 1. Bump the version in package.json (and optionally in downloadLinks.ts)
npm version patch          # or minor / major

# 2. Push the commit + tag
git push && git push --tags
```

That's it. GitHub Actions will:

| Platform | How |
|----------|-----|
| **macOS** (x64 + arm64 DMGs) | CI: `.github/workflows/release.yml` → `release-mac` job |
| **Linux** (AppImage) | CI: `.github/workflows/release.yml` → `release-linux` job |
| **Windows** (NSIS .exe) | **Built locally** — run `npm run electron:build`, then upload the `.exe` to the GitHub Release |

## After CI finishes

1. Go to **GitHub → Releases** and verify all five assets are present:
   - `RhythmAI-Setup-<version>.exe`
   - `RhythmAI-<version>-arm64.dmg`
   - `RhythmAI-<version>-x64.dmg`
   - `RhythmAI-<version>.AppImage`
   - Source archives (auto-generated)

2. Update `VERSION` in `src/lib/downloadLinks.ts` to match the new tag.

3. Rebuild & deploy the website:
   ```bash
   npm run build:preview
   firebase deploy --only hosting
   ```

## Notes

- `electron-builder --publish always` auto-creates the GitHub Release from the tag if it doesn't already exist, or appends artifacts to an existing draft/release.
- `GITHUB_TOKEN` is provided automatically by GitHub Actions — no secrets configuration is needed.
- macOS builds are **not** notarised yet. Users will need to right-click → Open on first launch.
