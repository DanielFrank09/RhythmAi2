import { BrowserWindow, ipcMain } from 'electron';
import { autoUpdater } from 'electron-updater';
import log from 'electron-log';

autoUpdater.logger = log;
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;

export function setupAutoUpdater(mainWindow: BrowserWindow) {
  // Check for updates on startup
  autoUpdater.checkForUpdatesAndNotify().catch((err) => {
    log.error('Auto-update check failed:', err);
  });

  // Periodically check (every 4 hours)
  setInterval(
    () => {
      autoUpdater.checkForUpdatesAndNotify().catch((err) => {
        log.error('Periodic auto-update check failed:', err);
      });
    },
    4 * 60 * 60 * 1000,
  );

  // Forward events to renderer
  autoUpdater.on('update-available', (info) => {
    log.info('Update available:', info.version);
    mainWindow.webContents.send('update-available', { version: info.version });
  });

  autoUpdater.on('download-progress', (progress) => {
    mainWindow.webContents.send('download-progress', { percent: progress.percent });
  });

  autoUpdater.on('update-downloaded', (info) => {
    log.info('Update downloaded:', info.version);
    mainWindow.webContents.send('update-downloaded', { version: info.version });
  });

  autoUpdater.on('error', (err) => {
    log.error('Auto-updater error:', err);
  });

  // Listen for manual install request from renderer
  ipcMain.on('install-update', () => {
    autoUpdater.quitAndInstall(false, true);
  });
}
