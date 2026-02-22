/** Detect if the app is running inside Electron */
export function isElectron(): boolean {
  return typeof window !== 'undefined' && !!window.electronAPI;
}

/** Get the Electron API (throws if not in Electron) */
export function getElectronAPI() {
  if (!window.electronAPI) {
    throw new Error('Not running in Electron');
  }
  return window.electronAPI;
}

/** Safe check — returns the API or null */
export function maybeElectronAPI() {
  return window.electronAPI ?? null;
}
