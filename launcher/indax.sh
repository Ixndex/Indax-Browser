#!/usr/bin/env bash
# Indax launcher — arranca Chromium/Chrome del sistema con el tema Indax,
# la nueva pestaña Indax y los flags de optimizacion del perfil elegido.
#
# Uso:
#   indax.sh [--profile=balanced|performance|battery|privacy]
#            [--no-extensions] [--dry-run] [--] [args para Chromium...]
#
# Variables:
#   INDAX_BROWSER_BIN  binario Chromium/Chrome (auto-detectado si no se fija)
#   INDAX_HOME         perfil de usuario (defecto: ~/.indax)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE_NAME="balanced"
DRY_RUN=0
LOAD_EXTENSIONS=1
EXTRA_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile=*) PROFILE_NAME="${1#--profile=}"; shift ;;
    --profile) PROFILE_NAME="${2:?falta valor de --profile}"; shift 2 ;;
    --no-extensions) LOAD_EXTENSIONS=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --version) echo "Indax launcher 1.0.0"; exit 0 ;;
    --help|-h)
      sed -n '2,12p' "${BASH_SOURCE[0]}"
      exit 0 ;;
    --) shift; EXTRA_ARGS+=("$@"); break ;;
    *) EXTRA_ARGS+=("$1"); shift ;;
  esac
done

case "$PROFILE_NAME" in
  balanced|performance|battery|privacy) ;;
  *) echo "Indax: perfil desconocido '$PROFILE_NAME' (balanced|performance|battery|privacy)" >&2; exit 2 ;;
esac

# ---------- localizar binario ----------
find_browser() {
  if [[ -n "${INDAX_BROWSER_BIN:-}" ]]; then
    if [[ -x "$INDAX_BROWSER_BIN" ]]; then echo "$INDAX_BROWSER_BIN"; return; fi
    echo "Indax: INDAX_BROWSER_BIN no es ejecutable: $INDAX_BROWSER_BIN" >&2; return 1
  fi
  # Binario Indax compilado desde Chromium (scripts/build.sh + package.sh)
  for cand in "$ROOT/dist/indax/chrome" "$ROOT/.work/chromium/src/out/Indax/chrome"; do
    if [[ -x "$cand" ]]; then echo "$cand"; return; fi
  done
  local name
  for name in chromium chromium-browser google-chrome google-chrome-stable; do
    if command -v "$name" >/dev/null 2>&1; then command -v "$name"; return; fi
  done
  return 1
}

BROWSER="$(find_browser)" || {
  echo "Indax: no se encontro Chromium/Chrome en el sistema." >&2
  echo "  Instala chromium (p. ej. 'sudo apt install chromium' o descarga Google Chrome)" >&2
  echo "  o fija INDAX_BROWSER_BIN=/ruta/al/binario" >&2
  exit 1
}

# ---------- flags del perfil ----------
FLAGS_FILE="$ROOT/config/flags/$PROFILE_NAME.flags"
[[ -f "$FLAGS_FILE" ]] || { echo "Indax: falta $FLAGS_FILE" >&2; exit 1; }
mapfile -t PROFILE_FLAGS < <(
  grep -v '^[[:space:]]*#' "$FLAGS_FILE" | grep -v '^[[:space:]]*$' || true
)

Indax_HOME_DIR="${INDAX_HOME:-$HOME/.indax}"

# ---------- comando ----------
CMD=("$BROWSER"
  "--user-data-dir=$Indax_HOME_DIR"
  "${PROFILE_FLAGS[@]}"
)

if [[ "$LOAD_EXTENSIONS" == "1" ]]; then
  EXTENSIONS=()
  [[ -f "$ROOT/theme/manifest.json" ]] && EXTENSIONS+=("$ROOT/theme")
  [[ -f "$ROOT/extensions/indax-newtab/manifest.json" ]] && EXTENSIONS+=("$ROOT/extensions/indax-newtab")
  if [[ ${#EXTENSIONS[@]} -gt 0 ]]; then
    EXT_LIST="$(IFS=,; echo "${EXTENSIONS[*]}")"
    CMD+=("--load-extension=$EXT_LIST")
  fi
fi

# URL inicial / args extra del usuario
if [[ ${#EXTRA_ARGS[@]} -gt 0 ]]; then
  CMD+=("${EXTRA_ARGS[@]}")
fi

if [[ "$DRY_RUN" == "1" ]]; then
  printf '%q ' "${CMD[@]}"
  echo
  exit 0
fi

# ---------- siembra del perfil (solo primer arranque, antes de abrir) ----------
PREFS="$Indax_HOME_DIR/Default/Preferences"
if [[ ! -f "$PREFS" ]]; then
  mkdir -p "$(dirname "$PREFS")"
  cp "$ROOT/config/profile-defaults/Preferences.template.json" "$PREFS"
  echo "Indax: perfil creado en $Indax_HOME_DIR (tema oscuro, sin Translate)"
fi

echo "Indax: $BROWSER (perfil=$PROFILE_NAME, datos=$Indax_HOME_DIR)"
exec "${CMD[@]}"
