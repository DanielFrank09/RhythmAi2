"""
Generates app icon: white globe with teal music notes on dark gray background.
Outputs: build-resources/icon.ico, public/favicon.ico, public/icon.png
"""
from PIL import Image, ImageDraw
import math, os

SIZE = 512
CX, CY = SIZE // 2, SIZE // 2
BG = (74, 79, 84, 255)
GLOBE = (255, 255, 255, 255)
NOTE = (82, 185, 197, 255)
GLOB_R = 130

os.makedirs("build-resources", exist_ok=True)

def draw_globe(draw, cx, cy, r, color, lw):
    """Draw globe with outer circle, latitude lines, and meridian curves."""
    # Outer circle
    draw.ellipse([cx-r, cy-r, cx+r, cy+r], outline=color, width=lw)

    # Latitude lines (horizontal ellipses)
    for frac in [-0.55, 0.0, 0.55]:
        y = cy + int(frac * r)
        half_w = int(r * math.sqrt(max(0, 1 - frac**2)))
        h = max(int(half_w * 0.12), 4)
        if half_w > lw * 2:
            draw.arc([cx - half_w, y - h, cx + half_w, y + h],
                     start=0, end=360, fill=color, width=lw)

    # Meridian lines (vertical ellipses) — 2 curved vertical lines
    for frac in [0.5]:
        half_w = int(r * frac)
        draw.arc([cx - half_w, cy - r, cx + half_w, cy + r],
                 start=0, end=360, fill=color, width=lw)

def draw_note(draw, x, y, size, color, angle=0):
    """Draw a simple eighth note (filled oval head + stem + flag)."""
    # Head: small filled ellipse
    hx, hy = int(size * 0.55), int(size * 0.38)
    # Rotate the note by angle
    rad = math.radians(angle)
    cos_a, sin_a = math.cos(rad), math.sin(rad)

    def rot(ox, oy):
        return int(x + ox * cos_a - oy * sin_a), int(y + ox * sin_a + oy * cos_a)

    # Head
    head_cx, head_cy = rot(0, size * 0.3)
    draw.ellipse([head_cx - hx, head_cy - hy, head_cx + hx, head_cy + hy], fill=color)

    # Stem
    stem_top = rot(hx * 0.6, -size * 0.55)
    stem_bot = rot(hx * 0.6, size * 0.35)
    stem_w = max(int(size * 0.12), 2)
    draw.line([stem_bot, stem_top], fill=color, width=stem_w)

    # Flag (curved stroke from stem top)
    flag_w = max(int(size * 0.08), 2)
    for t in range(8):
        tx = t / 7
        fx = hx * 0.6 + tx * size * 0.45
        fy = -size * 0.55 + tx * size * 0.3 + (tx**2) * size * 0.15
        px, py = rot(fx, fy)
        draw.ellipse([px - flag_w, py - flag_w, px + flag_w, py + flag_w], fill=color)

def create_icon(size):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    scale = size / SIZE
    cx = cy = size // 2
    r = int(GLOB_R * scale)
    lw = max(int(5 * scale), 1)

    # Rounded square background
    pad = int(size * 0.03)
    corner = int(size * 0.18)
    draw.rounded_rectangle([pad, pad, size - pad, size - pad],
                            radius=corner, fill=BG)

    # Globe
    draw_globe(draw, cx, cy, r, GLOBE, lw)

    # Arc of music notes (curved around top-right of globe)
    # Notes travel along an arc from roughly 7 o'clock to 1 o'clock
    arc_r = r + int(38 * scale)
    note_sizes = [int(s * scale) for s in [28, 24, 26, 22, 26, 24, 28]]
    angles_deg = [220, 250, 280, 310, 340, 10, 40]  # positions around globe
    for i, (ang, ns) in enumerate(zip(angles_deg, note_sizes)):
        rad = math.radians(ang - 90)
        nx = cx + int(arc_r * math.cos(rad))
        ny = cy + int(arc_r * math.sin(rad))
        # Slight tangent tilt so notes follow the arc
        tilt = ang - 90 + 90
        draw_note(draw, nx, ny, ns, NOTE, angle=tilt)

    return img

# --- Generate at multiple resolutions for .ico ---
sizes = [16, 32, 48, 64, 128, 256]
images = [create_icon(s) for s in sizes]

# Save .ico (multi-resolution)
ico_path = os.path.join("build-resources", "icon.ico")
images[0].save(ico_path, format="ICO",
               sizes=[(s, s) for s in sizes],
               append_images=images[1:])
print(f"Saved {ico_path}")

# Save public favicon.ico
fav_path = os.path.join("public", "favicon.ico")
images[0].save(fav_path, format="ICO",
               sizes=[(s, s) for s in sizes],
               append_images=images[1:])
print(f"Saved {fav_path}")

# Save large PNG for web/og image
png_512 = create_icon(512)
png_path = os.path.join("public", "icon.png")
png_512.save(png_path, format="PNG")
print(f"Saved {png_path}")

print("Done! Icon generated successfully.")
