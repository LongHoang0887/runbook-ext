"""Render Runbook extension icons to PNG using only the stdlib.

Each size is drawn directly (not downscaled from one master) so the 16px toolbar
icon can use a simplified composition — the usual practice for icon sets.
"""
import zlib, struct, math, sys

# ---------- PNG encoding ----------

def write_png(path, w, h, px):
    """px: bytearray of RGBA rows, len == w*h*4"""
    raw = bytearray()
    for y in range(h):
        raw.append(0)                      # filter type 0
        raw += px[y * w * 4:(y + 1) * w * 4]

    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(bytes(raw), 9))
           + chunk(b'IEND', b''))
    open(path, 'wb').write(png)


# ---------- shape predicates (unit square 0..1) ----------

def rounded_rect(x0, y0, x1, y1, r):
    def f(px, py):
        cx = min(max(px, x0 + r), x1 - r)
        cy = min(max(py, y0 + r), y1 - r)
        if x0 + r <= px <= x1 - r or y0 + r <= py <= y1 - r:
            return x0 <= px <= x1 and y0 <= py <= y1
        return (px - cx) ** 2 + (py - cy) ** 2 <= r * r
    return f


def triangle(p1, p2, p3):
    def sign(a, b, c):
        return (a[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (a[1] - c[1])
    def f(px, py):
        p = (px, py)
        d1, d2, d3 = sign(p, p1, p2), sign(p, p2, p3), sign(p, p3, p1)
        neg = d1 < 0 or d2 < 0 or d3 < 0
        pos = d1 > 0 or d2 > 0 or d3 > 0
        return not (neg and pos)
    return f


def capsule(x0, x1, cy, th):
    return rounded_rect(x0, cy - th / 2, x1, cy + th / 2, th / 2)


def chevron(cx, cy, w, h, th):
    """A '>' stroke, built from two thick segments."""
    def seg(ax, ay, bx, by):
        def f(px, py):
            dx, dy = bx - ax, by - ay
            L2 = dx * dx + dy * dy
            t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
            qx, qy = ax + t * dx, ay + t * dy
            return (px - qx) ** 2 + (py - qy) ** 2 <= (th / 2) ** 2
        return f
    top = seg(cx - w / 2, cy - h / 2, cx + w / 2, cy)
    bot = seg(cx - w / 2, cy + h / 2, cx + w / 2, cy)
    return lambda px, py: top(px, py) or bot(px, py)


# ---------- concepts: size -> list of (predicate, rgba) ----------

BLUE  = (0x2F, 0x6F, 0xDB, 255)
WHITE = (0xFF, 0xFF, 0xFF, 255)
TILE  = rounded_rect(0.02, 0.02, 0.98, 0.98, 0.22)


def concept_a(size):
    """Skip-forward: triangle + bar. Identical at every size."""
    return [
        (TILE, BLUE),
        (triangle((0.28, 0.24), (0.28, 0.76), (0.63, 0.50)), WHITE),
        (rounded_rect(0.66, 0.24, 0.76, 0.76, 0.05), WHITE),
    ]


def concept_b(size):
    """Steps + play. Only 16px drops the bars — below ~2px they smear together."""
    if size <= 16:
        return [
            (TILE, BLUE),
            (triangle((0.32, 0.22), (0.32, 0.78), (0.74, 0.50)), WHITE),
        ]
    th = 0.095 if size <= 48 else 0.085
    return [
        (TILE, BLUE),
        (capsule(0.18, 0.47, 0.28, th), WHITE),
        (capsule(0.18, 0.47, 0.50, th), WHITE),
        (capsule(0.18, 0.47, 0.72, th), WHITE),
        (triangle((0.57, 0.28), (0.57, 0.72), (0.84, 0.50)), WHITE),
    ]


def concept_c(size):
    """Double chevron — forward motion through steps."""
    th = 0.16 if size <= 32 else 0.13
    return [
        (TILE, BLUE),
        (chevron(0.40, 0.50, 0.24, 0.44, th), WHITE),
        (chevron(0.66, 0.50, 0.24, 0.44, th), WHITE),
    ]


CONCEPTS = {'a': concept_a, 'b': concept_b, 'c': concept_c}


# ---------- rasteriser ----------

def render(concept, size):
    ss = 4 if size >= 96 else 8           # supersample factor
    layers = CONCEPTS[concept](size)
    px = bytearray(size * size * 4)
    inv = 1.0 / (ss * ss)
    for y in range(size):
        for x in range(size):
            r = g = b = a = 0.0
            for pred, col in layers:
                cov = 0
                for sy in range(ss):
                    py = (y + (sy + 0.5) / ss) / size
                    for sx in range(ss):
                        pxn = (x + (sx + 0.5) / ss) / size
                        if pred(pxn, py):
                            cov += 1
                if not cov:
                    continue
                ca = cov * inv * (col[3] / 255.0)
                r = col[0] * ca + r * (1 - ca)     # source-over
                g = col[1] * ca + g * (1 - ca)
                b = col[2] * ca + b * (1 - ca)
                a = ca + a * (1 - ca)
            i = (y * size + x) * 4
            px[i] = int(r + 0.5); px[i+1] = int(g + 0.5)
            px[i+2] = int(b + 0.5); px[i+3] = int(a * 255 + 0.5)
    return px


# ---------- contact sheet ----------

def blit(dst, dw, src, sw, sh, ox, oy, scale=1):
    for y in range(sh * scale):
        for x in range(sw * scale):
            si = ((y // scale) * sw + (x // scale)) * 4
            sa = src[si + 3] / 255.0
            if sa == 0:
                continue
            if not (0 <= ox + x < dw):
                continue
            di = ((oy + y) * dw + ox + x) * 4
            for k in range(3):
                dst[di + k] = int(src[si + k] * sa + dst[di + k] * (1 - sa) + 0.5)
            dst[di + 3] = 255


def contact_sheet(path):
    PANEL, W = 420, 840
    H = 3 * 170 + 20
    sheet = bytearray()
    for y in range(H):
        for x in range(W):
            v = 0x22 if x >= PANEL else 0xF2      # light left, dark right
            sheet += bytes((v, v, v, 255))
    # cache renders so each size is rasterised once, not twice per panel
    for row, name in enumerate(['a', 'b', 'c']):
        oy = 20 + row * 170
        imgs = {s: render(name, s) for s in (128, 48, 32, 16)}
        for ox0 in (24, PANEL + 24):
            x = ox0
            blit(sheet, W, imgs[128], 128, 128, x, oy);          x += 128 + 20
            blit(sheet, W, imgs[48], 48, 48, x, oy + 40);        x += 48 + 16
            blit(sheet, W, imgs[32], 32, 32, x, oy + 48);        x += 32 + 16
            blit(sheet, W, imgs[16], 16, 16, x, oy + 56);        x += 16 + 20
            blit(sheet, W, imgs[16], 16, 16, x, oy + 24, scale=5)
    write_png(path, W, H, sheet)


if __name__ == '__main__':
    if sys.argv[1] == 'sheet':
        contact_sheet(sys.argv[2])
    else:
        concept, outdir = sys.argv[1], sys.argv[2]
        for s in (16, 32, 48, 128):
            write_png(f'{outdir}/icon{s}.png', s, s, render(concept, s))
            print(f'  icon{s}.png')
