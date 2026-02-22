This directory contains build resources for electron-builder:

Required files:
- icon.ico    (Windows app icon, 256x256 minimum)
- icon.icns   (macOS app icon)
- icon.png    (Linux app icon, 512x512 recommended)

To generate icons:
1. Start with a 1024x1024 PNG
2. Use https://www.electron.build/icons or `electron-icon-maker` npm package
3. Place the generated files in this directory

Optional:
- background.png  (macOS DMG background)
- installer.nsh   (Custom NSIS installer script)
