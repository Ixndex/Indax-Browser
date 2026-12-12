# Paleta Indax — verde menta sobre negro puro

Fuente única de verdad: [`palette/indax-palette.json`](../palette/indax-palette.json).
De ella se generan `palette/indax.css`, el tema Chromium (`theme/manifest.json`),
los iconos y el header C++ de la paleta (`patches/apply_indax.py`).
Para regenerar: `python3 scripts/generate_assets.py`.

## Tokens

### Negros (superficies, de fondo a elevado)

| Token | HEX | Uso |
|---|---|---|
| `black/pure` | `#000000` | Fondo de páginas/NTP. Negro puro de verdad: apaga los OLED |
| `black/abyss` | `#020604` | Marco de ventana, barra de herramientas |
| `black/panel` | `#050A07` | Tiles, paneles |
| `black/raised` | `#07110B` | Omnibox, inputs |
| `black/elevated` | `#0A1810` | Botones, selectores, menús |
| `black/hover` | `#0E2417` | Estado hover |

### Menta (acento)

| Token | HEX | Uso |
|---|---|---|
| `mint/primary` | `#34D399` | Acento principal (esmeralda profesional, sin neon), foco, enlaces |
| `mint/bright` | `#6EE7B7` | Degradados suaves, hover |
| `mint/soft` | `#A7F3D0` | Menta pastel, bookmarks, bordes |
| `mint/deep` | `#059669` | Subrayados, estados (solo UI/grafico) |
| `mint/dark` | `#064E3B` | Fondos de acento suaves |

### Texto

| Token | HEX | Uso |
|---|---|---|
| `text/primary` | `#E8FFF3` | Texto principal |
| `text/secondary` | `#9EC9B2` | Texto secundario |
| `text/muted` | `#5F7D6B` | Hints, placeholders (solo texto ≥14px o secundario) |
| `text/disabled` | `#3A4D42` | Solo decorativo / deshabilitado |

### Semánticos (no usar menta para esto: se perdería el significado)

| Token | HEX | Uso |
|---|---|---|
| `semantic/warning` | `#FFC857` | Avisos |
| `semantic/danger` | `#FF5C5C` | Errores, borrar |
| `semantic/info` | `#57C8FF` | Información |

## Contraste medido sobre `#000000` (WCAG)

| Color | Ratio | Nivel |
|---|---|---|
| `mint/primary` `#34D399` | 10.92:1 | AAA |
| `mint/soft` `#A7F3D0` | 16.37:1 | AAA |
| `text/primary` `#E8FFF3` | 20.03:1 | AAA |
| `text/secondary` `#9EC9B2` | 11.45:1 | AAA |
| `text/muted` `#5F7D6B` | 4.63:1 | AA (solo texto secundario) |
| `mint/deep` `#059669` | 5.57:1 | AA (texto grande / UI) |
| Negro sobre `mint/primary` | 10.92:1 | AAA (texto sobre botón menta) |

Verificado por `tests/test_project.py` (`make test`).

## Tema Chromium (mapping en `theme/manifest.json`)

| Clave del tema | Token |
|---|---|
| `frame` | `black/pure` |
| `frame_inactive`, `toolbar` | `black/abyss` |
| `background_tab` | `black/panel` |
| `button_background` | `black/elevated` |
| `tab_text` | `text/primary` |
| `tab_background_text`, `bookmark_text` | `text/secondary` / `mint/soft` |
| `ntp_background` | `black/pure` |
| `ntp_text` / `ntp_link` | `text/primary` / `mint/primary` |
| `omnibox_background` / `omnibox_text` | `black/raised` / `text/primary` |

## CSS

`palette/indax.css` expone variables `--indax-*` (y copias con alfa para
bordes/glow, p. ej. `--indax-border: rgba(152,255,152,0.14)`).
La NTP las usa tal cual; cualquier página interna futura debe seguir esta paleta.
