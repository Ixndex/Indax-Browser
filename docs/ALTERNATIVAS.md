# Alternativas ligeras a compilar Chromium entero

Compilar Chromium desde cero es lo más potente (PGO, LTO, sin telemetría de
raíz) pero exige ≥16–32 GB de RAM, ~100 GB de disco y horas por build.
Estas son las alternativas, de más ligera a más completa:

| Alternativa | Peso al instalar | Build necesario | Motor real | Esfuerzo de desarrollo |
|---|---|---|---|---|
| **Chromium del sistema + launcher** (prototipo actual) | 0 MB extra | Ninguno | Chromium completo (el del SO) | Ya hecho: `launcher/indax.sh` |
| **Tauri** (Rust + WebView del SO) | ~3–10 MB | Minutos (`cargo tauri build`) | WebKitGTK (Linux) / WebView2-Chromium (Windows) / WKWebView-Safari (macOS) | Medio (Rust) |
| **Electron** ✅ elegida como app ligera | ~180–250 MB | Segundos/minutos (`npm start`, `electron-builder`) | Chromium completo embebido | Bajo (HTML/JS, reutiliza la NTP) |
| **CEF** (Chromium Embedded Framework) | ~200 MB | Minutos-horas la 1ª vez | Chromium completo embebido | Alto (C++/Rust FFI) |
| **Fork de Chromium** (`scripts/build.sh`) | ~150 MB el binario | Horas, máquina grande | Chromium podado a medida | Muy alto (parches por versión) |

## Por qué Electron como alternativa ligera principal

- **Cero compilación de Chromium**: descargas un runtime probado y acoplas tu app.
- **La NTP y la paleta se reutilizan tal cual** (sin reescribir UI).
- **Compatibilidad total**: es Chromium de verdad en cada pestaña; las webs
  funcionan igual que en Chrome. Instala como producto propio (AppImage/.deb/.exe/.dmg).
- **Coste**: el instalador pesa (~200 MB) y cada pestaña es un proceso, como
  en Chrome. No es un navegador «mini» en RAM, es un navegador **ligero de producir**.

Si algún día el peso de instalación importa más que la compatibilidad
(p. ej. app para equipos viejos o Linux embebido), el siguiente paso natural
es **Tauri**: mismo frontend HTML, backend Rust, binario de unos pocos MB…
pero en Linux/macOS el motor pasa a ser el del sistema (WebKit), y algunas
webs modernas se rompen o se comportan distinto. Decisión consciente, no gratis.

## Indax Electron (`app-electron/`)

```bash
cd app-electron
npm install     # descarga Electron + electron-builder (~minutos, una vez)
npm start       # sincroniza assets y arranca Indax
npm run dist    # instaladores: AppImage/.deb (Linux), NSIS (Windows), DMG (macOS)
```

Arquitectura: ventana con toolbar HTML propia (pestañas + omnibox) sobre una
`WebContentsView` por pestaña. Atajos: `Ctrl+T`, `Ctrl+W`, `Ctrl+L`, `Ctrl+R`.
Seguridad: `contextIsolation` + `sandbox` en todas las vistas, `nodeIntegration`
desactivado, permisos (cámara/micrófono/geo) denegados por defecto.

El fork de Chromium (`docs/BUILD.md`) sigue siendo el camino «Indax nativo»
a largo plazo: esta app Electron es el producto instalable mientras tanto.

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
  de 2,30 MiB (dependencias: `libwebkit2gtk-4.1-0`, `libgtk-3-0`), `.rpm`
  y pacman de 2,30 MiB, y AppImage de 77 MiB verificada arrancando.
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
  pushState pueden desincronizarlo.
  El título de pestaña se obtiene con `document.title` al cargar. El estado
  llega por eventos (`emit_to("main", …)`): el bug histórico era emitir vía
  `get_webview_window("main")`, que devuelve `None` para la ventana de
  configuración y descartaba todos los emits en silencio; un polling de
  respaldo solo cubre la carrera de arranque y se detiene al primer evento.
- **WebKitGTK:** solo Linux; sin Widevine no hay streaming DRM (igual que
  en Tauri-Linux). La pestaña activa/favicons funcionan vía GTK.
- **Servo/Ladybird:** siguen siendo futuro (compatibilidad incompleta y
  alpha, respectivamente); se vigilan, no son base de producto todavía.
