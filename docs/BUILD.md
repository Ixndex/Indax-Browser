# Compilar Indax desde Chromium

## Requisitos (reales, no orientativos)

| Recurso | Mínimo | Recomendado |
|---|---|---|
| RAM | 16 GB (con `concurrent_links=2`) | 32 GB+ |
| Disco libre | 80 GB (checkout ~40 GB + `out/` ~30-60 GB) | 150 GB NVMe |
| CPU | 4 núcleos (horas) | 8-16 núcleos |
| SO | Linux x64 (Ubuntu 24.04 probado como base) | — |
| Red | ~40 GB de descarga la primera vez | — |

Compruébalo con:

```bash
./scripts/check_env.sh           # diagnóstico
./scripts/check_env.sh --strict  # sale con error si no llegas
```

> En un Codespace/contenedor pequeño (p. ej. 8 GB RAM, 2 núcleos) el build
> completo **no** es viable: usa el prototipo (`./launcher/indax.sh`), que
> necesita solo un Chromium ya instalado.

## Dependencias del sistema (Ubuntu/Debian)

```bash
sudo apt update
sudo apt install -y git python3 curl
# El resto (toolchain, sysroot, ninja) lo gestiona depot_tools/gclient.
# Chromium además necesita paquetes de build: sigue la guía oficial
# https://chromium.googlesource.com/chromium/src/+/HEAD/docs/linux/build_instructions.md
# (script `install-build-deps.sh` dentro del checkout ya descargado).
```

## Paso 1 — Descargar Chromium y aplicar parches Indax

```bash
./scripts/fetch_chromium.sh
# Con tag concreto (recomendado para builds reproducibles):
CHROMIUM_TAG=141.0.7390.65 ./scripts/fetch_chromium.sh
```

Esto clona `depot_tools` en `.work/depot_tools`, hace `fetch chromium`,
sincroniza dependencias con `gclient sync` y aplica `patches/apply_indax.py`.

## Paso 2 — Compilar

```bash
./scripts/build.sh                # release optimizado (LTO fino)
./scripts/build.sh --maxperf      # + -march=x86-64-v3 (solo CPUs 2015+)
```

El script copia `config/gn-args/args.gn` a `.work/chromium/src/out/Indax/args.gn`,
ejecuta `gn gen` y compila el target `chrome` con `autoninja`/`ninja`.
La primera compilación tarda horas en máquinas modestas: es normal.

### PGO — Profile-Guided Optimization (2 fases)

```bash
# Fase 1: binario instrumentado
./scripts/build.sh --pgo-phase=1
#   Ejecuta ese Chrome con tu corpus real (SPEEDOMETER, tus webs habituales,
#   scroll, formularios) 10-15 min y ciérralo limpio: genera *.profdata.

# Fase 2: binario optimizado con el perfil
PGO_PROFILE=/ruta/indax.profdata ./scripts/build.sh --pgo-phase=2
```

El perfil se genera con `llvm-profdata merge` desde los `.profdata` que
emite el binario instrumentado (toolchain LLVM del propio Chromium en
`.work/chromium/src/third_party/llvm-build/Release+Asserts/bin/`).
El resultado suele ser el mayor salto de rendimiento en benchmarks JS.

## Paso 3 — Empaquetar

```bash
./scripts/package.sh
# -> dist/indax-<version>-linux-x64.tar.gz (+ .sha256)
```

## Paso 4 — Ejecutar el binario Indax

```bash
INDAX_BROWSER_BIN=.work/chromium/src/out/Indax/chrome ./launcher/indax.sh
# o, tras empaquetar, el launcher lo encuentra en dist/indax/chrome
```

En las primeras versiones el tema y la NTP se cargan como extensiones
(`--load-extension`); cuando el roadmap de parches aterrice serán nativas.

## CI

`.github/workflows/build-chromium.yml` contiene el pipeline
(fetch → parches → build → package → artefacto). **Advertencia**: Chromium
no cabe en un runner estándar de GitHub (disco/RAM). Úsalo con un runner
self-hosted grande (`runs-on: self-hosted` con 32 GB+/200 GB) o un runner
de pago sobredimensionado; el workflow estándar sirve de plantilla.

## Problemas frecuentes

- **`gn gen` falla por un arg desconocido**: Chromium cambia args entre
  versiones. Revisa el aviso, quita el arg obsoleto de `config/gn-args/args.gn`
  (los que usamos son estables desde hace años, pero no eternos) y reintenta.
- **Se muere el enlazador (OOM) en el `chrome` final**: activa
  `concurrent_links = 2` en tu `args.gn` y/o añade swap. Con 16 GB justos,
  descomenta también esa línea en `config/gn-args/args.gn`.
- **El parche reporta `[!!] no encontrado`**: el tag de Chromium movió
  strings. Ejecuta antes con `--dry-run`, revisa formato en ese tag y
  ajusta la regex en `patches/apply_indax.py` (los tests mantienen la lógica).
- **Vídeo sin códecs (H.264)**: `proprietary_codecs=true` y
  `ffmpeg_branding="Chrome"` ya van en `args.gn`; si falta, revisa que no
  hayas usado la plantilla equivocada.
