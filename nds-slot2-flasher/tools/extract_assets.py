#!/usr/bin/env python3
"""
Extracts official Murphy Games UI sprites and the 32x32 16-color NDS banner icon (icon.bmp)
from the user-provided Murphy Games UI Asset Sheet into NDS RGB15 (ARGB1555) C arrays.
"""

import os
import struct
import subprocess
import sys


def crop_to_rgb(src_path: str, geom: str, out_w: int, out_h: int) -> bytes:
    ppm = subprocess.check_output(
        [
            "convert",
            src_path,
            "-crop",
            geom,
            "+repage",
            "-filter",
            "Lanczos",
            "-resize",
            f"{out_w}x{out_h}!",
            "-depth",
            "8",
            "ppm:-",
        ]
    )
    # Parse P6 header (handles optional comment lines)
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
    i += 1  # skip single whitespace after maxval
    assert tokens[0] == "P6" and int(tokens[1]) == out_w and int(tokens[2]) == out_h
    return ppm[i : i + out_w * out_h * 3]


def rgb_to_nds15(r: int, g: int, b: int) -> int:
    # NDS 16-bit VRAM format: bit15=1 (opaque), bits 0..4=R, 5..9=G, 10..14=B
    return 0x8000 | ((r >> 3) & 0x1F) | (((g >> 3) & 0x1F) << 5) | (((b >> 3) & 0x1F) << 10)


def convert_sprite_keyed(rgb: bytes, w: int, h: int, bg_tol: int, keep_interior: bool = True) -> list[int]:
    """Flood-fills sheet dark-indigo background from borders to 0x0000 (transparent)."""
    # Estimate background color from the 4 corners
    corners = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]
    bg_r = sum(rgb[(y * w + x) * 3 + 0] for x, y in corners) // 4
    bg_g = sum(rgb[(y * w + x) * 3 + 1] for x, y in corners) // 4
    bg_b = sum(rgb[(y * w + x) * 3 + 2] for x, y in corners) // 4

    def is_bg(x: int, y: int) -> bool:
        p = (y * w + x) * 3
        dr = abs(rgb[p + 0] - bg_r)
        dg = abs(rgb[p + 1] - bg_g)
        db = abs(rgb[p + 2] - bg_b)
        return (dr + dg + db) <= bg_tol

    transparent = [False] * (w * h)
    if keep_interior:
        stack = []
        for x in range(w):
            for y in (0, h - 1):
                if is_bg(x, y):
                    stack.append((x, y))
        for y in range(h):
            for x in (0, w - 1):
                if is_bg(x, y):
                    stack.append((x, y))
        while stack:
            cx, cy = stack.pop()
            idx = cy * w + cx
            if transparent[idx]:
                continue
            if not is_bg(cx, cy):
                continue
            transparent[idx] = True
            if cx > 0:
                stack.append((cx - 1, cy))
            if cx + 1 < w:
                stack.append((cx + 1, cy))
            if cy > 0:
                stack.append((cx, cy - 1))
            if cy + 1 < h:
                stack.append((cx, cy + 1))
    else:
        for y in range(h):
            for x in range(w):
                if is_bg(x, y):
                    transparent[y * w + x] = True

    out = []
    for y in range(h):
        for x in range(w):
            idx = y * w + x
            if transparent[idx]:
                out.append(0x0000)
            else:
                p = idx * 3
                out.append(rgb_to_nds15(rgb[p + 0], rgb[p + 1], rgb[p + 2]))
    return out


def generate_nds_icon_bmp(src_path: str, out_bmp: str) -> None:
    """Generates a 32x32 4bpp (16-color indexed) uncompressed Windows BMP for ndstool -b."""
    subprocess.run(
        [
            "convert",
            src_path,
            "-crop",
            "166x166+1920+480",
            "+repage",
            "-resize",
            "32x32!",
            "-colors",
            "15",
            "-type",
            "Palette",
            "-compress",
            "none",
            "BMP3:" + out_bmp,
        ],
        check=True,
    )
    # Verify 32x32 BMP3 and normalize cleanly to 4-bit indexed BMP (ndstool strictly requires 4bpp!)
    raw = open(out_bmp, "rb").read()
    bpp = struct.unpack_from("<H", raw, 28)[0]
    if bpp != 4:
        # Force 4bpp palette BMP via ImageMagick -depth 4
        subprocess.run(
            [
                "convert",
                src_path,
                "-crop",
                "166x166+1920+480",
                "+repage",
                "-resize",
                "32x32!",
                "-dither",
                "FloydSteinberg",
                "-colors",
                "15",
                "-depth",
                "4",
                "-compress",
                "none",
                "BMP3:" + out_bmp,
            ],
            check=True,
        )


def main() -> None:
    if len(sys.argv) != 4:
        print(f"Usage: {sys.argv[0]} <asset_sheet.jpg> <out_mg_assets.h> <out_icon.bmp>")
        sys.exit(1)

    src_path, out_hdr, out_bmp = sys.argv[1], sys.argv[2], sys.argv[3]
    os.makedirs(os.path.dirname(out_hdr), exist_ok=True)
    os.makedirs(os.path.dirname(out_bmp), exist_ok=True)

    generate_nds_icon_bmp(src_path, out_bmp)

    # (C name, crop WxH+X+Y on 2304x1728 sheet, target W, target H, bg_tol, flood_only)
    specs = [
        ("mg_logo_banner", "940x148+765+444", 136, 22, 68, False),
        ("mg_app_icon", "162x162+1922+482", 24, 24, 42, True),
        ("mg_btn_a", "92x92+754+1361", 12, 12, 60, True),
        ("mg_btn_b", "92x92+827+1441", 12, 12, 60, True),
        ("mg_btn_x", "92x92+673+1441", 12, 12, 60, True),
        ("mg_btn_y", "92x92+754+1517", 12, 12, 60, True),
        ("mg_icon_cart", "98x98+1595+1360", 16, 16, 56, True),
        ("mg_icon_dir", "98x98+1750+1360", 16, 16, 56, True),
        ("mg_icon_sd", "98x98+1905+1360", 16, 16, 56, True),
        ("mg_icon_gear", "134x134+1851+951", 18, 18, 56, True),
        ("mg_icon_bat", "104x72+1592+1518", 16, 11, 56, True),
        ("mg_icon_ok", "98x98+1905+1506", 14, 14, 56, True),
        ("mg_icon_warn", "106x106+2054+1502", 14, 14, 56, True),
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

    for name, geom, w, h, tol, keep_int in specs:
        rgb = crop_to_rgb(src_path, geom, w, h)
        pixels = convert_sprite_keyed(rgb, w, h, tol, keep_interior=keep_int)
        macro = name.upper()
        lines.append(f"#define {macro}_W {w}")
        lines.append(f"#define {macro}_H {h}")
        lines.append(f"static const uint16_t {name}[{w * h}] = {{")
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
