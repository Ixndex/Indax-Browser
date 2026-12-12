#!/usr/bin/env bash
# Descarga Chromium con depot_tools y aplica los parches Indax.
# Variables:
#   CHROMIUM_TAG   tag/branch a usar (vacio = el que trae `fetch`)
#   INDAX_WORK     carpeta de trabajo (defecto: <repo>/.work)
# Requiere: ~40 GB de descarga + >=80 GB libres tras build. Ver docs/BUILD.md
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="${INDAX_WORK:-$ROOT/.work}"
SRC="$WORK/chromium/src"
TOOLS="$WORK/depot_tools"

mkdir -p "$WORK"
if [[ ! -d "$TOOLS" ]]; then
  echo "Indax: clonando depot_tools..."
  git clone --depth 1 https://chromium.googlesource.com/chromium/tools/depot_tools.git "$TOOLS"
fi
export PATH="$TOOLS:$PATH"

if [[ ! -d "$SRC" ]]; then
  echo "Indax: fetch de Chromium (esto tarda; ~40 GB)..."
  mkdir -p "$WORK/chromium"
  (cd "$WORK/chromium" && fetch --nohooks chromium)
fi

cd "$SRC"
if [[ -n "${CHROMIUM_TAG:-}" ]]; then
  echo "Indax: checkout $CHROMIUM_TAG"
  git checkout "$CHROMIUM_TAG"
  gclient sync --nohooks -D
else
  gclient sync --nohooks
fi

echo "Indax: aplicando parches de branding/paleta..."
python3 "$ROOT/patches/apply_indax.py" --src "$SRC"

echo
echo "Listo. Siguiente paso:"
echo "  scripts/build.sh            # compila out/Indax (varias horas)"
echo "  scripts/package.sh          # empaqueta dist/indax-*.tar.gz"
