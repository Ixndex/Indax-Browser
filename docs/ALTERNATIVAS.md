# Alternativas ligeras a compilar Chromium entero

Compilar Chromium desde cero es lo más potente (PGO, LTO, sin telemetría de
raíz) pero exige ≥16–32 GB de RAM, ~100 GB de disco y horas por build.
Estas son las alternativas, de más ligera a más completa:

| Alternativa | Peso al instalar | Build necesario | Motor real | Esfuerzo de desarrollo |
|---|---|---|---|---|
| **Chromium del sistema + launcher** (prototipo actual) | 0 MB extra | Ninguno | Chromium completo (el del SO) | Ya hecho: `launcher/indax.sh` |
| **Tauri** (Rust + WebView del SO) | ~3–10 MB | Minutos (`cargo tauri build`) | WebKitGTK (Linux) / WebView2-Chromium (Windows) / WKWebView-Safari (macOS) | Medio (Rust) |
| **Electron** (retirado del repo) | ~180–250 MB | Segundos/minutos (`npm start`, `electron-builder`) | Chromium completo embebido | Bajo (HTML/JS, reutiliza la NTP) |
| **CEF** (Chromium Embedded Framework) | ~200 MB | Minutos-horas la 1ª vez | Chromium completo embebido | Alto (C++/Rust FFI) |
| **Fork de Chromium** (`scripts/build.sh`) | ~150 MB el binario | Horas, máquina grande | Chromium podado a medida | Muy alto (parches por versión) |

## Electron (retirado)

La variante Electron (`app-electron/`) se construyó y verificó primero
(app instalable con Chromium embebido, ~200 MB, pestañas reales), pero al
quedar **Tauri** como alternativa principal —mismo frontend reutilizado,
binario de 6,7 MB— se **retiró del repo para simplificar el mantenimiento**:
un solo frontend compartido (la NTP) y dos shells ligeras (Tauri
multiplataforma y WebKitGTK para Linux). Su toolbar HTML/CSS vive ahora
como fuente propia en `app-tauri/frontend/`. El código retirado sigue en
el historial de git (`git log --all -- app-electron/`) por si hay que
recuperarlo.

El fork de Chromium (`docs/BUILD.md`) sigue siendo el camino «Indax nativo»
a largo plazo.

## Decisión implementada: Tauri (ligera, rápida, multiplataforma)

Con los criterios «no estricto con Chromium, funcional y lo más rápido
posible, Linux primero y multiplataforma cuando se pueda», la alternativa
principal pasó a ser **Tauri** en `app-tauri/`:

- Binario Rust que usa el **WebView del sistema** (WebKitGTK en Linux,
  WebView2 en Windows, WKWebView en macOS). Sin empaquetar navegador.
- **Medido en este entorno:** binario release (LTO + strip) de **6,7 MB**,
  frente a ~200 MB de un instalador Electron. Verificado arrancando y
  navegando (example.com desde el omnibox) bajo Xvfb.
- **Instaladores generados** con `npm run build` en `app-tauri/`: `.deb`
  de ~2,3 MiB (dependencias: `libwebkit2gtk-4.1-0`, `libgtk-3-0`;
  verificado instalando en un `ubuntu:24.04` limpio vía Docker), `.rpm`
  y pacman de ~2,3 MiB, y AppImage de 77 MiB verificada arrancando.
- Pestañas = webviews hijas de la ventana (`Window::add_child`, feature
  `unstable` de Tauri 2), toolbar HTML reutilizada y NTP compartida
  (sincronizada con `app-tauri/scripts/sync.mjs`).

```bash
cd app-tauri
npm install
npm run sync          # NTP + paleta + toolbar -> frontend/
cargo build --release --manifest-path src-tauri/Cargo.toml
./src-tauri/target/release/indax
# Producto empaquetado (AppImage/.deb/.msi/.dmg según SO):
npm run build
```

### Variante Linux-first: `app-webkitgtk/`

La misma idea sin Rust: **Python + PyGObject + WebKitGTK 4.1** (el motor que
ya trae GNOME). Sin binario que compilar: `app-webkitgtk/run.sh`.
Útil en equipos/sistemas donde WebKitGTK ya está, y como referencia mínima.
En Linux comparte motor con Tauri (WebKitGTK), así que el rendimiento web
es el mismo; Tauri gana en empaquetado y en multiplataforma.

### Limitaciones conocidas (v1, honestas)

- **Tauri:** los atajos Ctrl+T/W/L funcionan también con el foco en las
  páginas web (script inyectado que los traduce a una navegación interna
  interceptada por el backend; Ctrl+L además devuelve el foco nativo a la
  toolbar). El estado de atrás/adelante se mantiene en Rust (pila +
  índice por pestaña, con tests unitarios); las navegaciones SPA con
  pushState pueden desincronizarlo. Las pestañas inactivas se descartan
  solas tras 120 s por defecto (`INDAX_DISCARD_AFTER_SECS`)
  liberando su webview/memoria, y se recargan al volver a ellas (el estado
  de formularios no se conserva, como en Chrome); la toolbar muestra la
  RAM total aproximada de la app.
  El título de pestaña se obtiene con `document.title` al cargar. El estado
  llega por eventos (`emit_to("main", …)`): el bug histórico era emitir vía
  `get_webview_window("main")`, que devuelve `None` para la ventana de
  configuración y descartaba todos los emits en silencio; un polling de
  respaldo solo cubre la carrera de arranque y se detiene al primer evento.
- **WebKitGTK:** solo Linux; sin Widevine no hay streaming DRM (igual que
  en Tauri-Linux). La pestaña activa/favicons funcionan vía GTK.
- **Servo/Ladybird:** siguen siendo futuro (compatibilidad incompleta y
  alpha, respectivamente); se vigilan, no son base de producto todavía.
