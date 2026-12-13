# Indax Browser

Navegador web propio construido sobre **Chromium**, con identidad visual
**verde menta sobre negro puro**, compilado y lanzado con todas las
optimizaciones sensatas: LTO fino, PGO, sin símbolos, sin telemetría de marca,
rasterización GPU y decodificación de vídeo por hardware.

![Icono Indax](assets/icons/indax-128.png)

> **Estado actual (honesto):** prototipo Indax **ejecutable ya** sobre cualquier
> Chromium/Chrome instalado (tema + nueva pestaña + launcher optimizado) y
> **pipeline completo de compilación** (fetch de Chromium → parches de marca/paleta
> → build con `args.gn` optimizado → paquete `.tar.gz`). La compilación completa
> necesita una máquina con ≥16 GB RAM y ~100 GB libres — compruébalo con
> `./scripts/check_env.sh`. Ver [docs/BUILD.md](docs/BUILD.md).

## Paleta

| | HEX |
|---|---|
| Fondo (negro puro) | `#000000` |
| Superficies | `#020604` → `#0E2417` |
| Esmeralda profesional (acento) | `#34D399` |
| Menta pastel | `#A7F3D0` |
| Texto principal | `#E8FFF3` |

Contraste medido: esmeralda `#34D399` sobre negro puro = **10.9:1** (AAA).
Paleta completa y mapping del tema: [docs/PALETA.md](docs/PALETA.md).

## Inicio rápido — prototipo (sin compilar)

Necesitas Chromium o Chrome instalado en el sistema.

```bash
./launcher/indax.sh                       # perfil equilibrado
./launcher/indax.sh --profile=performance # máximo rendimiento
./launcher/indax.sh --profile=battery     # ahorro de batería
./launcher/indax.sh --profile=privacy     # sin sync, sin pings
./launcher/indax.sh --dry-run             # ver el comando exacto que lanzaría
```

Qué hace: arranca tu Chromium con el **tema Indax** (negro puro + menta),
la **nueva pestaña Indax** (reloj, buscador DuckDuckGo por defecto, accesos
directos editables), los **flags de optimización** del perfil elegido y un
**perfil propio** en `~/.indax` ya con dark mode y sin servicio de traducción.

Para elegir otro binario: `INDAX_BROWSER_BIN=/ruta/a/chrome ./launcher/indax.sh`.

## Alternativa ligera — Indax Electron (sin compilar Chromium)

App instalable con motor Chromium **sin** construir Chromium entero:
reutiliza la nueva pestaña y la paleta de este repo. Build en segundos.

```bash
cd app-electron
npm install
npm start          # arranca Indax (pestañas, omnibox, atajos Ctrl+T/W/L/R)
npm run dist       # instaladores AppImage/.deb · NSIS (Windows) · DMG (macOS)
```

Comparativa completa de alternativas (CEF, Servo, Ladybird, fork…):
[docs/ALTERNATIVAS.md](docs/ALTERNATIVAS.md).

### Alternativa principal ligera — Indax Tauri (multiplataforma)

La opción recomendada hoy: Rust + WebView del sistema (WebKitGTK/WebView2/
WKWebView). Binario release medido de **6,7 MB** (LTO + strip), con pestañas
reales y la misma NTP/paleta.

```bash
cd app-tauri
npm install && npm run sync
cargo build --release --manifest-path src-tauri/Cargo.toml
./src-tauri/target/release/indax
```

Variante Linux-first sin compilar: **Indax WebKitGTK** (Python + WebKitGTK
del sistema): `./app-webkitgtk/run.sh` (requiere `python3-gi` y
`gir1.2-webkit2-4.1`).

**Sincronización local (mini-backend):** `node sync-server/server.mjs`
guarda tu perfil en tu red local (sin nube); en la NTP, cuenta →
«Mini-backend local» con la URL y clave que imprime el servidor.
Detalle y seguridad en [sync-server/README.md](sync-server/README.md).

## Compilar Indax desde Chromium (fork completo)

```bash
./scripts/check_env.sh              # ¿puede esta máquina con Chromium?
./scripts/fetch_chromium.sh         # descarga Chromium + parches Indax
./scripts/build.sh                  # compila con LTO fino (PGO: ver BUILD.md)
./scripts/package.sh                # -> dist/indax-<ver>-linux-x64.tar.gz
INDAX_BROWSER_BIN=.work/chromium/src/out/Indax/chrome ./launcher/indax.sh
```

Guía completa (requisitos, PGO en 2 fases, CI, problemas típicos):
[docs/BUILD.md](docs/BUILD.md).

## Optimizaciones (resumen)

- **Compilación:** `is_official_build`, ThinLTO, PGO, `symbol_level=0`,
  sin marca/API keys de Google, códecs completos + Widevine.
- **Runtime:** GPU rasterization, zero-copy, vídeo por hardware,
  Canvas OOP rasterization, descargas paralelas, cachés acotadas,
  sin breakpad ni telemetría de fondo.
- **Privacidad:** sin `is_chrome_branded`, perfil oscuro sin Translate,
  perfil `privacy` sin sync/pings/filtración WebRTC.

Detalle medida a medida, con riesgos y roadmap de parches:
[docs/OPTIMIZACIONES.md](docs/OPTIMIZACIONES.md).

## Estructura

```
palette/      Paleta menta/negro (JSON = fuente única) + CSS generado
assets/       Icono Indax (SVG + PNG)
theme/        Tema Chromium (generado desde la paleta)
extensions/   Nueva pestaña Indax
launcher/     indax.sh — arranque optimizado
config/       flags/*.flags · gn-args/ · profile-defaults/
patches/      apply_indax.py — branding/paleta sobre Chromium
scripts/      check_env · fetch_chromium · build · package · generate_assets
docs/         PALETA · OPTIMIZACIONES · ARQUITECTURA · BUILD
tests/        make test
```

Regenerar tema/iconos/CSS desde la paleta (tras editar el JSON):

```bash
python3 scripts/generate_assets.py
```

## Tests

```bash
make test
```

Valida: manifiestos JSON, contraste WCAG de la paleta, que el tema generado
coincide con la paleta, iconos PNG, `args.gn` optimizado, el launcher en
`--dry-run` y los parches contra un árbol Chromium de juguete.

## Licencia

Este repositorio: **MIT** (ver [LICENSE](LICENSE)).
Indax se distribuye sobre Chromium, que se rige por su licencia **BSD**
de 3 cláusulas; los avisos de copyright de Chromium se conservan en el
árbol parcheado. «Chrome»/«Google Chrome» son marcas de Google; Indax no
está afiliado a Google.
