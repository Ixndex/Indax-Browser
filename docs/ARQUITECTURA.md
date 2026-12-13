# Arquitectura de Indax

Indax = **Chromium + paleta menta/negro + optimizaciones de compilación y runtime**.
No se reescribe un motor: se toma Chromium (BSD, la base de Chrome/Edge/Brave)
y se le quita peso, se le pone marca propia y se compila pensando en velocidad.

```
┌─────────────────────────────────────────────────────────────┐
│  Usuario                                                     │
├─────────────────────────────────────────────────────────────┤
│  launcher/indax.sh                                           │
│   · perfil de flags (balanced/performance/battery/privacy)   │
│   · perfil ~/.indax (Preferences: dark mode, sin Translate)  │
│   · carga tema + NTP (prototipo) o binario Indax (fork)      │
├─────────────────────────────────────────────────────────────┤
│  Capas Indax (este repo)                                     │
│   palette/        fuente única de color (JSON → CSS/tema/C++)│
│   theme/          tema Chromium: frame/toolbar/omnibox/NTP   │
│   extensions/     Nueva Pestaña Indax (chrome_url_overrides) │
│   patches/        branding + paleta sobre el checkout        │
│   config/gn-args/ flags de compilación (LTO, PGO, is_official)│
│   scripts/        fetch → build → package                    │
├─────────────────────────────────────────────────────────────┤
│  Chromium (checkout externo, NO vendorizado en este repo)    │
│   motor Blink/V8, red, procesos por sitio, sandbox...        │
└─────────────────────────────────────────────────────────────┘
```

## Por qué dos caminos (prototipo + fork completo)

Compilar Chromium necesita ~16-32 GB de RAM, 80-100 GB de disco y horas
de CPU (`scripts/check_env.sh` lo verifica). Por eso el proyecto entrega
ambos caminos, que comparten paleta, tema y NTP:

1. **Prototipo ejecutable hoy** — usa el Chromium/Chrome ya instalado en el
   sistema y le aplica lo visible y lo importante de runtime: tema menta
   sobre negro puro, NTP propia, flags optimizados y perfil oscuro.
   Comando: `./launcher/indax.sh`
2. **Fork completo** — descarga Chromium (`scripts/fetch_chromium.sh`),
   aplica los parches Indax (`patches/apply_indax.py`), compila con los
   `args.gn` optimizados + ThinLTO/PGO (`scripts/build.sh`) y empaqueta
   (`scripts/package.sh` → `dist/*.tar.gz`). El launcher detecta ese
   binario automáticamente.

La migración prototipo → fork es incremental: el tema pasa de extensión a
`ChromeColorId` nativo y la NTP de extensión a componente (roadmap en
`docs/OPTIMIZACIONES.md` §4). Nada de lo visual cambia para el usuario.

## Decisiones clave

- **Chromium, no Chrome**: sin marca ni API keys de Google
  (`is_chrome_branded=false`), licencia BSD compatible con el MIT de este
  repo. Los créditos "The Chromium Authors" se conservan (lo exige la licencia).
- **El checkout no se versiona**: son decenas de GB. Este repo versiona
  paleta, parches, configs y scripts; el checkout vive en `.work/` (gitignoreado).
- **Una sola fuente de color**: `palette/indax-palette.json` genera CSS, tema,
  iconos y el header C++. Si un color cambia, cambia en todas partes a la vez.
- **Seguridad por defecto**: el perfil equilibrado mantiene el aislamiento
  por sitio de Chromium. `--process-per-site` existe solo en el perfil de
  rendimiento, etiquetado como compromiso, nunca en silencio.
- **Optimizar compiliando, no con trucos**: lo que más rinde (LTO, PGO,
  símbolos fuera) va en `args.gn`; los flags de runtime son el complemento,
  no el sustituto.

## Estructura del repo

| Carpeta | Contenido |
|---|---|
| `palette/` | `indax-palette.json` (fuente) + `indax.css` (generado) |
| `assets/` | Icono SVG/PNG Indax |
| `theme/` | Extensión-tema Chromium (generada desde la paleta) |
| `extensions/indax-newtab/` | Nueva pestaña (buscador, reloj, accesos) |
| `launcher/` | `indax.sh`: arranque optimizado sobre Chromium/Chrome |
| `app-electron/` | Indax ligero (Electron): app instalable sin compilar Chromium — ver [ALTERNATIVAS](ALTERNATIVAS.md) |
| `app-tauri/` | **Alternativa principal ligera**: Tauri (Rust + WebView del SO), release ~6,7 MB, multiplataforma |
| `app-webkitgtk/` | Variante Linux-first: Python + WebKitGTK del sistema, sin binario que compilar |
| `sync-server/` | Mini-backend local de sincronización (Node sin dependencias, LAN + clave) |
| `config/` | `flags/*.flags`, `gn-args/`, `profile-defaults/` |
| `patches/` | `apply_indax.py`: branding + paleta sobre Chromium |
| `scripts/` | `check_env`, `fetch_chromium`, `build`, `package`, `generate_assets` |
| `docs/` | Paleta, optimizaciones, arquitectura, build |
| `tests/` | Validaciones automáticas (`make test`) |
