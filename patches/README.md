# Patches Indax sobre Chromium

El núcleo de Indax se construye sobre un checkout oficial de Chromium.
Los parches viven en `apply_indax.py` (no en `.patch` frágiles de línea):
usa reglas dirigidas por nombre de string/constante, es idempotente y
funciona a través de versiones, reportando lo que no encuentra.

```bash
python3 patches/apply_indax.py --src /ruta/chromium/src --dry-run  # ver qué haría
python3 patches/apply_indax.py --src /ruta/chromium/src            # aplicar
```

## Qué aplica hoy

| Archivo en Chromium | Cambio |
|---|---|
| `chrome/app/chromium_strings.grd` | `IDS_PRODUCT_NAME` y afines: `Chromium` → `Indax` (sin tocar créditos BSD) |
| `chrome/common/chrome_constants.cc` | `kChromeAppName` → `Indax` |
| `chrome/browser/ui/color/indax_palette.h` | Nuevo: constantes de la paleta menta/negro (generadas) |

## Roadmap de parches (por versión, tras el primer fetch)

Ver `docs/OPTIMIZACIONES.md` §Roadmap. Orden previsto:

1. **Tema nativo**: registrar los colores de la paleta en el `ChromeColorId`
   mixer para que el dark mode menta sea del binario, no de la extensión-tema.
2. **Telemetría**: desactivar UMA/métricas y el upload de crash reports por
   defecto (además de `is_chrome_branded=false` en `args.gn`).
3. **NTP nativa**: sustituir la WebUI New Tab por la NTP de la extensión
   empaquetada como componente, o parchear sus CSS con la paleta.
4. **Servicios Google**: quitar API keys y endpoints (estrategia tipo
   ungoogled-chromium: lista `domain_substitution` revisada por tag).
