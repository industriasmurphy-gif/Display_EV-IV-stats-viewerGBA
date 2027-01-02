#!/usr/bin/env python3
"""
Generates Murphy Games Save Sync v2.1b / GBA Flasher NDS visual assets:
  1. Removes the white background + drop shadow completely from the new 2048x2048
     Murphy Games hybrid-controller emblem using an exact rounded-square contour mask
     and outputs:
       - icon.bmp (32x32 4bpp 16-color uncompressed Windows BMP, index 0 = transparent)
       - icon_transparent.png (256x256 clean transparent PNG cutout)
       - mg_app_icon (24x24 ARGB1555 sprite for top-left NDS header)
       - mg_logo_banner (136x22 metallic neon-green "MURPHY GAMES" top banner)
  2. Extracts crisp A/B/X/Y physical button sprites and mini icons from the official
     2304x1728 Murphy Games UI Asset Sheet.
  3. Generates high-contrast obsidian/charcoal rounded-square neon-accented 18x18 tab
     icons (CL>DS, EXTR, GRAB, DIAG, MOVER, SAVES, BORR, CONF, EXIT) tailored for the
     low-resolution Nintendo DS / DSi screen.
"""

import math
import os
import struct
import subprocess
import sys
import tempfile


def load_image_rgb(src_path: str) -> tuple[int, int, bytes]:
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


def extract_classic_gamepad_gf_rgba(sheet_rgb: bytes, sw: int) -> tuple[int, int, bytearray]:
    """
    Extracts the classic Murphy Games dark rounded-square glowing-green gamepad icon
    from the official 2304x1728 asset sheet and replaces the 'MG' letters under the
    controller with crisp neon-green outlined 'GF' (GBA Flasher) matching the exact
    pixel style and color ramp.
    """
    # Centered bounding box of the rounded-square NDS icon tile on the 2304x1728 sheet
    x0, y0, x1, y1 = 1913, 476, 2093, 656
    rw, rh = x1 - x0, y1 - y0
    rgba = bytearray(rw * rh * 4)

    # Rounded-rectangle signed-distance mask matching the dark tile border (zero outer bg)
    radius = 26.0
    cx = (rw - 1) * 0.5
    cy = (rh - 1) * 0.5
    hx = rw * 0.5 - radius - 2.0
    hy = rh * 0.5 - radius - 2.0

    for ly in range(rh):
        sy = y0 + ly
        dy = abs(ly - cy) - hy
        dy_pos = dy if dy > 0.0 else 0.0
        for lx in range(rw):
            sx = x0 + lx
            dx = abs(lx - cx) - hx
            dx_pos = dx if dx > 0.0 else 0.0
            sd = math.hypot(dx_pos, dy_pos) + min(max(dx, dy), 0.0) - radius

            sp = (sy * sw + sx) * 3
            dp = (ly * rw + lx) * 4
            r, g, b = sheet_rgb[sp], sheet_rgb[sp + 1], sheet_rgb[sp + 2]

            if sd > 0.5:
                alpha = 0
            elif sd < -1.5:
                alpha = 255
            else:
                alpha = max(0, min(255, int(round(255.0 * (0.5 - sd) / 2.0))))

            rgba[dp + 0] = r
            rgba[dp + 1] = g
            rgba[dp + 2] = b
            rgba[dp + 3] = alpha

    # Cleanly erase ONLY the original 'MG' letters under the controller (y=114..164, x=48..134)
    # using the exact dark tile interior color sampled from the lower background (~16, 20, 32)
    for ly in range(114, 165):
        for lx in range(44, 138):
            dp = (ly * rw + lx) * 4
            if rgba[dp + 3] == 0:
                continue
            r, g, b = rgba[dp + 0], rgba[dp + 1], rgba[dp + 2]
            # Erase bright green MG text + dark outline + inner MG halo while leaving controller grips intact
            if ly >= 122 or (g > r + 15 and g > 65) or (lx >= 52 and lx <= 128 and ly >= 114):
                rgba[dp + 0] = 17
                rgba[dp + 1] = 21
                rgba[dp + 2] = 33

    # Draw crisp bold pixel-art 'GF' (2 glyphs, 7x9 grid each, scale=5 -> 35x45 per glyph)
    # Centered cleanly under the gamepad at y=118..163
    glyph_g = [
        ".#####.",
        "#######",
        "##...##",
        "##.....",
        "##..###",
        "##..###",
        "##...##",
        "#######",
        ".#####.",
    ]
    glyph_f = [
        "#######",
        "#######",
        "##.....",
        "######.",
        "######.",
        "##.....",
        "##.....",
        "##.....",
        "##.....",
    ]
    scale = 5
    gw = 7 * scale
    gh = 9 * scale
    gap = 10
    total_w = gw * 2 + gap
    start_x = (rw - total_w) // 2
    start_y = 117

    fg = bytearray(rw * rh)
    for gi, glyph in enumerate((glyph_g, glyph_f)):
        gx0 = start_x + gi * (gw + gap)
        for row_i, row_str in enumerate(glyph):
            for col_i, ch in enumerate(row_str):
                if ch != "#":
                    continue
                for dy in range(scale):
                    for dx in range(scale):
                        px = gx0 + col_i * scale + dx
                        py = start_y + row_i * scale + dy
                        if 0 <= px < rw and 0 <= py < rh:
                            fg[py * rw + px] = 1

    # Soft outer neon-green glow + crisp black outline + bright neon-green gradient fill
    for ly in range(start_y - 6, start_y + gh + 6):
        if ly < 0 or ly >= rh:
            continue
        for lx in range(start_x - 6, start_x + total_w + 6):
            if lx < 0 or lx >= rw:
                continue
            dp = (ly * rw + lx) * 4
            if rgba[dp + 3] == 0:
                continue
            if fg[ly * rw + lx]:
                gy = (ly - start_y) / max(1, gh - 1)
                if gy < 0.28:
                    r, g, b = 152, 255, 118
                elif gy < 0.68:
                    r, g, b = 56, 232, 92
                else:
                    r, g, b = 28, 178, 72
                rgba[dp + 0] = r
                rgba[dp + 1] = g
                rgba[dp + 2] = b
                continue

            min_d2 = 999
            for oy in range(-6, 7):
                ny = ly + oy
                if ny < 0 or ny >= rh:
                    continue
                row_off = ny * rw
                for ox in range(-6, 7):
                    nx = lx + ox
                    if nx < 0 or nx >= rw:
                        continue
                    if fg[row_off + nx]:
                        d2 = ox * ox + oy * oy
                        if d2 < min_d2:
                            min_d2 = d2
            if min_d2 <= 13:  # ~3.6px crisp black outline
                rgba[dp + 0] = 8
                rgba[dp + 1] = 13
                rgba[dp + 2] = 19
            elif min_d2 <= 32:  # subtle neon green halo
                rgba[dp + 0] = min(255, rgba[dp + 0] + 10)
                rgba[dp + 1] = min(255, rgba[dp + 1] + 50)
                rgba[dp + 2] = min(255, rgba[dp + 2] + 16)

    return rw, rh, rgba


def extract_top_logo_banner_rgba(emblem_path: str) -> tuple[int, int, bytearray]:
    """
    Extracts the metallic green-neon 'MURPHY GAMES' title directly from the top
    of the new emblem with clean transparent background for the NDS header bar.
    """
    w, h, rgb = load_image_rgb(emblem_path)
    x0, y0, x1, y1 = int(w * 0.145), int(h * 0.135), int(w * 0.855), int(h * 0.275)
    rw, rh = x1 - x0, y1 - y0
    rgba = bytearray(rw * rh * 4)

    # Dark interior charcoal reference around the text is roughly (16, 22, 32)
    for ly in range(rh):
        sy = y0 + ly
        for lx in range(rw):
            sx = x0 + lx
            sp = (sy * w + sx) * 3
            dp = (ly * rw + lx) * 4
            r, g, b = rgb[sp], rgb[sp + 1], rgb[sp + 2]

            # Keep neon green borders, highlights, and metallic dark letter bodies inside green stroke
            green_dom = g - max(r, b)
            is_bg = (r < 34 and g < 44 and b < 56 and green_dom < 14)
            rgba[dp + 0] = r
            rgba[dp + 1] = g
            rgba[dp + 2] = b
            rgba[dp + 3] = 0 if is_bg else 255

    # Flood-fill from perimeter through bg pixels so dark metallic interior of letters is preserved
    vis = bytearray(rw * rh)
    keep = bytearray([1] * (rw * rh))
    stack: list[tuple[int, int]] = []

    def is_outer_bg(lx: int, ly: int) -> bool:
        p = (ly * rw + lx) * 4
        r, g, b = rgba[p], rgba[p + 1], rgba[p + 2]
        return (r < 36 and g < 52 and b < 62 and (g - max(r, b)) < 18)

    for lx in range(rw):
        for ly in (0, rh - 1):
            if is_outer_bg(lx, ly):
                stack.append((lx, ly))
    for ly in range(rh):
        for lx in (0, rw - 1):
            if is_outer_bg(lx, ly):
                stack.append((lx, ly))

    while stack:
        cx, cy = stack.pop()
        idx = cy * rw + cx
        if vis[idx]:
            continue
        if not is_outer_bg(cx, cy):
            continue
        vis[idx] = 1
        keep[idx] = 0
        if cx > 0:
            stack.append((cx - 1, cy))
        if cx + 1 < rw:
            stack.append((cx + 1, cy))
        if cy > 0:
            stack.append((cx, cy - 1))
        if cy + 1 < rh:
            stack.append((cx, cy + 1))

    # Re-apply alpha from flood-fill + remove isolated dark holes outside letters
    for i in range(rw * rh):
        if keep[i] == 0:
            rgba[i * 4 + 3] = 0
        else:
            rgba[i * 4 + 3] = 255

    # Trim tightly
    minx, miny, maxx, maxy = rw, rh, -1, -1
    for ly in range(rh):
        for lx in range(rw):
            if rgba[(ly * rw + lx) * 4 + 3] > 0:
                if lx < minx: minx = lx
                if lx > maxx: maxx = lx
                if ly < miny: miny = ly
                if ly > maxy: maxy = ly
    if maxx < minx or maxy < miny:
        return rw, rh, rgba
    tw, th = maxx - minx + 1, maxy - miny + 1
    trimmed = bytearray(tw * th * 4)
    for ly in range(th):
        src_off = ((miny + ly) * rw + minx) * 4
        dst_off = ly * tw * 4
        trimmed[dst_off : dst_off + tw * 4] = rgba[src_off : src_off + tw * 4]
    return tw, th, trimmed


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
            if cx > 0: stack.append((cx - 1, cy))
            if cx + 1 < rw: stack.append((cx + 1, cy))
            if cy > 0: stack.append((cx, cy - 1))
            if cy + 1 < rh: stack.append((cx, cy + 1))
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
                if lx < minx: minx = lx
                if lx > maxx: maxx = lx
                if ly < miny: miny = ly
                if ly > maxy: maxy = ly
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
    rgba: bytearray | bytes, in_w: int, in_h: int, out_w: int, out_h: int, stretch: bool = False
) -> bytes:
    with tempfile.NamedTemporaryFile(suffix=".rgba", delete=False) as tf_in:
        tf_in.write(rgba)
        in_path = tf_in.name
    try:
        resize_arg = f"{out_w}x{out_h}!" if stretch else f"{out_w}x{out_h}"
        cmd = [
            "convert",
            "-size", f"{in_w}x{in_h}",
            "-depth", "8",
            f"rgba:{in_path}",
            "-alpha", "set",
            "-filter", "Lanczos",
            "-resize", resize_arg,
            "-gravity", "center",
            "-background", "none",
            "-extent", f"{out_w}x{out_h}",
            "-depth", "8",
            "rgba:-",
        ]
        out = subprocess.check_output(cmd)
        assert len(out) == out_w * out_h * 4
        return out
    finally:
        os.unlink(in_path)


def save_rgba_png(rgba: bytes, w: int, h: int, out_png: str) -> None:
    with tempfile.NamedTemporaryFile(suffix=".rgba", delete=False) as tf_in:
        tf_in.write(rgba)
        in_path = tf_in.name
    try:
        subprocess.check_call([
            "convert", "-size", f"{w}x{h}", "-depth", "8", f"rgba:{in_path}",
            "PNG32:" + out_png
        ])
    finally:
        os.unlink(in_path)


def rgba_to_nds_sprite(rgba: bytes, w: int, h: int, alpha_cut: int = 120) -> list[int]:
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
    Spec-compliant 32x32 4bpp (16-color) uncompressed Windows BMP for ndstool -b:
      - Palette index 0 = (255, 0, 255) transparent key ONLY on outer rounded corners
      - Palette indices 1..15 = 15 quantized colors from opaque emblem pixels
    """
    w, h = 32, 32
    opaque_pixels: list[tuple[int, int, int]] = []
    mask_opaque = [False] * (w * h)
    for i in range(w * h):
        if rgba32[i * 4 + 3] >= 140:
            mask_opaque[i] = True
            opaque_pixels.append((rgba32[i * 4 + 0], rgba32[i * 4 + 1], rgba32[i * 4 + 2]))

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
        q_rgb = subprocess.check_output([
            "convert", "-size", f"{n}x1", "-depth", "8", f"rgb:{strip_path}",
            "+dither", "-colors", "15", "-depth", "8", "rgb:-",
        ])
    finally:
        os.unlink(strip_path)

    palette: list[tuple[int, int, int]] = [(255, 0, 255)]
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
                idx = min(
                    range(1, len(palette)),
                    key=lambda pi: (palette[pi][0] - c[0]) ** 2
                    + (palette[pi][1] - c[1]) ** 2
                    + (palette[pi][2] - c[2]) ** 2,
                )
        q_indices_opaque.append(idx)

    while len(palette) < 16:
        palette.append((0, 0, 0))

    grid = [0] * (w * h)
    op_k = 0
    for i in range(w * h):
        if mask_opaque[i]:
            grid[i] = q_indices_opaque[op_k]
            op_k += 1
        else:
            grid[i] = 0

    pixel_data = bytearray()
    for y in range(h - 1, -1, -1):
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
        40, w, h, 1, 4, 0, len(pixel_data), 2835, 2835, 16, 16,
    )

    with open(out_bmp, "wb") as f:
        f.write(bmp_header)
        f.write(dib_header)
        f.write(pal_bytes)
        f.write(pixel_data)


def build_neon_tab_icon_18(pattern: list[str], color_map: dict[str, tuple[int, int, int]]) -> list[int]:
    """
    Renders a crisp 18x18 obsidian matte rounded-square tab icon with neon accents
    designed specifically for high legibility on Nintendo DS / DSi screens.
    """
    assert len(pattern) == 18 and all(len(row) == 18 for row in pattern)
    pixels: list[int] = []
    for row in pattern:
        for ch in row:
            if ch == ".":
                pixels.append(0x0000)
            else:
                r, g, b = color_map[ch]
                pixels.append(rgb_to_nds15(r, g, b))
    return pixels


def generate_obsidian_tab_icons() -> list[tuple[str, int, int, list[int]]]:
    """
    Obsidian/charcoal rounded-square icons with Murphy Games neon accents for
    top-bar tabs: CL>DS, EXTR, GRAB, DIAG, MOVER (plus SAVES/BORR/CONF).
    """
    base_pal = {
        "K": (16, 20, 30),    # Obsidian matte interior
        "D": (28, 36, 52),    # Charcoal bevel inner
        "G": (64, 245, 118),  # Murphy Neon Green
        "g": (26, 152, 74),   # Dark green glow
        "C": (72, 232, 255),  # Neon Cyan
        "c": (28, 134, 192),  # Deep Cyan
        "Y": (255, 214, 72),  # Neon Amber / Gold
        "R": (255, 92, 112),  # Neon Coral / Alert
        "W": (244, 250, 255), # Pure crisp white highlight
        "S": (148, 168, 198), # Metallic silver
    }

    # 1. DIAG: Obsidian badge + neon green border + cyan microchip & bright magnifying lens
    diag_art = [
        "..ggggGGGGGGgggg..",
        ".gKKKKKKKKKKKKKKg.",
        "gKDDDDDDDDDDDDDDKg",
        "gKDKKCCKCCKCCKKDKg",
        "gKDKcGGGGGGGGcKDKg",
        "gKCKGKKKWWKKKGKCKg",
        "gKCKGKKWKKWKKGKCKg",
        "gKDKGKWKCCKWKGKDKg",
        "gKCKGKWKCCKWKGKCKg",
        "gKCKGKKWKKWKKGKCKg",
        "gKDKGKKKWWKWWGKDKg",
        "gKDKcGGGGGGKWWKDKg",
        "gKDKKCCKCCKKKWWKKg",
        "gKDDDDDDDDDKKKWWKg",
        "gKKKKKKKKKKKKKKWKg",
        "gKKKKKKKKKKKKKKKKg",
        ".gKKKKKKKKKKKKKKg.",
        "..ggggGGGGGGgggg..",
    ]

    # 2. GRAB (Flash ROM to Cart): Obsidian badge + neon green lightning into GBA cart
    grab_art = [
        "..ggggGGGGGGgggg..",
        ".gKKKKKKKKKKKKKKg.",
        "gKDDDDDDDDDDDDDDKg",
        "gKDKSSSSSSSSSSKDKg",
        "gKDKSDDDDDDDDSKDKg",
        "gKDKSKKKGGGKKSKDKg",
        "gKDKSKKGGKKKKSKDKg",
        "gKDKSKGGGGGKKSKDKg",
        "gKDKSKKKGGKKKSKDKg",
        "gKDKSKKGGKKKKSKDKg",
        "gKDKSKGGKKKKKSKDKg",
        "gKDKSSSSSSSSSSKDKg",
        "gKDKYKYKYKYKYKKDKg",
        "gKDDDDDDDDDDDDDDKg",
        "gKKKKKGGGGGGKKKKKg",
        "gKKKKKKKKKKKKKKKKg",
        ".gKKKKKKKKKKKKKKg.",
        "..ggggGGGGGGgggg..",
    ]

    # 3. EXTR (Dump Cart to SD): Obsidian badge + GBA cart with upward cyan arrow to SD
    extr_art = [
        "..ccccCCCCCCcccc..",
        ".cKKKKKKKKKKKKKKc.",
        "cKDDDDDDDDDDDDDDKc",
        "cKDKKKKKCCKKKKKDKc",
        "cKDKKKKCCCCKKKKDKc",
        "cKDKKKCCWWCCKKKDKc",
        "cKDKKKKKCCKKKKKDKc",
        "cKDKKKKKCCKKKKKDKc",
        "cKDKGGGGGGGGGGKDKc",
        "cKDKGKKKKKKKKGKDKc",
        "cKDKGKKYYYYKKGKDKc",
        "cKDKGKKKKKKKKGKDKc",
        "cKDKGGGGGGGGGGKDKc",
        "cKDDDDDDDDDDDDDDKc",
        "cKKKKKKKKKKKKKKKKc",
        "cKKKKKKKKKKKKKKKKc",
        ".cKKKKKKKKKKKKKKc.",
        "..ccccCCCCCCcccc..",
    ]

    # 4. CL>DS (Phone/Client -> DS Sync): Obsidian badge + phone + neon arrow + DS
    clds_art = [
        "..ggggGGGGGGgggg..",
        ".gKKKKKKKKKKKKKKg.",
        "gKDDDDDDDDDDDDDDKg",
        "gKDKCCCCKKKGGGGDKg",
        "gKDKCWWCKKKGKKGDKg",
        "gKDKCWWCKKKGGGGDKg",
        "gKDKCWWCKCKKKKKDKg",
        "gKDKCWWCKCCKGGGDKg",
        "gKDKCCCCKCCCGKGDKg",
        "gKDKCWWCKCCKGGGDKg",
        "gKDKCCCCKCKKKKKDKg",
        "gKDDDDDDDDDDDDDDKg",
        "gKKKKKCCCCCCKKKKKg",
        "gKKKKKKKKKKKKKKKKg",
        "gKKKKKKKKKKKKKKKKg",
        "gKKKKKKKKKKKKKKKKg",
        ".gKKKKKKKKKKKKKKg.",
        "..ggggGGGGGGgggg..",
    ]

    # 5. MOVER (File Manager / Move): Obsidian badge + golden folder + swap neon arrows
    mover_art = [
        "..ccccCCCCCCcccc..",
        ".cKKKKKKKKKKKKKKc.",
        "cKDDDDDDDDDDDDDDKc",
        "cKDKYYYYYKKKKKKDKc",
        "cKDKYYYYYYYYYYKDKc",
        "cKDKYKKKKKKKKYKDKc",
        "cKDKYKKKGGGKKYKDKc",
        "cKDKYKKGGGGGGYKDKc",
        "cKDKYKKKKKKKKYKDKc",
        "cKDKYCCCCCCKKYKDKc",
        "cKDKYKKCCCKKKYKDKc",
        "cKDKYYYYYYYYYYKDKc",
        "cKDDDDDDDDDDDDDDKc",
        "cKKKKKKKKKKKKKKKKc",
        "cKKKKKKKKKKKKKKKKc",
        "cKKKKKKKKKKKKKKKKc",
        ".cKKKKKKKKKKKKKKc.",
        "..ccccCCCCCCcccc..",
    ]

    return [
        ("mg_tab_diag", 18, 18, build_neon_tab_icon_18(diag_art, base_pal)),
        ("mg_tab_grab", 18, 18, build_neon_tab_icon_18(grab_art, base_pal)),
        ("mg_tab_extr", 18, 18, build_neon_tab_icon_18(extr_art, base_pal)),
        ("mg_tab_clds", 18, 18, build_neon_tab_icon_18(clds_art, base_pal)),
        ("mg_tab_mover", 18, 18, build_neon_tab_icon_18(mover_art, base_pal)),
    ]


def main() -> None:
    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    if len(sys.argv) >= 5:
        sheet_path = sys.argv[2]
        out_hdr, out_bmp = sys.argv[3:5]
        out_png = sys.argv[5] if len(sys.argv) >= 6 else None
    elif len(sys.argv) >= 4:
        sheet_path, out_hdr, out_bmp = sys.argv[1:4]
        out_png = sys.argv[4] if len(sys.argv) >= 5 else None
    else:
        sheet_path = os.path.join(repo_root, "public", "assets", "aistudio", "1798694834772_be9a99df.jpg")
        out_hdr = os.path.join(repo_root, "nds-slot2-flasher", "source", "mg_assets.h")
        out_bmp = os.path.join(repo_root, "nds-slot2-flasher", "icon.bmp")
        out_png = os.path.join(repo_root, "nds-slot2-flasher", "icon_transparent.png")

    os.makedirs(os.path.dirname(out_hdr), exist_ok=True)
    os.makedirs(os.path.dirname(out_bmp), exist_ok=True)

    # 1. Load official 2304x1728 Murphy Games UI Asset Sheet
    sw, sh, sheet_rgb = load_image_rgb(sheet_path)
    assert sw == 2304 and sh == 1728, f"Expected 2304x1728 sheet, got {sw}x{sh}"

    # 2. Classic glowing-green gamepad icon with crisp neon-green 'GF' (GBA Flasher) badge
    emb_w, emb_h, emb_rgba = extract_classic_gamepad_gf_rgba(sheet_rgb, sw)
    icon32_rgba = resize_rgba_preserve_aspect(emb_rgba, emb_w, emb_h, 32, 32, stretch=False)
    write_nds_icon_bmp(icon32_rgba, out_bmp)

    if out_png:
        png256 = resize_rgba_preserve_aspect(emb_rgba, emb_w, emb_h, 256, 256, stretch=False)
        save_rgba_png(png256, 256, 256, out_png)

    app_icon24_rgba = resize_rgba_preserve_aspect(emb_rgba, emb_w, emb_h, 24, 24, stretch=False)
    app_icon24_px = rgba_to_nds_sprite(app_icon24_rgba, 24, 24, alpha_cut=135)

    logo_w, logo_h, logo_rgba = extract_region_rgba(
        sheet_rgb, sw, 756, 434, 1716, 600, (40, 41, 71), 30, keep_interior=False, circle_mask=None, trim_to_fg=True
    )
    logo_small_rgba = resize_rgba_preserve_aspect(logo_rgba, logo_w, logo_h, 136, 22, stretch=False)
    logo_px = rgba_to_nds_sprite(logo_small_rgba, 136, 22, alpha_cut=115)

    sheet_specs = [
        ("mg_btn_a", 748, 1358, 846, 1456, (41, 42, 72), 30, True, (796.5, 1406.0, 45.5), 12, 12, False),
        ("mg_btn_b", 830, 1438, 928, 1536, (41, 42, 72), 30, True, (878.5, 1486.0, 45.5), 12, 12, False),
        ("mg_btn_x", 666, 1438, 764, 1536, (41, 42, 72), 30, True, (714.0, 1486.5, 45.5), 12, 12, False),
        ("mg_btn_y", 748, 1520, 846, 1618, (41, 42, 72), 30, True, (796.0, 1569.0, 45.5), 12, 12, False),
        ("mg_icon_pad", 1430, 1358, 1542, 1465, (42, 43, 72), 26, True, None, 16, 16, False),
        ("mg_icon_cart", 1592, 1358, 1702, 1465, (42, 43, 72), 26, True, None, 16, 16, False),
        ("mg_icon_dir", 1752, 1358, 1864, 1465, (42, 43, 72), 26, True, None, 16, 16, False),
        ("mg_icon_sd", 1912, 1358, 2022, 1465, (42, 43, 72), 26, True, None, 16, 16, False),
        ("mg_icon_dump", 1412, 948, 1558, 1094, (44, 45, 75), 26, True, None, 18, 18, False),
        ("mg_icon_gear", 1848, 948, 1990, 1090, (44, 45, 75), 26, True, None, 18, 18, False),
        ("mg_icon_bat", 1590, 1510, 1704, 1616, (44, 45, 75), 26, True, None, 16, 11, False),
        ("mg_icon_ok", 1912, 1510, 2024, 1616, (44, 45, 75), 26, True, None, 14, 14, False),
        ("mg_icon_warn", 2070, 1510, 2184, 1616, (44, 45, 75), 26, True, None, 16, 16, False),
    ]

    all_sprites: list[tuple[str, int, int, list[int]]] = [
        ("mg_logo_banner", 136, 22, logo_px),
        ("mg_app_icon", 24, 24, app_icon24_px),
    ]

    for name, x0, y0, x1, y1, bg_ref, tol, keep_int, cmask, out_w, out_h, stretch in sheet_specs:
        rw, rh, full_rgba = extract_region_rgba(
            sheet_rgb, sw, x0, y0, x1, y1, bg_ref, tol, keep_interior=keep_int, circle_mask=cmask, trim_to_fg=True
        )
        small_rgba = resize_rgba_preserve_aspect(full_rgba, rw, rh, out_w, out_h, stretch=stretch)
        pixels = rgba_to_nds_sprite(small_rgba, out_w, out_h, alpha_cut=115)
        all_sprites.append((name, out_w, out_h, pixels))

    # 3. Add crisp obsidian/charcoal neon-accented 18x18 tab icons
    all_sprites.extend(generate_obsidian_tab_icons())

    lines = [
        "#ifndef MG_ASSETS_H",
        "#define MG_ASSETS_H",
        "",
        "#include <stdint.h>",
        "",
        "/* Auto-generated Murphy Games GBA Flasher v2.2 NDS ARGB1555 sprites (0x0000 = transparent) */",
        "",
    ]

    for name, w, h, pixels in all_sprites:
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

    print(f"Generated {out_hdr} ({len(all_sprites)} sprites), {out_bmp}, png={out_png}")


if __name__ == "__main__":
    main()
