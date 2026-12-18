#!/usr/bin/env python3
"""Generate crisp RGBA PNG icons for RedClipper using Python stdlib only."""
import math
import pathlib
import struct
import zlib


def write_png(path: pathlib.Path, size: int, pixels: bytearray) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = bytearray()
    stride = size * 4
    for y in range(size):
        raw.append(0)
        raw.extend(pixels[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)


def sdf_round_rect(px: float, py: float, cx: float, cy: float, hw: float, hh: float, r: float) -> float:
    dx = abs(px - cx) - (hw - r)
    dy = abs(py - cy) - (hh - r)
    qx = max(dx, 0.0)
    qy = max(dy, 0.0)
    return math.hypot(qx, qy) + min(max(dx, dy), 0.0) - r


def blend(dst: tuple[float, float, float, float], src: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    sr, sg, sb, sa = src
    dr, dg, db, da = dst
    out_a = sa + da * (1.0 - sa)
    if out_a <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    return (
        (sr * sa + dr * da * (1.0 - sa)) / out_a,
        (sg * sa + dg * da * (1.0 - sa)) / out_a,
        (sb * sa + db * da * (1.0 - sa)) / out_a,
        out_a,
    )


def render_icon(size: int) -> bytearray:
    buf = bytearray(size * size * 4)
    c = size / 2.0
    pad = size * 0.06
    hw = c - pad
    radius = size * 0.23
    aa = 1.0

    # Bookmark ribbon geometry in normalized [-1, 1] coords relative to half-width
    for y in range(size):
        for x in range(size):
            px = x + 0.5
            py = y + 0.5
            d_bg = sdf_round_rect(px, py, c, c, hw, hw, radius)
            a_bg = max(0.0, min(1.0, 0.5 - d_bg / aa))
            # Subtle vertical richness from #EF3D56 to #D92640
            t = max(0.0, min(1.0, py / size))
            r_bg = (239 * (1 - t) + 217 * t) / 255.0
            g_bg = (61 * (1 - t) + 38 * t) / 255.0
            b_bg = (86 * (1 - t) + 64 * t) / 255.0
            col = (r_bg, g_bg, b_bg, a_bg)

            # Inner crisp bookmark glyph (scaled to icon)
            nx = (px - c) / hw
            ny = (py - c) / hw
            # Main bookmark body: x in [-0.36, 0.36], y in [-0.50, 0.52], bottom notch y > 0.22 + 0.30*(1 - |x|/0.36)
            d_box = sdf_round_rect(nx, ny, 0.0, 0.01, 0.34, 0.50, 0.10)
            # Bottom triangle cutout (inverted V)
            notch_line = 0.50 - 0.30 * max(0.0, 1.0 - abs(nx) / 0.34)
            d_notch = notch_line - ny  # > 0 inside cutout
            # Combine bookmark minus notch
            d_mark = max(d_box, d_notch)
            # Small spark/plus cut or clean horizontal accent bar inside top of bookmark
            d_bar = sdf_round_rect(nx, ny, 0.0, -0.20, 0.15, 0.045, 0.03)
            # Keep solid bookmark + subtle inner cutout bar for crisp visual identity at 16-128px
            d_final = max(d_mark, -d_bar)
            a_mark = max(0.0, min(1.0, 0.5 - (d_final * hw) / aa))
            if a_mark > 0.0 and a_bg > 0.0:
                col = blend(col, (1.0, 1.0, 1.0, a_mark * 0.98 * a_bg))

            idx = (y * size + x) * 4
            buf[idx] = int(round(max(0.0, min(1.0, col[0])) * 255))
            buf[idx + 1] = int(round(max(0.0, min(1.0, col[1])) * 255))
            buf[idx + 2] = int(round(max(0.0, min(1.0, col[2])) * 255))
            buf[idx + 3] = int(round(max(0.0, min(1.0, col[3])) * 255))
    return buf


def main() -> None:
    out_dir = pathlib.Path(__file__).resolve().parents[1] / "static" / "icons"
    for sz in (16, 32, 48, 128):
        write_png(out_dir / f"icon-{sz}.png", sz, render_icon(sz))
    print(f"Generated icons in {out_dir}")


if __name__ == "__main__":
    main()
