/**
 * PreviewBanner — shown at the top of the preview/web build
 * directing users to download the desktop app.
 */

const IS_PREVIEW = import.meta.env.VITE_PREVIEW_MODE === 'true';
const DOWNLOAD_URL = 'https://github.com/YOUR_ORG/guitar-hero-game/releases/latest';

export function PreviewBanner() {
  if (!IS_PREVIEW) return null;

  return (
    <div className="fixed top-0 left-0 right-0 z-[100] bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-center py-2 px-4 text-sm shadow-lg">
      <span className="font-medium">🎸 This is a limited preview.</span>{' '}
      <a
        href={DOWNLOAD_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="underline font-semibold hover:text-purple-200 transition-colors"
      >
        Download the full desktop app
      </a>{' '}
      for the complete experience with local songs, score syncing, and more.
    </div>
  );
}

/** Small inline CTA component usable inside song-select or other views. */
export function DownloadCTA({ className = '' }: { className?: string }) {
  if (!IS_PREVIEW) return null;

  return (
    <div className={`bg-purple-600/20 border border-purple-500/30 rounded-xl p-4 text-center ${className}`}>
      <p className="text-purple-200 text-sm mb-2">
        Want unlimited songs and offline play?
      </p>
      <a
        href={DOWNLOAD_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-block px-6 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-semibold text-sm transition-colors"
      >
        Download Desktop App
      </a>
    </div>
  );
}
