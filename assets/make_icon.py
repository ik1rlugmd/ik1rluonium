from PIL import Image, ImageDraw
import math, os

OUT = os.path.join(os.path.dirname(__file__), "icon.ico")
S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# rounded dark background
d.rounded_rectangle((0, 0, S-1, S-1), radius=110, fill=(18, 18, 22, 255))
# subtle gradient overlay
for y in range(S):
    a = int(30 * (1 - y / S))
    d.line((0, y, S, y), fill=(139, 92, 246, a))

cx, cy = S // 2, S // 2
r = 155
# outer violet ring
d.ellipse((cx-r, cy-r, cx+r, cy+r), outline=(167, 139, 250, 255), width=18)
# planet ellipse
d.ellipse((cx-56, cy-r, cx+56, cy+r), outline=(139, 92, 246, 255), width=12)
# equator line
d.line((cx-r-12, cy, cx+r+12, cy), fill=(139, 92, 246, 255), width=12)
# core
d.ellipse((cx-26, cy-26, cx+26, cy+26), fill=(167, 139, 250, 255))
# spark
d.ellipse((cx+95, cy-95, cx+115, cy-75), fill=(255, 255, 255, 230))

img.save(OUT, sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
print(OUT)
