#!/usr/bin/env python3
"""Genera assets de Indax desde palette/indax-palette.json (fuente unica).

Emite:
  palette/indax.css                  variables CSS
  assets/indax.svg                   icono vectorial
  assets/icons/indax-{16..512}.png   iconos raster (requieren Pillow)
  theme/manifest.json                tema Chromium (GENERADO, no editar a mano)
  theme/icons/, extensions/indax-newtab/icons/   copias de iconos

Icono Indax: solo un circulo y dentro "Ix" en Times New Roman
(font-family con fallback Liberation Serif / Times), fondo TRANSPARENTE.
El menta del icono es --indax-mint de la paleta.

Uso: python3 scripts/generate_assets.py   (pip install pillow para los PNG)
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PALETTE = json.loads((ROOT / "palette/indax-palette.json").read_text())
C = PALETTE["colors"]

# Fuentes serif tipo Times, en orden de preferencia (la real si el sistema la
# tiene instalada —msttcorefonts—, si no el clon metrico Liberation Serif,
# si no DejaVu Serif). En SVG se pide siempre 'Times New Roman' primero.
FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/msttcorefonts/times.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
]


def rgb(hexc):
    h = hexc.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def rgba_css(hexc, a):
    r, g, b = rgb(hexc)
    return f"rgba({r}, {g}, {b}, {a})"


# ---------------------------------------------------------------- CSS
def write_css():
    b, m, t, s = C["black"], C["mint"], C["text"], C["semantic"]
    lines = [
        "/* GENERADO por scripts/generate_assets.py desde palette/indax-palette.json */",
        ":root {",
        f"  --indax-black: {b['pure']};",
        f"  --indax-abyss: {b['abyss']};",
        f"  --indax-panel: {b['panel']};",
        f"  --indax-raised: {b['raised']};",
        f"  --indax-elevated: {b['elevated']};",
        f"  --indax-hover: {b['hover']};",
        f"  --indax-mint: {m['primary']};",
        f"  --indax-mint-bright: {m['bright']};",
        f"  --indax-mint-soft: {m['soft']};",
        f"  --indax-mint-deep: {m['deep']};",
        f"  --indax-mint-dark: {m['dark']};",
        f"  --indax-text: {t['primary']};",
        f"  --indax-text-secondary: {t['secondary']};",
        f"  --indax-text-muted: {t['muted']};",
        f"  --indax-text-disabled: {t['disabled']};",
        f"  --indax-warning: {s['warning']};",
        f"  --indax-danger: {s['danger']};",
        f"  --indax-info: {s['info']};",
        f"  --indax-border: {rgba_css(m['soft'], 0.14)};",
        f"  --indax-border-strong: {rgba_css(m['primary'], 0.38)};",
        f"  --indax-glow: {rgba_css(m['primary'], 0.16)};",
        "}",
        "",
    ]
    css = "\n".join(lines)
    (ROOT / "palette/indax.css").write_text(css)
    print("palette/indax.css")
    ext_css = ROOT / "extensions/indax-newtab/indax.css"
    if ext_css.parent.exists():
        ext_css.write_text(css)
        print("extensions/indax-newtab/indax.css")


# ---------------------------------------------------------------- SVG
def write_svg():
    mint = C["mint"]["primary"]
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Indax">
  <circle cx="256" cy="256" r="168" fill="none" stroke="{mint}" stroke-width="36"/>
  <text x="256" y="262" text-anchor="middle" dominant-baseline="central"
        font-family="'Times New Roman', 'Liberation Serif', Times, serif"
        font-size="250" fill="{mint}">Ix</text>
</svg>
"""
    (ROOT / "assets").mkdir(parents=True, exist_ok=True)
    (ROOT / "assets/indax.svg").write_text(svg)
    print("assets/indax.svg")


# ---------------------------------------------------------------- PNG (Pillow)
def _find_font_file():
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            return path
    return None


def icon_png(size):
    """Circulo menta + 'Ix' Times sobre fondo transparente (supersampled 4x)."""
    from PIL import Image, ImageDraw, ImageFont

    ss = 4
    canvas = size * ss
    img = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    mint = (*rgb(C["mint"]["primary"]), 255)

    # Circulo (mismas proporciones que el SVG: r=168/512, stroke=36/512)
    r = 168 / 512 * canvas
    cx = cy = canvas / 2
    width = max(1, round(36 / 512 * canvas))
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], outline=mint, width=width)

    # 'Ix' en Times
    font_file = _find_font_file()
    if font_file is None:
        raise RuntimeError(
            "sin fuente serif tipo Times (instala fonts-liberation o msttcorefonts)")
    font_size = round(250 / 512 * canvas)
    font = ImageFont.truetype(font_file, font_size)
    bbox = draw.textbbox((0, 0), "Ix", font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    draw.text((cx - tw / 2 - bbox[0], cy - th / 2 - bbox[1]), "Ix",
              font=font, fill=mint)

    return img.resize((size, size), Image.LANCZOS)


def write_icons():
    try:
        import PIL  # noqa: F401
    except ImportError:
        print("aviso: Pillow no instalado — PNG omitidos (pip install pillow)",
              file=sys.stderr)
        return
    sizes = [16, 32, 48, 64, 128, 192, 256, 512]
    dirs = [ROOT / "assets/icons", ROOT / "theme/icons",
            ROOT / "extensions/indax-newtab/icons"]
    for d in dirs:
        d.mkdir(parents=True, exist_ok=True)
    for s in sizes:
        img = icon_png(s)
        img.save(ROOT / f"assets/icons/indax-{s}.png")
        print(f"assets/icons/indax-{s}.png")
        if s in (16, 48, 128):
            name = {16: "icon-16.png", 48: "icon-48.png", 128: "icon-128.png"}[s]
            for d in dirs[1:]:
                img.save(d / name)


# ---------------------------------------------------------------- Tema Chromium
def write_theme_manifest():
    b, m, t = C["black"], C["mint"], C["text"]
    manifest = {
        "manifest_version": 3,
        "name": "Indax — Verde Menta sobre Negro Puro",
        "description": "Tema oscuro Indax: negro puro (#000000) con acentos verde menta. "
                       "Generado desde palette/indax-palette.json por scripts/generate_assets.py.",
        "version": "1.0.0",
        "icons": {"16": "icons/icon-16.png", "48": "icons/icon-48.png",
                  "128": "icons/icon-128.png"},
        "theme": {
            "colors": {
                "frame": list(rgb(b["pure"])),
                "frame_inactive": list(rgb(b["abyss"])),
                "toolbar": list(rgb(b["abyss"])),
                "background_tab": list(rgb(b["panel"])),
                "button_background": list(rgb(b["elevated"])),
                "tab_text": list(rgb(t["primary"])),
                "tab_background_text": list(rgb(t["secondary"])),
                "bookmark_text": list(rgb(m["soft"])),
                "ntp_background": list(rgb(b["pure"])),
                "ntp_text": list(rgb(t["primary"])),
                "ntp_link": list(rgb(m["primary"])),
                "ntp_link_underline": list(rgb(m["deep"])),
                "omnibox_background": list(rgb(b["raised"])),
                "omnibox_text": list(rgb(t["primary"])),
            },
            "properties": {"ntp_background_alignment": "bottom",
                           "ntp_background_repeat": "no-repeat"},
        },
    }
    (ROOT / "theme").mkdir(parents=True, exist_ok=True)
    (ROOT / "theme/manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    print("theme/manifest.json")


if __name__ == "__main__":
    write_css()
    write_svg()
    write_icons()
    write_theme_manifest()
    print("OK assets generados")
