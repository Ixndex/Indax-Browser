#!/usr/bin/env bash
# Instala Indax (WebKitGTK) en el menú de aplicaciones del usuario:
# genera ~/.local/share/applications/indax-webkitgtk.desktop con rutas
# absolutas a este repo (no mueve nada; desinstalar = borrar ese .desktop).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "$HERE")"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$APPS_DIR"

cat > "$APPS_DIR/indax-webkitgtk.desktop" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Indax (WebKitGTK)
GenericName=Navegador web
Comment=Indax — navegador ligero verde menta sobre negro puro (WebKitGTK)
Exec=/usr/bin/python3 $HERE/indax.py %u
Icon=$ROOT/assets/icons/indax-512.png
Terminal=false
Categories=Network;WebBrowser;
MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;
StartupWMClass=Indax
EOF

echo "Instalado: $APPS_DIR/indax-webkitgtk.desktop"
echo "Busca «Indax (WebKitGTK)» en tu menú de aplicaciones."
echo "Desinstalar: rm \"$APPS_DIR/indax-webkitgtk.desktop\""
