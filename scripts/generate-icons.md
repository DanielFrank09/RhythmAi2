# Generating App Icons for Electron Builder

Electron Builder expects platform-specific icon files:

| Platform | Format | Min Size | Path (default) |
|----------|--------|----------|----------------|
| macOS | `.icns` | 512 × 512 | `build/icon.icns` |
| Windows | `.ico` | 256 × 256 | `build/icon.ico` |
| Linux | `.png` | 512 × 512 | `build/icon.png` |

## Prerequisites

```bash
npm install --save-dev electron-icon-builder
```

## From a source PNG

Place a **1024 × 1024** (or larger) square PNG at:

```
build/icon.png
```

Then run:

```bash
npx electron-icon-builder --input=build/icon.png --output=build
```

This creates:

```
build/
  icons/
    mac/icon.icns
    win/icon.ico
    png/16x16.png
    png/24x24.png
    png/32x32.png
    png/48x48.png
    png/64x64.png
    png/128x128.png
    png/256x256.png
    png/512x512.png
    png/1024x1024.png
```

## Wiring into electron-builder

In `electron-builder.config.cjs`, the icon paths are already set:

```js
mac: {
  icon: 'build/icons/mac/icon.icns',
},
win: {
  icon: 'build/icons/win/icon.ico',
},
linux: {
  icon: 'build/icons/png/512x512.png',
},
```

If your config uses `build/icon.png` / `build/icon.icns` / `build/icon.ico`
directly, copy the generated files to those paths instead.

## Generating from scratch with Python (Pillow)

If you don't have a source PNG yet:

```python
from PIL import Image, ImageDraw, ImageFont

size = 1024
img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)

# Dark circle background
draw.ellipse([40, 40, size - 40, size - 40], fill='#0b0f14')

# Accent ring
draw.ellipse([60, 60, size - 60, size - 60], outline='#38bdf8', width=12)

# Music note emoji (needs a font that supports emoji)
try:
    font = ImageFont.truetype('seguiemj.ttf', 400)  # Windows
except OSError:
    font = ImageFont.load_default()

draw.text((size // 2, size // 2), '🎵', font=font, anchor='mm', fill='white')

img.save('build/icon.png')
```

Then run the `electron-icon-builder` command above.

## npm script (optional)

Add to `package.json`:

```json
{
  "scripts": {
    "icons": "electron-icon-builder --input=build/icon.png --output=build"
  }
}
```
