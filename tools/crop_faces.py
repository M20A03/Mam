"""
Prepare faculty photos for the grid game.

For every photo: find the face, keep a generous amount of background, and place the
face at a different grid intersection, so it is NOT always in the centre tiles and each
tile shows only part of the face.

Usage:  python tools/crop_faces.py <input_folder> <output_folder> <haarcascade_frontalface_default.xml> [grid]
Manual face positions for photos where detection fails can be given in MANUAL below
(face centre x, face centre y, face width, in original-image pixels).
"""
import glob, os, sys, hashlib
import cv2, numpy as np
from PIL import Image, ImageOps, ImageFilter

MANUAL = {
    'ancy': (522, 490, 110),
    'reena': (699, 443, 85),
    'liji': (740, 403, 88),
    'dr chippy mohan': (600, 470, 520),
}
FACE_FRACTION = 0.40      # face width as a share of the final square (smaller = harder)
OUT = 750                 # final size in pixels (divisible by 5 and 6 → 150 / 125 px tiles)

def main(src, out, cascade, grid=5):
    casc = cv2.CascadeClassifier(cascade)
    os.makedirs(out, exist_ok=True)
    for f in sorted(glob.glob(os.path.join(src, '*'))):
        try:
            im = ImageOps.exif_transpose(Image.open(f)).convert('RGB')
        except Exception:
            continue
        name = os.path.splitext(os.path.basename(f))[0]
        W, H = im.size
        key = name.lower()
        if key in MANUAL:
            fx, fy, fw = MANUAL[key]
        else:
            g = cv2.cvtColor(np.array(im), cv2.COLOR_RGB2GRAY)
            faces = casc.detectMultiScale(g, 1.08, 6, minSize=(max(20, W // 60),) * 2)
            if len(faces) == 0:
                print('NO FACE FOUND, centre-cropping:', name); fx, fy, fw = W / 2, H / 3, W / 4
            else:
                x, y, w, h = max(faces, key=lambda r: r[2] * r[3]); fx, fy, fw = x + w / 2, y + h / 2, w
        side = min(fw / FACE_FRACTION, W, H)
        # candidate face positions = grid intersections (so the face is split across tiles)
        cands = [(i / grid, j / grid) for i in range(1, grid) for j in range(1, grid) if 0.3 <= j / grid <= 0.65]
        feasible = []
        for u, v in cands:
            l, t = fx - u * side, fy - v * side
            if l >= 0 and t >= 0 and l + side <= W and t + side <= H:
                feasible.append((abs(u - 0.5) + abs(v - 0.5), u, v, l, t))
        h = int(hashlib.md5(name.encode()).hexdigest(), 16)
        if feasible:
            feasible.sort(reverse=True)                # prefer off-centre positions
            pick = feasible[h % max(1, min(4, len(feasible)))]
            _, u, v, l, t = pick
        else:                                          # photo too tight: keep as much as possible
            l = min(max(fx - side / 2, 0), W - side); t = min(max(fy - side * 0.45, 0), H - side)
            u, v = (fx - l) / side, (fy - t) / side
        c = im.crop((int(l), int(t), int(l + side), int(t + side))).resize((OUT, OUT), Image.LANCZOS)
        if side < OUT:
            c = c.filter(ImageFilter.UnsharpMask(2, 60, 2))
        c.save(os.path.join(out, name + '.jpg'), quality=90)
        print(f'{name:24s} face at ({u:.2f}, {v:.2f}) of the square, face = {fw / side:.0%} of width')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 5)
