#!/usr/bin/env python3
"""
Extracts official Murphy Games UI sprites and the 32x32 16-color NDS banner icon (icon.bmp)
from the 2304x1728 Murphy Games UI Asset Sheet into NDS RGB15 (ARGB1555) C arrays.

Key quality guarantees:
  1. Exact measured bounding boxes inside each card frame (zero frame-border bleed).
  2. Full-resolution background removal to RGBA *before* aspect-preserving downscaling,
     so dark interior pixels (microSD, cartridge, gamepad, controller) are never eaten
     and background color never bleeds into sprite edges.
  3. Spec-compliant 32x32 4bpp uncompressed Windows BMP (icon.bmp) with palette index 0
     exclusively reserved for the 4 transparent outer rounded corners (matching ndstool -b).
"""

import os
import struct
import subprocess
import sys
import tempfile


def load_sheet_rgb(src_path: str) -> tuple[int, int, bytes]:
    ppm = subprocess.check_output(["convert", src_path, "-depth", "8", "ppm:-"])
    i = 0
    tokens = []
    while len(tokens) < 4:
        while i < len(ppm) and ppm[i] in b" \t\r\n":
            i += 1
        if ppm[i] == ord("#"):
            while i < len(ppm) and ppm[i] != ord("\n"):
                i += 1
            continue
        start = i
        while i < len(ppm) and ppm[i] not in b" \t\r\n":
            i += 1
        tokens.append(ppm[start:i].decode("ascii"))
    i += 1
    assert tokens[0] == "P6"
    w, h = int(tokens[1]), int(tokens[2])
    return w, h, ppm[i : i + w * h * 3]


def rgb_to_nds15(r: int, g: int, b: int) -> int:
    return 0x8000 | ((r >> 3) & 0x1F) | (((g >> 3) & 0x1F) << 5) | (((b >> 3) & 0x1F) << 10)


def extract_region_rgba(
    sheet_rgb: bytes,
    sw: int,
    x0: int,
    y0: int,
    x1: int,
    y1: int,
    bg_ref: tuple[int, int, int],
    bg_tol: int,
    keep_interior: bool = True,
    circle_mask: tuple[float, float, float] | None = None,
    trim_to_fg: bool = True,
) -> tuple[int, int, bytearray]:
    """
    Crops [x0..x1, y0..y1) at full resolution, removes the sheet background at full resolution
    before any resizing, and optionally trims tightly to the foreground bounding box.
    """
    rw = x1 - x0
    rh = y1 - y0
    rgba = bytearray(rw * rh * 4)

    for ly in range(rh):
        src_row = ((y0 + ly) * sw + x0) * 3
        dst_row = ly * rw * 4
        for lx in range(rw):
            sp = src_row + lx * 3
            dp = dst_row + lx * 4
            rgba[dp + 0] = sheet_rgb[sp + 0]
            rgba[dp + 1] = sheet_rgb[sp + 1]
            rgba[dp + 2] = sheet_rgb[sp + 2]
            rgba[dp + 3] = 255

    if circle_mask is not None:
        cx_abs, cy_abs, radius = circle_mask
        cx = cx_abs - x0
        cy = cy_abs - y0
        r2 = radius * radius
        for ly in range(rh):
            dy = ly - cy
            for lx in range(rw):
                dx = lx - cx
                if dx * dx + dy * dy > r2:
                    rgba[(ly * rw + lx) * 4 + 3] = 0

    def is_bg(lx: int, ly: int) -> bool:
        p = (ly * rw + lx) * 4
        if rgba[p + 3] == 0:
            return True
        dr = abs(rgba[p + 0] - bg_ref[0])
        dg = abs(rgba[p + 1] - bg_ref[1])
        db = abs(rgba[p + 2] - bg_ref[2])
        return (dr + dg + db) <= bg_tol

    if keep_interior:
        vis = bytearray(rw * rh)
        stack: list[tuple[int, int]] = []
        for lx in range(rw):
            for ly in (0, rh - 1):
                if is_bg(lx, ly):
                    stack.append((lx, ly))
        for ly in range(rh):
            for lx in (0, rw - 1):
                if is_bg(lx, ly):
                    stack.append((lx, ly))
        while stack:
            cx, cy = stack.pop()
            idx = cy * rw + cx
            if vis[idx]:
                continue
            if not is_bg(cx, cy):
                continue
            vis[idx] = 1
            rgba[idx * 4 + 3] = 0
            if cx > 0:
                stack.append((cx - 1, cy))
            if cx + 1 < rw:
                stack.append((cx + 1, cy))
            if cy > 0:
                stack.append((cx, cy - 1))
            if cy + 1 < rh:
                stack.append((cx, cy + 1))
    else:
        for ly in range(rh):
            for lx in range(rw):
                if is_bg(lx, ly):
                    rgba[(ly * rw + lx) * 4 + 3] = 0

    if not trim_to_fg:
        return rw, rh, rgba

    minx, miny, maxx, maxy = rw, rh, -1, -1
    for ly in range(rh):
        for lx in range(rw):
            if rgba[(ly * rw + lx) * 4 + 3] > 0:
                if lx < minx:
                    minx = lx
                if lx > maxx:
                    maxx = lx
                if ly < miny:
                    miny = ly
                if ly > maxy:
                    maxy = ly

    if maxx < minx or maxy < miny:
        return rw, rh, rgba

    tw = maxx - minx + 1
    th = maxy - miny + 1
    trimmed = bytearray(tw * th * 4)
    for ly in range(th):
        src_off = ((miny + ly) * rw + minx) * 4
        dst_off = ly * tw * 4
        trimmed[dst_off : dst_off + tw * 4] = rgba[src_off : src_off + tw * 4]
    return tw, th, trimmed


def resize_rgba_preserve_aspect(
    rgba: bytearray, in_w: int, in_h: int, out_w: int, out_h: int, stretch: bool = False
) -> bytes:
    """Alpha-aware resize via ImageMagick without leaking background color into sprite edges."""
    with tempfile.NamedTemporaryFile(suffix=".rgba", delete=False) as tf_in:
        tf_in.write(rgba)
        in_path = tf_in.name
    try:
        resize_arg = f"{out_w}x{out_h}!" if stretch else f"{out_w}x{out_h}"
        cmd = [
            "convert",
            "-size",
            f"{in_w}x{in_h}",
            "-depth",
            "8",
            f"rgba:{in_path}",
            "-alpha",
            "set",
            "-filter",
            "Catrom",
            "-resize",
            resize_arg,
            "-gravity",
            "center",
            "-background",
            "none",
            "-extent",
            f"{out_w}x{out_h}",
            "-depth",
            "8",
            "rgba:-",
        ]
        out = subprocess.check_output(cmd)
        assert len(out) == out_w * out_h * 4
        return out
    finally:
        os.unlink(in_path)


def rgba_to_nds_sprite(rgba: bytes, w: int, h: int, alpha_cut: int = 115) -> list[int]:
    out = []
    for i in range(w * h):
        p = i * 4
        a = rgba[p + 3]
        if a < alpha_cut:
            out.append(0x0000)
        else:
            out.append(rgb_to_nds15(rgba[p + 0], rgba[p + 1], rgba[p + 2]))
    return out


def write_nds_icon_bmp(rgba32: bytes, out_bmp: str) -> None:
    """
    Generates a crisp 32x32 4bpp uncompressed Windows BMP for ndstool -b:
      - Palette index 0 = (255, 0, 255) transparent (used ONLY for outer rounded corners alpha < 128)
      - Palette indices 1..15 = 15 quantized colors from opaque icon pixels (+dither for zero noise)
    """
    w, h = 32, 32
    opaque_pixels: list[tuple[int, int, int]] = []
    mask_opaque = [False] * (w * h)
    for i in range(w * h):
        if rgba32[i * 4 + 3] >= 128:
            mask_opaque[i] = True
            opaque_pixels.append((rgba32[i * 4 + 0], rgba32[i * 4 + 1], rgba32[i * 4 + 2]))

    # Build a 1xN strip of only the opaque pixels and quantize to 15 colors with ImageMagick (+dither)
    n = len(opaque_pixels)
    strip = bytearray(n * 3)
    for idx, (r, g, b) in enumerate(opaque_pixels):
        strip[idx * 3 + 0] = r
        strip[idx * 3 + 1] = g
        strip[idx * 3 + 2] = b

    with tempfile.NamedTemporaryFile(suffix=".rgb", delete=False) as tf:
        tf.write(strip)
        strip_path = tf.name
    try:
        q_rgb = subprocess.check_output(
            [
                "convert",
                "-size",
                f"{n}x1",
                "-depth",
                "8",
                f"rgb:{strip_path}",
                "+dither",
                "-colors",
                "15",
                "-depth",
                "8",
                "rgb:-",
            ]
        )
    finally:
        os.unlink(strip_path)

    # Collect unique palette colors (up to 15) mapped to indices 1..15
    palette: list[tuple[int, int, int]] = [(255, 0, 255)]  # Index 0 = transparent key
    color_to_idx: dict[tuple[int, int, int], int] = {}
    q_indices_opaque: list[int] = []
    for k in range(n):
        c = (q_rgb[k * 3 + 0], q_rgb[k * 3 + 1], q_rgb[k * 3 + 2])
        idx = color_to_idx.get(c)
        if idx is None:
            if len(palette) < 16:
                idx = len(palette)
                palette.append(c)
                color_to_idx[c] = idx
            else:
                # Nearest existing palette color (1..15)
                idx = min(
                    range(1, len(palette)),
                    key=lambda pi: (palette[pi][0] - c[0]) ** 2
                    + (palette[pi][1] - c[1]) ** 2
                    + (palette[pi][2] - c[2]) ** 2,
                )
        q_indices_opaque.append(idx)

    while len(palette) < 16:
        palette.append((0, 0, 0))

    # Assemble 32x32 index grid
    grid = [0] * (w * h)
    op_k = 0
    for i in range(w * h):
        if mask_opaque[i]:
            grid[i] = q_indices_opaque[op_k]
            op_k += 1
        else:
            grid[i] = 0

    # Write spec-compliant 32x32 4bpp uncompressed Windows BMP (BITMAPINFOHEADER)
    pixel_data = bytearray()
    for y in range(h - 1, -1, -1):  # BMP is bottom-up
        row_off = y * w
        for x in range(0, w, 2):
            hi = grid[row_off + x] & 0x0F
            lo = grid[row_off + x + 1] & 0x0F
            pixel_data.append((hi << 4) | lo)

    pal_bytes = bytearray()
    for r, g, b in palette:
        pal_bytes.extend(bytes([b, g, r, 0]))

    bf_off_bits = 14 + 40 + len(pal_bytes)
    bf_size = bf_off_bits + len(pixel_data)

    bmp_header = struct.pack("<2sIHHI", b"BM", bf_size, 0, 0, bf_off_bits)
    dib_header = struct.pack(
        "<IIIHHIIIIII",
        40,              # biSize
        w,               # biWidth
        h,               # biHeight (positive = bottom-up)
        1,               # biPlanes
        4,               # biBitCount (4bpp = 16 colors)
        0,               # biCompression (BI_RGB)
        len(pixel_data), # biSizeImage
        2835,            # biXPelsPerMeter
        2835,            # biYPelsPerMeter
        16,              # biClrUsed
        16,              # biClrImportant
    )

    with open(out_bmp, "wb") as f:
        f.write(bmp_header)
        f.write(dib_header)
        f.write(pal_bytes)
        f.write(pixel_data)


def main() -> None:
    if len(sys.argv) != 4:
        print(f"Usage: {sys.argv[0]} <asset_sheet.jpg> <out_mg_assets.h> <out_icon.bmp>")
        sys.exit(1)

    src_path, out_hdr, out_bmp = sys.argv[1], sys.argv[2], sys.argv[3]
    os.makedirs(os.path.dirname(out_hdr), exist_ok=True)
    os.makedirs(os.path.dirname(out_bmp), exist_ok=True)

    sw, sh, sheet_rgb = load_sheet_rgb(src_path)
    assert sw == 2304 and sh == 1728, f"Expected 2304x1728 sheet, got {sw}x{sh}"

    # Generate 32x32 4bpp NDS banner icon (icon.bmp) from exact rounded-square MG icon (1912..2096, 472..656)
    app_w, app_h, app_rgba = extract_region_rgba(
        sheet_rgb, sw, 1906, 466, 2102, 662, bg_ref=(42, 41, 72), bg_tol=26, keep_interior=True, trim_to_fg=True
    )
    icon32_rgba = resize_rgba_preserve_aspect(app_rgba, app_w, app_h, 32, 32, stretch=False)
    write_nds_icon_bmp(icon32_rgba, out_bmp)

    # Sprite extraction table:
    # (C_name, x0, y0, x1, y1, bg_ref, tol, keep_interior, circle_mask, out_w, out_h, stretch)
    specs = [
        # Top header green "MURPHY GAMES" banner
        ("mg_logo_banner", 756, 434, 1716, 600, (40, 41, 71), 30, False, None, 136, 22, False),
        # Top-left 24x24 rounded-square MG app icon
        ("mg_app_icon", 1906, 466, 2102, 662, (42, 41, 72), 26, True, None, 24, 24, False),
        # Nintendo DS physical buttons A, B, X, Y (exact centers + clean circular mask)
        ("mg_btn_a", 748, 1358, 846, 1456, (41, 42, 72), 30, True, (796.5, 1406.0, 45.5), 12, 12, False),
        ("mg_btn_b", 830, 1438, 928, 1536, (41, 42, 72), 30, True, (878.5, 1486.0, 45.5), 12, 12, False),
        ("mg_btn_x", 666, 1438, 764, 1536, (41, 42, 72), 30, True, (714.0, 1486.5, 45.5), 12, 12, False),
        ("mg_btn_y", 748, 1520, 846, 1618, (41, 42, 72), 30, True, (796.0, 1569.0, 45.5), 12, 12, False),
        # Mini sprites (cropped strictly INSIDE each rounded box border)
        ("mg_icon_pad", 1430, 1358, 1542, 1465, (42, 43, 72), 26, True, None, 16, 16, False),
        ("mg_icon_cart", 1592, 1358, 1702, 1465, (42, 43, 72), 26, True, None, 16, 16, False),
        ("mg_icon_dir", 1752, 1358, 1864, 1465, (42, 43, 72), 26, True, None, 16, 16, False),
        ("mg_icon_sd", 1912, 1358, 2022, 1465, (42, 43, 72), 26, True, None, 16, 16, False),
        # Module 4 folder+arrow (for VOLCAR tab) and Module 5 gear+wrench (for INFO tab)
        ("mg_icon_dump", 1412, 948, 1558, 1094, (44, 45, 75), 26, True, None, 18, 18, False),
        ("mg_icon_gear", 1848, 948, 1990, 1090, (44, 45, 75), 26, True, None, 18, 18, False),
        # Status icons (Battery, OK checkmark, Warning triangle)
        ("mg_icon_bat", 1590, 1510, 1704, 1616, (44, 45, 75), 26, True, None, 16, 11, False),
        ("mg_icon_ok", 1912, 1510, 2024, 1616, (44, 45, 75), 26, True, None, 14, 14, False),
        ("mg_icon_warn", 2070, 1510, 2184, 1616, (44, 45, 75), 26, True, None, 16, 16, False),
    ]

    lines = [
        "#ifndef MG_ASSETS_H",
        "#define MG_ASSETS_H",
        "",
        "#include <stdint.h>",
        "",
        "/* Auto-generated from official Murphy Games UI Asset Sheet (NDS ARGB1555: 0x0000 = transparent) */",
        "",
    ]

    for name, x0, y0, x1, y1, bg_ref, tol, keep_int, cmask, out_w, out_h, stretch in specs:
        rw, rh, full_rgba = extract_region_rgba(
            sheet_rgb, sw, x0, y0, x1, y1, bg_ref, tol, keep_interior=keep_int, circle_mask=cmask, trim_to_fg=True
        )
        small_rgba = resize_rgba_preserve_aspect(full_rgba, rw, rh, out_w, out_h, stretch=stretch)
        pixels = rgba_to_nds_sprite(small_rgba, out_w, out_h, alpha_cut=115)
        macro = name.upper()
        lines.append(f"#define {macro}_W {out_w}")
        lines.append(f"#define {macro}_H {out_h}")
        lines.append(f"static const uint16_t {name}[{out_w * out_h}] = {{")
        for row_start in range(0, len(pixels), 12):
            chunk = ", ".join(f"0x{v:04X}" for v in pixels[row_start : row_start + 12])
            lines.append(f"    {chunk},")
        lines.append("};")
        lines.append("")

    lines.append("#endif /* MG_ASSETS_H */")
    lines.append("")

    with open(out_hdr, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))

    print(f"Generated {out_hdr} ({len(specs)} sprites) and {out_bmp}")


if __name__ == "__main__":
    main()
