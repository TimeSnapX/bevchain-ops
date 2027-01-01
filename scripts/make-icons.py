"""Generate BevChain Ops PWA icons (truck + GPS geofence ring) with Pillow."""
from PIL import Image, ImageDraw
import os

BG = (15, 20, 16, 255)
AMBER = (242, 182, 50, 255)
GREEN = (76, 195, 138, 255)
SURFACE = (23, 30, 24, 255)

def draw_icon(size: int, maskable: bool, rounded: bool) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded and not maskable:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=BG)
    else:
        d.rectangle([0, 0, s, s], fill=BG)

    inset = 0.2 if maskable else 0.12
    x0, y0 = s * inset, s * inset
    w = s * (1 - 2 * inset)
    lw = max(3, int(w * 0.055))

    def p(fx, fy):
        return (x0 + fx * w, y0 + fy * w)

    # Outer geofence ring (subtle green)
    ring_pad = w * 0.04
    d.ellipse([x0 + ring_pad, y0 + ring_pad, x0 + w - ring_pad, y0 + w - ring_pad], outline=GREEN, width=max(2, int(lw * 0.65)))

    # Truck trailer + cab
    d.rounded_rectangle([p(0.14, 0.36), p(0.60, 0.68)], radius=int(w * 0.04), outline=AMBER, width=lw, fill=SURFACE)
    d.polygon([p(0.60, 0.46), p(0.76, 0.46), p(0.88, 0.58), p(0.88, 0.68), p(0.60, 0.68)], outline=AMBER, fill=SURFACE)
    d.line([p(0.60, 0.46), p(0.76, 0.46), p(0.88, 0.58), p(0.88, 0.68), p(0.60, 0.68)], fill=AMBER, width=lw, joint="curve")

    # Wheels
    for cx in (0.28, 0.48, 0.76):
        r = w * 0.068
        c = p(cx, 0.71)
        d.ellipse([c[0] - r, c[1] - r, c[0] + r, c[1] + r], fill=BG, outline=AMBER, width=lw)

    # GPS pin above trailer
    pin_c = p(0.37, 0.24)
    pr = w * 0.075
    d.ellipse([pin_c[0] - pr, pin_c[1] - pr, pin_c[0] + pr, pin_c[1] + pr], fill=GREEN)
    d.ellipse([pin_c[0] - pr * 0.38, pin_c[1] - pr * 0.38, pin_c[0] + pr * 0.38, pin_c[1] + pr * 0.38], fill=BG)

    return img.resize((size, size), Image.Resampling.LANCZOS)

os.makedirs("public", exist_ok=True)
draw_icon(192, False, True).save("public/icon-192.png")
draw_icon(512, False, True).save("public/icon-512.png")
draw_icon(512, True, False).save("public/icon-maskable-512.png")
draw_icon(180, False, False).save("public/apple-touch-icon.png")
print("Generated icons successfully")
