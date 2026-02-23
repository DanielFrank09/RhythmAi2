/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.rhythmai.app',
  productName: 'Rhythm AI',
  copyright: 'Copyright © 2026 Rhythm AI',

  directories: {
    buildResources: 'build-resources',
    output: 'release',
  },

  files: [
    'dist/**/*',
    'dist-electron/**/*',
    '!node_modules/**/*',
    // Include only production node_modules if needed
  ],

  // Unpack large music files from ASAR so they can be streamed without
  // decompressing the whole archive first
  asarUnpack: [
    'dist/music/**/*',
  ],

  // Assets not bundled by Vite that need to be in the asar
  extraResources: [
    {
      from: 'public/images',
      to: 'images',
      filter: ['**/*'],
    },
  ],

  // ── Windows ─────────────────────────────────────────────
  win: {
    target: [
      {
        target: 'nsis',
        arch: ['x64'],
      },
    ],
    icon: 'build-resources/icon.ico',
    artifactName: '${productName}-Setup-${version}.${ext}',
  },

  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    perMachine: false,
    deleteAppDataOnUninstall: false,
    installerIcon: 'build-resources/icon.ico',
    uninstallerIcon: 'build-resources/icon.ico',
    installerHeaderIcon: 'build-resources/icon.ico',
    shortcutName: 'Rhythm AI',
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
  },

  // ── macOS ───────────────────────────────────────────────
  mac: {
    target: [
      {
        target: 'dmg',
        arch: ['x64', 'arm64'],
      },
    ],
    icon: 'build-resources/icon.icns',
    category: 'public.app-category.games',
    artifactName: '${productName}-${version}-${arch}.${ext}',
    hardenedRuntime: true,
    gatekeeperAssess: false,
  },

  dmg: {
    artifactName: '${productName}-${version}-${arch}.${ext}',
  },

  // ── Linux ───────────────────────────────────────────────
  linux: {
    target: [
      {
        target: 'AppImage',
        arch: ['x64'],
      },
    ],
    icon: 'build-resources/icon.png',
    category: 'Game',
    artifactName: '${productName}-${version}.${ext}',
  },

  // ── Auto-update (GitHub Releases) ──────────────────────
  publish: {
    provider: 'github',
    owner: 'danielfrankin85-blip',
    repo: 'RhythmAi',
    releaseType: 'release',
  },

  // ── File associations ──────────────────────────────────
  fileAssociations: [
    {
      ext: 'mp3',
      name: 'MP3 Audio',
      description: 'Open with Rhythm AI',
      role: 'Viewer',
    },
  ],
};



