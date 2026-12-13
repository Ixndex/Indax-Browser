# Auto-actualización (Tauri)

Indax se actualiza solo desde las releases de GitHub, con paquetes
**firmados** (minisign vía `tauri-plugin-updater`).

## Cómo funciona en la app

1. Al arrancar, el backend Rust comprueba en segundo plano si hay una
   versión más nueva en el endpoint configurado
   (`plugins.updater.endpoints` en `app-tauri/src-tauri/tauri.conf.json`:
   `releases/latest/download/latest.json`).
2. Si la hay, la toolbar muestra una pill **«⬆ Actualizar a vX.y.z»**;
   no se instala nada sin que pulses.
3. Al pulsarla, el comando `install_update` descarga el artefacto,
   **verifica la firma** con la clave pública embebida, lo instala y
   relanza la app (en Windows el instalador NSIS reinicia solo).

Por plataforma:

- **Linux**: la auto-actualización aplica a la **AppImage** instalada.
  Los paquetes `.deb`/`.rpm`/pacman se firman igual (hay `.sig`), pero
  se actualizan con tu gestor de paquetes, no desde dentro de la app.
- **Windows/macOS**: artefactos NSIS/DMG generados por la CI
  (`.github/workflows/release-tauri.yml`), sin firmar con certificado
  comercial: pueden aparecer avisos de SmartScreen/Gatekeeper normales
  en software no firmado por la tienda.

## Clave de firma (privada: NUNCA en git)

La clave vive solo en local/CI (los `*.key` están en `.gitignore`):

```bash
cd app-tauri
npx tauri signer generate --write-keys ~/.indax-updater.key --password "" --ci
#            la clave pública resultante va en tauri.conf.json (plugins.updater.pubkey)
```

> **Caso real (0.1.4):** la clave inicial se perdió al limpiar `/tmp`
> donde vivía. Se generó una nueva (pubkey en `tauri.conf.json` desde
> la 0.1.4) y la privada se guarda ahora en el workspace como
> `.indax-updater.key` (ignorado por git). Las instalaciones con la
> pubkey anterior no auto-actualizarán a la 0.1.4: actualización
> manual una vez. Moraleja: respalda la clave en un gestor de
> contraseñas Y en los secrets de GitHub, no solo en disco temporal.

- **Si pierdes la clave privada**, las apps ya instaladas no podrán
  verificar updates futuros: habrá que distribuir una release nueva
  **sin** auto-update sobre la anterior (nueva clave pública) y que los
  usuarios actualicen a mano una vez. Guárdala con backup seguro.
- En GitHub Actions define los secrets del repo:
  - `TAURI_SIGNING_PRIVATE_KEY` = contenido del fichero de clave privada
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` = su contraseña (vacío si no tiene)

  ```bash
  gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.indax-updater.key
  ```

  Sin esos secretos, la CI compila **sin firmar** (el workflow des-setea
  las variables vacías antes de compilar) y no genera artefactos de
  auto-actualización para esas plataformas.
- Build local firmada:
  `TAURI_SIGNING_PRIVATE_KEY=~/.indax-updater.key npm run build`
  (genera los `.sig` junto a cada instalador).

## Publicar una actualización

1. Sube la versión (package.json + Cargo.toml + tauri.conf.json) y commitea.
2. Empaqueta con la build firmada (en local o deja que la CI lo haga al
   etiquetar `vX.Y.Z`).
3. Genera `latest.json` y súbelo **junto a los artefactos** en la Release:

```bash
cd app-tauri
node scripts/make-latest-json.mjs --tag vX.Y.Z \
  --bundle-dir src-tauri/target/release/bundle --out latest.json
gh release create vX.Y.Z --title "Indax vX.Y.Z" \
  --notes-file ../CHANGELOG.md \
  src-tauri/target/release/bundle/deb/*.deb \
  src-tauri/target/release/bundle/appimage/*.AppImage \
  src-tauri/target/release/bundle/**/*.sig latest.json
```

La CI (`release-tauri.yml`) hace justo esto al pushear un tag `v*`:
compila en Linux/Windows/macOS, junta las firmas de todas las plataformas,
genera `latest.json` + `SHA256SUMS.txt` y los sube a la Release del tag.

> **Ojo:** esas releases quedan en el repo **privado**, y el updater de
> una app instalada no puede descargarlas (GitHub exige auth). Por eso el
> endpoint configurado apunta al repo **público** `Ixndex/Indax-Releases`:
> hay que espejar cada release ahí.

## Espejar la release al repo público (Indax-Releases)

El repo público solo publica binarios; el endpoint del updater es
`https://github.com/Ixndex/Indax-Releases/releases/latest/download/latest.json`.
Para espejar una versión (con **tu** sesión de `gh`, porque el token del
codespace de desarrollo solo tiene permiso sobre el repo privado y dará
403 en el público):

```bash
gh auth login   # tu cuenta, con permiso en ambos repos
./scripts/publish-public-release.sh vX.Y.Z
```

El script descarga los artefactos de la release privada, regenera
`latest.json` con las URLs públicas, crea/actualiza la release pública y
verifica el endpoint sin autenticación. Alternativa manual: en
<https://github.com/Ixndex/Indax-Releases/releases/new> crea el tag,
pega las notas del `CHANGELOG.md` y sube los 16 archivos (artefactos +
`.sig` + `latest.json` + `SHA256SUMS.txt`).

## Problemas frecuentes

- **La pill nunca aparece**: el chequeo es silencioso si falla (mira el log
  del proceso, líneas `[indax] …`). Causas típicas: `latest.json` no está
  en la release *latest* de GitHub, o la versión anunciada no es mayor
  (semver) que la instalada.
- **Firma no válida al instalar**: la clave privada usada para firmar no
  corresponde a la pública de `tauri.conf.json` de la app instalada.
- **Linux .deb no se auto-actualiza**: escríbelo como AppImage si quieres
  auto-update en Linux (ver arriba).
