#!/usr/bin/env python3
"""Aplica los parches Indax a un checkout de Chromium.

Robusto frente a deriva de versiones: usa reglas dirigidas (nombres de
strings/con­stantes concretos) en vez de parches de línea frágiles, es
idempotente y reporta qué aplicó / qué omitió. Con --dry-run no escribe.

Qué parchea (verificado contra el árbol de Chromium):
  1. Branding de producto "Chromium" -> "Indax" en los strings de nombre
     de chrome/app/chromium_strings.grd (IDS_PRODUCT_NAME y afines).
     NO toca los créditos "The Chromium Authors" (licencia BSD).
  2. chrome/common/chrome_constants.cc: kChromeAppName -> "Indax".
  3. Copia la paleta Indax a chrome/browser/ui/color/indax_palette.h
     (constantes kIndaxMint* listas para conectar al ChromeColorId mixer;
     ver TODO en docs/ARQUITECTURA.md).

Qué NO parchea aquí (a propósito, ver roadmap en docs/OPTIMIZACIONES.md):
  telemetría/UMA, servicios Google, NTP WebUI — requieren parches por
  versión revisados contra el tag concreto de Chromium.

Uso:
  python3 patches/apply_indax.py --src /ruta/chromium/src [--dry-run]
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PALETTE_PATH = ROOT / "palette/indax-palette.json"


class Report:
    def __init__(self):
        self.applied = []
        self.skipped = []
        self.missing = []

    def ok(self, msg):
        self.applied.append(msg)
        print(f"  [ok] {msg}")

    def skip(self, msg):
        self.skipped.append(msg)
        print(f"  [--] omitido: {msg}")

    def miss(self, msg):
        self.missing.append(msg)
        print(f"  [!!] no encontrado: {msg}")


def patch_strings_grd(src, report, dry_run):
    path = src / "chrome/app/chromium_strings.grd"
    if not path.exists():
        report.miss(f"{path.relative_to(src)} no existe (¿árbol Chromium incompleto?)")
        return
    text = path.read_text(encoding="utf-8", errors="ignore")
    changed = 0
    # Solo el contenido de estos IDS de nombre de producto.
    ids = ["IDS_PRODUCT_NAME", "IDS_SHORT_PRODUCT_NAME",
           "IDS_APP_NAME", "IDS_PRODUCT_DESCRIPTION"]
    for ids_name in ids:
        pattern = re.compile(
            r'(<string name="' + ids_name + r'"[^>]*>)Chromium(</string>)')
        text, n = pattern.subn(r"\g<1>Indax\g<2>", text)
        changed += n
    if changed:
        report.ok(f"chromium_strings.grd: {changed} string(s) de nombre -> Indax")
        if not dry_run:
            path.write_text(text, encoding="utf-8")
    elif "Indax" in text:
        report.skip("chromium_strings.grd ya dice Indax (idempotente)")
    else:
        report.miss("chromium_strings.grd: strings de nombre no localizados "
                    "(¿cambió el formato en esta versión de Chromium?)")


def patch_chrome_constants(src, report, dry_run):
    path = src / "chrome/common/chrome_constants.cc"
    if not path.exists():
        report.miss(f"{path.relative_to(src)} no existe")
        return
    text = path.read_text(encoding="utf-8", errors="ignore")
    pattern = re.compile(
        r'(kChromeAppName(\[\])?\s*=\s*")Chromium(")')
    text2, n = pattern.subn(r"\g<1>Indax\g<3>", text)
    if n:
        report.ok("chrome_constants.cc: kChromeAppName -> Indax")
        if not dry_run:
            path.write_text(text2, encoding="utf-8")
    elif '"Indax"' in text:
        report.skip("chrome_constants.cc ya dice Indax (idempotente)")
    else:
        report.miss("chrome_constants.cc: kChromeAppName no localizado")


def write_palette_header(src, report, dry_run):
    palette = json.loads(PALETTE_PATH.read_text())
    c = palette["colors"]

    def hexarg(h):
        h = h.lstrip("#")
        return "0x" + h.upper()

    lines = [
        "/* Indax — paleta verde menta sobre negro puro.",
        " * GENERADO por patches/apply_indax.py desde palette/indax-palette.json.",
        " * TODO (fork): registrar estos colores en el ChromeColorId mixer",
        " * (chrome/browser/ui/color/) para que el tema sea nativo del binario.",
        " * Copyright (c) 2026 Ixndex — MIT. Chromium sigue bajo licencia BSD. */",
        "#ifndef CHROME_BROWSER_UI_COLOR_INDAX_PALETTE_H_",
        "#define CHROME_BROWSER_UI_COLOR_INDAX_PALETTE_H_",
        "",
        "#include <cstdint>",
        "",
        "namespace indax_palette {",
    ]
    flat = {}
    for group, entries in c.items():
        for name, hexval in entries.items():
            flat[f"k{group.capitalize()}{name.capitalize()}"] = hexval
    # Nombres legibles y estables:
    named = {
        "kBlackPure": c["black"]["pure"], "kBlackAbyss": c["black"]["abyss"],
        "kBlackPanel": c["black"]["panel"], "kBlackRaised": c["black"]["raised"],
        "kBlackElevated": c["black"]["elevated"], "kBlackHover": c["black"]["hover"],
        "kMintPrimary": c["mint"]["primary"], "kMintBright": c["mint"]["bright"],
        "kMintSoft": c["mint"]["soft"], "kMintDeep": c["mint"]["deep"],
        "kMintDark": c["mint"]["dark"],
        "kTextPrimary": c["text"]["primary"], "kTextSecondary": c["text"]["secondary"],
        "kTextMuted": c["text"]["muted"], "kTextDisabled": c["text"]["disabled"],
    }
    for const_name, hexval in named.items():
        lines.append(f"inline constexpr std::uint32_t {const_name} = {hexarg(hexval)};  // {hexval}")
    lines += ["}  // namespace indax_palette", "",
              "#endif  // CHROME_BROWSER_UI_COLOR_INDAX_PALETTE_H_", ""]
    dest = src / "chrome/browser/ui/color/indax_palette.h"
    content = "\n".join(lines)
    if dest.exists() and dest.read_text() == content:
        report.skip("indax_palette.h ya estaba actualizado")
        return
    report.ok(f"paleta -> {dest.relative_to(src)}")
    if not dry_run:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(content)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--src", required=True, help="checkout de Chromium (src/)")
    ap.add_argument("--dry-run", action="store_true", help="no escribir cambios")
    args = ap.parse_args(argv)

    src = Path(args.src).resolve()
    if not (src / "chrome").is_dir():
        print(f"Indax: {src} no parece un checkout de Chromium (falta chrome/)", file=sys.stderr)
        return 2

    print(f"Indax: parcheando {src} {'(dry-run)' if args.dry_run else ''}")
    report = Report()
    patch_strings_grd(src, report, args.dry_run)
    patch_chrome_constants(src, report, args.dry_run)
    write_palette_header(src, report, args.dry_run)
    print(f"Indax: {len(report.applied)} aplicado(s), {len(report.skipped)} omitido(s), "
          f"{len(report.missing)} no encontrado(s)")
    return 1 if report.missing else 0


if __name__ == "__main__":
    sys.exit(main())
