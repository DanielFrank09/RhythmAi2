/**
 * downloadLinks.ts
 *
 * Centralised GitHub Release download URLs.
 * Update GITHUB_USER / GITHUB_REPO / VERSION once,
 * every landing-page CTA will pick up the change.
 */

const GITHUB_USER = 'danielfrankin85-blip';
const GITHUB_REPO = 'RhythmAi';
const VERSION = 'v1.0.0';
const V = VERSION.replace('v', '');

const BASE = `https://github.com/${GITHUB_USER}/${GITHUB_REPO}/releases`;

export const DOWNLOAD_LINKS = {
  /** Windows NSIS installer (.exe) — primary/default download */
  windows: `${BASE}/download/${VERSION}/RhythmAI-Setup-${V}.exe`,
  /** macOS Apple Silicon (M1/M2/M3/M4) .dmg */
  macArm: `${BASE}/download/${VERSION}/RhythmAI-${V}-arm64.dmg`,
  /** macOS Intel .dmg */
  macX64: `${BASE}/download/${VERSION}/RhythmAI-${V}-x64.dmg`,
  /** Linux x64 .AppImage */
  linux: `${BASE}/download/${VERSION}/RhythmAI-${V}.AppImage`,
  /** GitHub Releases page (all assets) */
  releasesPage: `${BASE}/latest`,
} as const;
