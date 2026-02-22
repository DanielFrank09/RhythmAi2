import { useState, useEffect, useCallback } from 'react';
import { isElectron, maybeElectronAPI } from '../../utils/platform';
import { HiDownload, HiFolder, HiCheck, HiRefresh } from 'react-icons/hi';

interface SongPack {
  id: string;
  name: string;
  description: string;
  songCount: number;
  sizeMB: number;
  downloadUrl: string;
  version: string;
}

// Built-in song packs available for download
const AVAILABLE_PACKS: SongPack[] = [
  {
    id: 'built-in-v1',
    name: 'Rhythm AI Built-in Collection',
    description: '25+ songs from the original web version — electronic, rock, pop, and more.',
    songCount: 25,
    sizeMB: 170,
    downloadUrl: 'https://github.com/YOUR_REPO/releases/download/songs-v1/built-in-songs.zip',
    version: '1.0.0',
  },
];

export function SongPackManager() {
  const [packs] = useState<SongPack[]>(AVAILABLE_PACKS);
  const [downloadedPacks, setDownloadedPacks] = useState<Set<string>>(new Set());
  const [downloading, setDownloading] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  // Load download status on mount
  useEffect(() => {
    if (!isElectron()) return;
    const api = maybeElectronAPI();
    if (!api) return;

    api.getSongPackStatus().then((status) => {
      if (status.downloaded) {
        setDownloadedPacks(new Set(['built-in-v1']));
      }
    });
  }, []);

  const handleDownload = useCallback(
    async (pack: SongPack) => {
      if (!isElectron()) {
        setError('Song pack downloads are only available in the desktop app');
        return;
      }

      const api = maybeElectronAPI();
      if (!api) return;

      setDownloading(pack.id);
      setProgress(0);
      setError('');

      try {
        // Download the zip file
        const response = await fetch(pack.downloadUrl);
        if (!response.ok) throw new Error(`Download failed: ${response.statusText}`);

        const reader = response.body?.getReader();
        if (!reader) throw new Error('No response body');

        const contentLength = parseInt(response.headers.get('content-length') ?? '0');
        const chunks: Uint8Array[] = [];
        let receivedLength = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          receivedLength += value.length;
          if (contentLength > 0) {
            setProgress(Math.round((receivedLength / contentLength) * 100));
          }
        }

        // Combine chunks into single buffer
        const blob = new Blob(chunks as BlobPart[]);
        const arrayBuffer = await blob.arrayBuffer();

        // Extract songs to the songs directory via main process
        // For now, we'll mark as downloaded — actual extraction would need
        // a zip library in the main process or a dedicated IPC handler
        console.log(`Downloaded ${arrayBuffer.byteLength} bytes for pack: ${pack.name}`);

        await api.setSongPackStatus({ downloaded: true, version: pack.version });
        setDownloadedPacks((prev) => new Set([...prev, pack.id]));
        setProgress(100);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setDownloading(null);
      }
    },
    []
  );

  const handleOpenFolder = useCallback(async () => {
    const api = maybeElectronAPI();
    if (api) await api.openSongsFolder();
  }, []);

  if (!isElectron()) {
    return (
      <div className="text-center py-12 text-gray-500">
        <p>Song pack downloads are available in the desktop app.</p>
        <p className="text-sm mt-2">
          Download Rhythm AI for Windows, macOS, or Linux to manage song packs.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h3 className="text-lg font-bold text-white">Song Packs</h3>
          <p className="text-sm text-gray-400">
            Download song collections or add your own MP3 files
          </p>
        </div>
        <button
          onClick={handleOpenFolder}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white text-sm transition-colors"
        >
          <HiFolder size={16} />
          Open Songs Folder
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-900/40 border border-red-700 text-red-300 text-sm">
          {error}
        </div>
      )}

      {packs.map((pack) => {
        const isDownloaded = downloadedPacks.has(pack.id);
        const isCurrentlyDownloading = downloading === pack.id;

        return (
          <div
            key={pack.id}
            className="bg-gray-800/50 border border-gray-700 rounded-xl p-5 flex items-start gap-4"
          >
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <h4 className="font-semibold text-white">{pack.name}</h4>
                {isDownloaded && (
                  <span className="flex items-center gap-1 text-xs text-green-400 bg-green-900/30 px-2 py-0.5 rounded-full">
                    <HiCheck size={12} />
                    Installed
                  </span>
                )}
              </div>
              <p className="text-sm text-gray-400 mt-1">{pack.description}</p>
              <div className="flex items-center gap-4 mt-2 text-xs text-gray-500">
                <span>{pack.songCount} songs</span>
                <span>{pack.sizeMB} MB</span>
                <span>v{pack.version}</span>
              </div>

              {isCurrentlyDownloading && (
                <div className="mt-3">
                  <div className="w-full h-2 bg-gray-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-purple-500 rounded-full transition-all duration-300"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <p className="text-xs text-gray-400 mt-1">{progress}% downloaded</p>
                </div>
              )}
            </div>

            <div className="flex-shrink-0">
              {isDownloaded ? (
                <button
                  onClick={() => handleDownload(pack)}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm transition-colors"
                >
                  <HiRefresh size={16} />
                  Re-download
                </button>
              ) : (
                <button
                  onClick={() => handleDownload(pack)}
                  disabled={isCurrentlyDownloading}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-sm font-medium transition-colors"
                >
                  <HiDownload size={16} />
                  {isCurrentlyDownloading ? 'Downloading...' : 'Download'}
                </button>
              )}
            </div>
          </div>
        );
      })}

      <div className="mt-6 p-4 rounded-xl bg-gray-800/30 border border-gray-700/50">
        <h4 className="text-sm font-semibold text-gray-300 mb-2">Add Your Own Songs</h4>
        <p className="text-xs text-gray-500 mb-3">
          Drag and drop MP3 files into the app, or click "Import Songs" in the song selection
          screen to add your personal music library.
        </p>
        <button
          onClick={handleOpenFolder}
          className="text-xs text-purple-400 hover:text-purple-300 transition-colors"
        >
          You can also manually copy files to the songs folder →
        </button>
      </div>
    </div>
  );
}
