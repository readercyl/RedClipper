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
    pad = size * 0.055
    hw = c - pad
    radius = size * 0.24
    aa = 0.42 if size <= 32 else 0.85
    sub = 6 if size <= 32 else 4
    inv_sub2 = 1.0 / (sub * sub)

    bw = 0.33
    bh = 0.49
    notch_y = 0.16
    slope = (bh - notch_y) / bw
    norm_v = math.hypot(1.0, slope)
    plus_arm = 0.165
    plus_thick = 0.058 if size <= 32 else 0.050
    plus_r = plus_thick * 0.45

    for y in range(size):
        for x in range(size):
            r_acc = g_acc = b_acc = a_acc = 0.0
            for sy in range(sub):
                py = y + (sy + 0.5) / sub
                ny = (py - c) / hw
                t = max(0.0, min(1.0, (py + (x + 0.5) * 0.25) / (size * 1.25)))
                r_bg = (255 * (1.0 - t) + 220 * t) / 255.0
                g_bg = (52 * (1.0 - t) + 28 * t) / 255.0
                b_bg = (84 * (1.0 - t) + 60 * t) / 255.0
                for sx in range(sub):
                    px = x + (sx + 0.5) / sub
                    nx = (px - c) / hw

                    d_bg = sdf_round_rect(px, py, c, c, hw, hw, radius)
                    a_bg = max(0.0, min(1.0, 0.5 - d_bg / aa))
                    col = (r_bg, g_bg, b_bg, a_bg)

                    d_box = sdf_round_rect(nx, ny, 0.0, 0.0, bw, bh, 0.095)
                    v_y = notch_y + slope * abs(nx)
                    d_above_v = (ny - v_y) / norm_v
                    d_mark = max(d_box, d_above_v)

                    d_h = sdf_round_rect(nx, ny, 0.0, -0.11, plus_arm, plus_thick, plus_r)
                    d_v = sdf_round_rect(nx, ny, 0.0, -0.11, plus_thick, plus_arm, plus_r)
                    d_plus = min(d_h, d_v)
                    d_final = max(d_mark, -d_plus)

                    a_mark = max(0.0, min(1.0, 0.5 - (d_final * hw) / aa))
                    if a_mark > 0.0 and a_bg > 0.0:
                        col = blend(col, (1.0, 1.0, 1.0, a_mark * 0.995 * a_bg))

                    a_acc += col[3]
                    r_acc += col[0] * col[3]
                    g_acc += col[1] * col[3]
                    b_acc += col[2] * col[3]

            out_a = a_acc * inv_sub2
            idx = (y * size + x) * 4
            if out_a > 1e-6:
                buf[idx] = int(round(max(0.0, min(1.0, (r_acc * inv_sub2) / out_a)) * 255))
                buf[idx + 1] = int(round(max(0.0, min(1.0, (g_acc * inv_sub2) / out_a)) * 255))
                buf[idx + 2] = int(round(max(0.0, min(1.0, (b_acc * inv_sub2) / out_a)) * 255))
                buf[idx + 3] = int(round(max(0.0, min(1.0, out_a)) * 255))
            else:
                buf[idx] = buf[idx + 1] = buf[idx + 2] = buf[idx + 3] = 0
    return buf


def main() -> None:
    out_dir = pathlib.Path(__file__).resolve().parents[1] / "static" / "icons"
    for sz in (16, 32, 48, 128):
        write_png(out_dir / f"icon-{sz}.png", sz, render_icon(sz))
    print(f"Generated icons in {out_dir}")


if __name__ == "__main__":
    main()
