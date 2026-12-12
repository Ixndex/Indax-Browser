#!/usr/bin/env bash
# Verifica si la máquina puede compilar Chromium completo.
# Uso: scripts/check_env.sh [--strict]   (--strict sale con error si no llega)
set -uo pipefail

STRICT=0
[[ "${1:-}" == "--strict" ]] && STRICT=1

fail=0
warn() { echo "  [aviso] $1"; }
bad()  { echo "  [error] $1"; fail=1; }
ok()   { echo "  [ok]    $1"; }

echo "== Entorno Indax / Chromium =="
echo "  SO: $(uname -s) $(uname -m)"

# --- RAM ---
if [[ -r /proc/meminfo ]]; then
  ram_kb=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)
  ram_gb=$(( ram_kb / 1024 / 1024 ))
else
  ram_gb=0
fi
if [[ "$ram_gb" -ge 32 ]]; then ok "RAM: ${ram_gb} GB (>=32 GB recomendado)"
elif [[ "$ram_gb" -ge 16 ]]; then ok "RAM: ${ram_gb} GB (minimo viable, enlazar con concurrent_links=2)"
else bad "RAM: ${ram_gb} GB — compilar Chromium necesita >=16 GB (ideal 32 GB+)"; fi

# --- Disco libre (en el directorio del repo) ---
free_gb=$(df -P . | awk 'NR==2{print int($4/1024/1024)}')
if [[ "$free_gb" -ge 80 ]]; then ok "Disco libre: ${free_gb} GB (>=80 GB)"
else bad "Disco libre: ${free_gb} GB — Chromium + out/ necesita ~60-100 GB libres"; fi

# --- CPU ---
cores=$(nproc 2>/dev/null || echo 0)
if [[ "$cores" -ge 8 ]]; then ok "CPU: $cores nucleos"
else warn "CPU: $cores nucleos — compila, pero tardara horas (1 nucleo ~ 6-10 h)"; fi

# --- Herramientas ---
version_of() { "$1" --version 2>/dev/null | head -1 || true; }
for tool in git python3; do
  if command -v "$tool" >/dev/null 2>&1; then ok "$tool: $(version_of $tool)"
  else bad "$tool no encontrado"; fi
done

if [[ -x "$HOME/.cache/depot_tools/gclient" || -d "$(dirname "$0")/../.tools/depot_tools" ]]; then
  ok "depot_tools: presente"
else
  warn "depot_tools: ausente — scripts/fetch_chromium.sh lo descarga solo"
fi

echo
if [[ "$fail" == "1" ]]; then
  echo "RESULTADO: esta maquina NO puede compilar Chromium completo."
  echo "Si puedes: usa el prototipo (launcher/indax.sh) o un runner grande/CI."
  [[ "$STRICT" == "1" ]] && exit 1
  exit 0
fi
echo "RESULTADO: listo para compilar. Siguiente paso: scripts/fetch_chromium.sh"
