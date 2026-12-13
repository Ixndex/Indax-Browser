#!/usr/bin/env bash
# Espeja una release en el repo público Ixndex/Indax-Releases.
# NOTA (0.1.8): el repo Ixndex/Indax-Browser ya es público y el updater
# descarga de ahí directamente; este espejado queda como redundancia
# opcional y como puente para instalaciones <=0.1.7, cuyo endpoint
# embebido apunta a Indax-Releases.
#
# Uso (con TU sesión de gh, no la del codespace — el token del codespace
# solo tiene permiso sobre el repo privado y da 403 en el público):
#
#   gh auth login
#   ./scripts/publish-public-release.sh v0.1.7
#
# Descarga los artefactos de la release privada, regenera latest.json
# apuntando a las URLs públicas y crea (o actualiza) la release pública.
set -euo pipefail

TAG="${1:?uso: publish-public-release.sh vX.Y.Z}"
SRC_REPO="Ixndex/Indax-Browser"
PUB_REPO="Ixndex/Indax-Releases"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ASSETS="$TMP/assets"
mkdir -p "$ASSETS"

echo ">> Descargando artefactos de $SRC_REPO@$TAG"
gh release download "$TAG" --repo "$SRC_REPO" --dir "$ASSETS"

echo ">> Regenerando latest.json con URLs publicas"
node "$ROOT/app-tauri/scripts/make-latest-json.mjs" \
  --tag "$TAG" --bundle-dir "$ASSETS" --out "$ASSETS/latest.json"

VER="${TAG#v}"
echo ">> Notas de release desde CHANGELOG.md [$VER]"
awk -v ver="$VER" '
  $0 ~ "^## \\[" ver "\\]" { in_sec=1 }
  in_sec && /^## \[/ && $0 !~ ver { exit }
  in_sec { print }
' "$ROOT/CHANGELOG.md" > "$TMP/notes.md"
cat >> "$TMP/notes.md" <<EOF

## Artefactos

- **Linux x64**: \`.deb\`, \`.rpm\`, \`.tar.gz\` (firmados) y AppImage
  (canal de auto-actualización)
- **Windows**: setup NSIS + MSI, y portable en zip (\`Indax.exe\`)
- **macOS**: DMG Apple Silicon e Intel, y \`.app\` portable en zip
- \`latest.json\` (auto-updater) y \`SHA256SUMS.txt\`

El código fuente vive en el repo privado \`Ixndex/Indax-Browser\`;
este repo solo publica binarios.
EOF

if gh release view "$TAG" --repo "$PUB_REPO" >/dev/null 2>&1; then
  echo ">> La release publica ya existe: actualizando artefactos (--clobber)"
  # shellcheck disable=SC2086
  gh release upload "$TAG" --repo "$PUB_REPO" --clobber "$ASSETS"/*
else
  echo ">> Creando release publica en $PUB_REPO"
  # shellcheck disable=SC2086
  gh release create "$TAG" --repo "$PUB_REPO" \
    --title "Indax $TAG" --notes-file "$TMP/notes.md" "$ASSETS"/*
fi

echo ">> Verificando endpoint del updater (sin autenticacion):"
curl -fsSL --max-time 30 \
  "https://github.com/$PUB_REPO/releases/latest/download/latest.json" \
  | head -c 200
echo
echo "OK: $TAG publicada en https://github.com/$PUB_REPO/releases/tag/$TAG"
