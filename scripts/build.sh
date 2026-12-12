#!/usr/bin/env bash
# Compila Indax (binario `chrome`) con GN + ninja/autoninja.
# Variables:
#   INDAX_WORK     carpeta de trabajo (defecto: <repo>/.work)
#   INDAX_ARGS     config GN a usar (defecto: config/gn-args/args.gn)
#   PGO_PHASE      0 sin perfil | 1 instrumentar | 2 optimizado con perfil
#   PGO_PROFILE    ruta al .profdata (solo fase 2; ver docs/BUILD.md)
# Uso: scripts/build.sh [--pgo-phase=1|2] [--maxperf]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="${INDAX_WORK:-$ROOT/.work}"
SRC="$WORK/chromium/src"
OUT_REL="out/Indax"
ARGS_FILE="${INDAX_ARGS:-$ROOT/config/gn-args/args.gn}"
PGO_PHASE="${PGO_PHASE:-0}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --pgo-phase=*) PGO_PHASE="${1#--pgo-phase=}"; shift ;;
    --pgo-phase) PGO_PHASE="${2:?falta valor}"; shift 2 ;;
    --maxperf) ARGS_FILE="$ROOT/config/gn-args/args.gn.maxperf"; shift ;;
    *) echo "Indax build: argumento desconocido: $1" >&2; exit 2 ;;
  esac
done

[[ -d "$SRC/chrome" ]] || { echo "Indax: no existe $SRC — ejecuta primero scripts/fetch_chromium.sh" >&2; exit 1; }
[[ -f "$ARGS_FILE" ]] || { echo "Indax: falta $ARGS_FILE" >&2; exit 1; }

export PATH="$WORK/depot_tools:$PATH"
OUT_DIR="$SRC/$OUT_REL"
mkdir -p "$OUT_DIR"

# gn gen lee <out>/args.gn si existe: copiamos la config elegida.
cp "$ARGS_FILE" "$OUT_DIR/args.gn"
# Ajusta la fase PGO en la copia (el args.gn versionado queda en 0).
sed -i "s/^chrome_pgo_phase = .*/chrome_pgo_phase = $PGO_PHASE/" "$OUT_DIR/args.gn"

if [[ "$PGO_PHASE" == "2" && -n "${PGO_PROFILE:-}" ]]; then
  echo "Indax: PGO fase 2 con perfil $PGO_PROFILE"
  cp "$PGO_PROFILE" "$SRC/chrome/profiles/indax.profdata" 2>/dev/null || true
fi

echo "Indax: gn gen $OUT_REL (args: $ARGS_FILE, PGO fase $PGO_PHASE)"
gn gen "$OUT_REL" --root="$SRC"

echo "Indax: compilando (esto tarda horas en maquinas pequenas)..."
if command -v autoninja >/dev/null 2>&1; then
  autoninja -C "$OUT_DIR" chrome
else
  ninja -C "$OUT_DIR" chrome
fi

echo
echo "Listo: $OUT_DIR/chrome"
echo "Pruebalo: INDAX_BROWSER_BIN=$OUT_DIR/chrome launcher/indax.sh"
if [[ "$PGO_PHASE" == "1" ]]; then
  echo "PGO fase 1: ejecuta el binario instrumentado con tu corpus de paginas,"
  echo "luego genera el perfil y recompila con --pgo-phase=2 (docs/BUILD.md)."
fi
