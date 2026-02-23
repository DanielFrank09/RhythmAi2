import { BrowserWindow, ipcMain } from 'electron';

/**
 * Sets up auto-updater using electron-updater.
 * Uses dynamic import so the app still launches even if the module
 * is unavailable (e.g. unsigned / dev builds).
 */
export async function setupAutoUpdater(mainWindow: BrowserWindow) {
  try {
    // Dynamic import avoids ESM/CJS named-export crash
    const eu: any = await import('electron-updater');
    const autoUpdater = eu.autoUpdater ?? eu.default?.autoUpdater ?? eu.default;

    if (!autoUpdater || typeof autoUpdater.checkForUpdatesAndNotify !== 'function') {
      console.log('[Rhythm AI] autoUpdater export not resolved, skipping');
      return;
    }

    let log: any = console;
    try {
      const logMod: any = await import('electron-log');
      log = logMod.default ?? logMod;
    } catch { /* electron-log optional */ }

    autoUpdater.logger = log;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.checkForUpdatesAndNotify().catch((err: any) => {
      log.error('Auto-update check failed:', err);
    });

    setInterval(() => {
      autoUpdater.checkForUpdatesAndNotify().catch((err: any) => {
        log.error('Periodic auto-update check failed:', err);
      });
    }, 4 * 60 * 60 * 1000);

    autoUpdater.on('update-available', (info: any) => {
      log.info('Update available:', info.version);
      mainWindow.webContents.send('update-available', { version: info.version });
    });

    autoUpdater.on('download-progress', (progress: any) => {
      mainWindow.webContents.send('download-progress', { percent: progress.percent });
    });

    autoUpdater.on('update-downloaded', (info: any) => {
      log.info('Update downloaded:', info.version);
      mainWindow.webContents.send('update-downloaded', { version: info.version });
    });

    autoUpdater.on('error', (err: any) => {
      log.error('Auto-updater error:', err);
    });

    ipcMain.on('install-update', () => {
      autoUpdater.quitAndInstall(false, true);
    });

    log.info('[Rhythm AI] Auto-updater initialised');
  } catch (err) {
    console.log('[Rhythm AI] Auto-updater not available:', (err as Error).message);
  }
}
