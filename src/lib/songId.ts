/**
 * Deterministic song ID generation (djb2 hash — synchronous, zero dependencies).
 *
 * Format: song_<djb2(normalized::round(duration)).toString(36)>
 *
 * This ensures the same audio file always maps to the same ID regardless of
 * where it lives on disk, while the duration component disambiguates files
 * that happen to share a normalized name.
 *
 * The djb2 hash is intentionally simple — we only need collision-resistance
 * across a single user's library (hundreds of songs, not billions).
 */

/** Normalize a filename by removing the extension, lowercasing, and stripping non-alphanumeric chars. */
export function normalizeSongName(filename: string): string {
  const noExt = filename.replace(/\.[^/.]+$/, '');
  return noExt.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** djb2 hash — fast, deterministic, 32-bit. */
function djb2(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0; // hash * 33 + c
  }
  return hash;
}

/**
 * Compute a deterministic songId (synchronous).
 * Works identically in browser, renderer, and Node.
 */
export function computeSongId(filename: string, durationSeconds: number): string {
  const normalized = normalizeSongName(filename);
  const durationKey = Math.round(durationSeconds);
  const input = `${normalized}::${durationKey}`;
  return `song_${(djb2(input) >>> 0).toString(36)}`;
}
