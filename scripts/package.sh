#!/usr/bin/env bash
# Empaqueta el build de Indax en dist/indax-<version>-linux-x64.tar.gz + sha256.
# Variables: INDAX_WORK (defecto <repo>/.work), INDAX_VERSION (defecto: de chrome/VERSION)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="${INDAX_WORK:-$ROOT/.work}"
SRC="$WORK/chromium/src"
OUT_DIR="$SRC/out/Indax"

[[ -x "$OUT_DIR/chrome" ]] || { echo "Indax: falta $OUT_DIR/chrome — compila primero (scripts/build.sh)" >&2; exit 1; }

VERSION="${INDAX_VERSION:-}"
if [[ -z "$VERSION" && -f "$SRC/chrome/VERSION" ]]; then
  VERSION="$(awk -F= '/^(MAJOR|MINOR|BUILD|PATCH)=/{printf "%s.", $2} END{print ""}' "$SRC/chrome/VERSION" | sed 's/\.$//')"
fi
VERSION="${VERSION:-dev}"

STAGE="$ROOT/dist/indax-$VERSION-linux-x64"
rm -rf "$STAGE"
mkdir -p "$STAGE"
# Paquete autocontenido minimo: binario + recursos del out dir + assets Indax.
cp -a "$OUT_DIR/chrome" "$OUT_DIR/chrome_sandbox" "$STAGE/" 2>/dev/null || cp -a "$OUT_DIR/chrome" "$STAGE/"
cp -a "$OUT_DIR/"*.pak "$OUT_DIR/"*.bin "$OUT_DIR/"*.dat "$STAGE/" 2>/dev/null || true
cp -a "$OUT_DIR/locales" "$OUT_DIR/resources" "$STAGE/" 2>/dev/null || true
cp "$ROOT/assets/indax.svg" "$STAGE/indax.svg"
printf 'Indax %s\nTema+NTP: usa launcher/indax.sh o --load-extension\n' "$VERSION" > "$STAGE/LEEME.txt"

echo "Indax: creando tarball..."
tar -czf "$ROOT/dist/indax-$VERSION-linux-x64.tar.gz" -C "$ROOT/dist" "indax-$VERSION-linux-x64"
(cd "$ROOT/dist" && sha256sum "indax-$VERSION-linux-x64.tar.gz" > "indax-$VERSION-linux-x64.tar.gz.sha256")
rm -rf "$STAGE"
echo "Listo: dist/indax-$VERSION-linux-x64.tar.gz (+ .sha256)"
