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
  windows: `${BASE}/download/${VERSION}/Rhythm.AI-Setup-${V}.exe`,
  /** macOS universal .dmg */
  mac: `${BASE}/download/${VERSION}/Rhythm.AI-${V}.dmg`,
  /** Linux x64 .AppImage */
  linux: `${BASE}/download/${VERSION}/Rhythm.AI-${V}.AppImage`,
  /** GitHub Releases page (all assets) */
  releasesPage: `${BASE}/latest`,
} as const;
