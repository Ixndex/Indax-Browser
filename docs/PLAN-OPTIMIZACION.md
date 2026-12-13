# Plan Indax 0.2.0 — dists etiquetadas, updater completo y optimización masiva

Fecha: 2026-12-13 · Estado: COMPLETADO (v0.2.0 publicada)

## Fase 0 — Cerrar la v0.1.9 ya publicada
- [x] Comprobar runs de CI del tag/main v0.1.9; descargar artefactos de Windows/macOS
      de los jobs que sí terminaron y subirlos a la release v0.1.9 a mano si el
      job `publish` se saltó el paso por cancelaciones de capacidad (macOS x64).
- [ ] Restaurar/verificar Linux firmados locales y `latest.json` apuntando al repo público.
- [ ] Regenerar `SHA256SUMS.txt` final sobre el inventario completo y verificar endpoint
      público sin autenticación (HTTP 200, versión correcta).

## Fase 1 — Dists con etiqueta de OS
- Renombrado uniforme con tag de sistema+arquitectura:
  `Indax_<v>_LINUX-x64.{deb,rpm,AppImage,tar.gz}`,
  `Indax_<v>_WINDOWS-x64-setup.exe`, `._WINDOWS-x64.msi`, `._WINDOWS-x64-portable.zip`,
  `Indax_<v>_MACOS-{arm64,x64}.dmg`, `._MACOS-{arm64,x64}-portable.zip` (+ `.sig` a juego).
- `make-latest-json.mjs`: reconocer los nombres nuevos (x64/arm64 en minúsculas) al mapear
  plataformas del updater; las URLs del `latest.json` usan los nombres renombrados exactos.
- Workflow `release-tauri.yml`: paso de renombrado antes de publicar; `publish` tolerante a
  cancelación parcial de la matriz (`always()` + artefactos disponibles) para no perder
  plataformas por falta de capacidad de runners.
- Notas de release con sección por OS y `SHA256SUMS.txt` agrupado por OS.
- No renombrar assets ya publicados de v0.1.9 (sus URLs ya están en `latest.json` instalados).

## Fase 2 — Auto-updater funcional Windows/Linux/macOS
- [x] Comprobar si existe el secreto (403: no verificable desde el codespace; sigue pendiente del usuario) `TAURI_SIGNING_PRIVATE_KEY` en GitHub
      (si no, queda documentado: sin secreto la CI no firma Win/macOS y el
      `latest.json` de CI seguirá siendo solo-Linux; el de la release local sí firma).
- Con secreto: artefactos `.sig` en los 3 SO → `latest.json` con las 4 plataformas.
- Windows: NSIS `installMode: passive` (ya configurado); macOS: `.app` vía DMG;
  Linux: AppImage (auto) / deb-rpm-tar (gestor de paquetes).
- Puente ≤0.1.7: `dist/bridge/latest.json` (1 fichero en Indax-Releases) — acción del usuario.
- Matriz: instalar versión N → publicar N+1 → verificar detección/descarga/splash/instalación.
  Aquí solo verificable Linux; Win/macOS requieren la máquina del usuario (documentado).

## Fase 3 — Optimización masiva
### CPU (Windows sobre todo)
- [x] Contador del adblocker en la toolbar (escudo SVG + total, throttle 5 s)
- [x] Caché de favicons en la toolbar (un `<img>` por host reutilizado)
- [x] Weather pausado con `document.hidden` (reloj ya lo estaba)
### Memoria / render
- [x] Blur reducido a buscador+sidebar; paneles/tiles/chips/sugerencias sólidos
- [x] Descarte se mantiene en 120 s (env 5–3600)
### Build
- [x] `[profile.release]` ya era máximo (LTO/1 unit/opt3/abort/strip) — verificado
### Red
- [x] Más hosts (GTM, analytics, mgid, propellerads) + contador pestaña→toolbar

## Fase 4 — Verificación y release 0.2.0
- [x] Capturas Xvfb: NTP sin blur excesivo pero profesional, escudo con conteo tras
      cargar la página de prueba, rail/canvas intactos; GTK smoke (adblock + rail).
- [x] `make test` (27) + `cargo test` (4) + `.deb` limpio en Docker ubuntu:24.04.
- [x] Bump 0.2.0, build firmado local, `latest.json` con nombres nuevos, commit/tag/push,
      vigilar CI, subir artefactos restantes a mano si `publish` se salta, SHA final por OS,
      endpoint público verificado.

## Métricas objetivo
| Métrica | Objetivo |
|---|---|
| Arranque a ventana usable | ≤ 1 s |
| CPU reposo (60 s) | ≤ 0,5 % |
| Assets con tag de OS | 100 % |
| Update limpia→patch (Linux) | OK |

## Bloqueos que no dependen de este codespace
- Secreto `TAURI_SIGNING_PRIVATE_KEY` (firma en CI) → acción del usuario (1 comando).
- Release puente en Indax-Releases y pruebas en Windows/macOS reales → usuario.
- Capacidad de runners macOS de GitHub (cancelaciones aleatorias) → reintentos.
