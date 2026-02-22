import { useState, useEffect } from 'react';
import { isElectron, maybeElectronAPI } from '../utils/platform';
import { HiDownload, HiX } from 'react-icons/hi';

export function UpdateNotification() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);
  const [version, setVersion] = useState('');
  const [progress, setProgress] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!isElectron()) return;
    const api = maybeElectronAPI();
    if (!api) return;

    const unsub1 = api.onUpdateAvailable((info: { version: string }) => {
      setUpdateAvailable(true);
      setVersion(info.version);
    });

    const unsub2 = api.onDownloadProgress((p: { percent: number }) => {
      setProgress(Math.round(p.percent));
    });

    const unsub3 = api.onUpdateDownloaded((info: { version: string }) => {
      setUpdateReady(true);
      setVersion(info.version);
    });

    return () => {
      unsub1();
      unsub2();
      unsub3();
    };
  }, []);

  if (!updateAvailable || dismissed) return null;

  return (
    <div className="fixed top-4 right-4 z-[100] max-w-sm">
      <div className="bg-gray-900 border border-purple-600/50 rounded-xl p-4 shadow-2xl shadow-purple-900/20">
        <div className="flex items-start gap-3">
          <div className="flex-shrink-0 w-8 h-8 rounded-full bg-purple-600/20 flex items-center justify-center">
            <HiDownload className="w-4 h-4 text-purple-400" />
          </div>
          <div className="flex-1">
            <h4 className="text-sm font-semibold text-white">
              {updateReady ? 'Update Ready' : 'Update Available'}
            </h4>
            <p className="text-xs text-gray-400 mt-0.5">
              {updateReady
                ? `Version ${version} is ready to install. Restart to apply.`
                : `Version ${version} is downloading... ${progress}%`}
            </p>

            {!updateReady && progress > 0 && (
              <div className="mt-2 w-full h-1.5 bg-gray-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-purple-500 rounded-full transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            )}

            {updateReady && (
              <button
                onClick={() => {
                  const api = maybeElectronAPI();
                  if (api) api.installUpdate();
                }}
                className="mt-2 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium transition-colors"
              >
                Restart & Update
              </button>
            )}
          </div>
          <button
            onClick={() => setDismissed(true)}
            className="flex-shrink-0 text-gray-500 hover:text-white"
          >
            <HiX size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
