# Changelog

## [0.1.3] — 2026-12-13

### Añadido

- **Historial SPA en Tauri**: las navegaciones `pushState`/`popstate` se
  registran en la pila de historial (script inyectado + interceptación
  interna), y el omnibox sigue a la URL real de la SPA.
- **Brave** como motor de búsqueda en la NTP (las sugerencias siguen
  viniendo de la OpenSearch de Wikipedia: DuckDuckGo/Brave/Google no
  sirven CORS útil — verificado).

### Corregido

- WebKitGTK: la pestaña recreada tras cerrar la última quedaba en negro
  (la webview no se mapeaba al añadirla con la ventana ya visible).
- CI: compilar sin firmar cuando no hay secreto configurado (antes el
  bundler fallaba con la variable vacía o exigía la clave privada).
- `latest.json` protegido en CI: un run sin firmas ya no sobrescribe el
  de una release firmada.

### Optimizado

- Sync push-first: con rev conocida y cambios locales se sube directamente
  sin el GET previo (una petición menos por auto-sync).

### Verificado

- Paquetes 0.1.2→0.1.3 firmados (deb/rpm/pacman 3,58 MiB, AppImage
  78,49 MiB); `.deb` instalado en `ubuntu:24.04` limpio vía Docker.
- Alojamiento TLS local de extremo a extremo: Caddy con CA interna +
  Indax Sync en Docker, registro/login/sync de la NTP sobre
  `https://sync.local` (con la CA de Caddy verificando por curl).
- Caza de bugs con capturas: extensión de Chrome (cuentas vía
  `chrome.storage`, ciudad inválida), WebKitGTK (navegación y Ctrl+W),
  resize de ventana en Tauri, historial SPA paso1→paso2→atrás.

## [0.1.2] — 2026-12-13

### Añadido

- **Auto-actualización firmada** (Tauri): chequeo al arrancar contra
  `latest.json` de las releases, pill «⬆ Actualizar a vX» en la toolbar e
  instalación con verificación de firma y relanzado (en Linux aplica a la
  AppImage; ver `docs/UPDATER.md`).
- **CI multiplataforma** (`.github/workflows/release-tauri.yml`): builds
  de Linux, Windows y macOS (arm64 + x64) en cada tag `v*`, con publicación
  de artefactos + `latest.json` + SHA256SUMS en la Release.

### Optimizado

- Sincronización push-first: con rev conocida y cambios locales se sube
  directamente sin el GET previo (una petición menos por auto-sync; el
  servidor valida la base-rev y un 409 baja la copia ganadora).

### Corregido

- WebKitGTK: la pestaña recreada tras cerrar la última se quedaba en negro
  (la webview no se mapeaba); ahora se muestra explícitamente al
  crearla/activarla.

### Verificado

- Paquetes 0.1.2 firmados (deb/rpm/pacman 3,58 MiB, AppImage 78,49 MiB)
  con `SHA256SUMS.txt`; `.deb` instalado en `ubuntu:24.04` limpio (Docker).
- Caza de bugs con capturas: extensión de Chrome (cuentas vía
  `chrome.storage`, ciudad inválida con mensaje de error), WebKitGTK
  (navegación y Ctrl+W) y resize de ventana en Tauri.

## [0.1.1] — 2026-12-13

### Añadido

- **Cuentas en la nube** en el mini-backend y en la NTP: registro, login y
  logout con usuario+contraseña (scrypt, sesiones por token con rate-limit),
  espacio `user:<nombre>` por cuenta conviviendo con las claves legacy de
  LAN; cliente con sección «Cuenta en la nube» en la sidebar que alimenta
  el mismo auto-sync de siempre.

### Verificado

- Paquetes Tauri regenerados con el cliente cloud incluido
  (deb/rpm/pacman 2,33 MiB, AppImage 77,35 MiB, con `SHA256SUMS.txt`).
- El `.deb` 0.1.1 instala en un `ubuntu:24.04` limpio vía Docker
  (ldd resuelve todo, `.desktop` presente).
- Flujo E2E registro en un dispositivo → login en otro adoptando su perfil.

## [0.1.0] — 2026-12-13

Primera release. Indax es un navegador con identidad verde menta/esmeralda
sobre negro puro, construido en varias variantes sobre una página principal
(NTP) compartida.

### Añadido

- **Paleta profesional** esmeralda sobre negro puro (fuente única JSON →
  CSS, tema Chromium, iconos «Ix» en Times con fondo transparente y
  constantes C++ para el fork).
- **Página principal (NTP)**: reloj y saludo personalizado, buscador web con
  sugerencias y recientes, accesos directos editables, calendario mensual,
  panel de tiempo (Open-Meteo), fondo difuminado personalizable
  (presets, imagen por URL o archivo, control de blur y acento) y
  **sidebar derecha de cuentas** (varias cuentas locales con ajustes,
  accesos y recientes propios por cuenta).
- **Sincronización**: perfil portable exportable/importable (.json) y
  **mini-backend local multi-perfil** (`sync-server/`, Node sin
  dependencias): una clave y un almacén aislado por persona, auto-sync con
  debounce, pull al abrir, control de conflictos por revisiones y
  **HTTPS opcional** (`INDAX_SYNC_TLS_CERT/KEY`).
- **Variantes ligeras multiplataforma**:
  - **Tauri** (`app-tauri/`): pestañas multi-webview, historial mantenido
    en Rust, atajos Ctrl+T/W/L también dentro de las páginas, eventos
    Rust→JS, **descarte automático de pestañas inactivas** para liberar
    RAM y medidor de memoria en la toolbar. Release de **6,7 MB**
    (LTO + strip).
  - **WebKitGTK** (`app-webkitgtk/`): variante Linux-first en Python sin
    binario que compilar, con `.desktop` instalable.
  - **Launcher Chromium** (`launcher/`): tema + NTP + perfiles de flags de
    optimización sobre el Chromium del sistema.
  - Electron se construyó integrable al principio y se **retiró** al quedar
    Tauri como variante principal (su código sigue en el historial git).
- **Fork completo de Chromium** (`scripts/`, `patches/`, `config/gn-args/`):
  fetch, parches de marca/paleta, build optimizado (ThinLTO/PGO) y
  empaquetado — requiere máquina grande (ver `docs/BUILD.md`).

### Instaladores de esta release (Linux x64)

Generados con `cd app-tauri && npm run build` en
`src-tauri/target/release/bundle/` (con su `SHA256SUMS.txt`):

| Fichero | Tamaño |
|---|---|
| `deb/Indax_0.1.0_amd64.deb` | 2,33 MiB |
| `rpm/Indax-0.1.0-1.x86_64.rpm` | 2,33 MiB |
| `pacman/Indax_0.1.0_x86_64.tar.gz` | 2,33 MiB |
| `appimage/Indax_0.1.0_amd64.AppImage` | 77,35 MiB |

### Verificado

- Suite Python (25 tests) y Rust (3 tests): paleta/contraste WCAG,
  manifiestos, launcher, parches de branding contra árbol de prueba,
  servidor de sync (auth, conflictos, multi-perfil, HTTPS), NTP, Tauri y
  WebKitGTK.
- Interacciones E2E con capturas de pantalla: navegación, atajos dentro de
  las páginas, historial atrás/adelante, descarte/reactivación de pestañas
  con bajada de RAM medida, alta de cuentas, sync A→B y auto-sync.
- El `.deb` instala en un `ubuntu:24.04` limpio (Docker): binario presente,
  todas las librerías resuelven, `.desktop` registrado. La AppImage se
  extrae bien en el mismo contenedor y arranca aquí con
  `--appimage-extract-and-run`.

### Limitaciones conocidas

- En Linux/macOS el motor es WebKit (GTK/WKWebView): algunas webs pensadas
  para Chrome pueden fallar, y el streaming con DRM (Widevine) queda
  limitado en Linux. En Windows, WebView2 es Chromium del sistema.
- Las navegaciones SPA (`pushState`) pueden desincronizar el historial
  mantenido en Rust.
- La sincronización es **local (LAN)**, sin login en la nube; el HTTPS con
  certificado autofirmado lo rechazan los clientes (usar proxy HTTPS con
  certificado válido para salir de casa).
- Detalle completo y roadmap en `pendientes.txt`.

[0.1.0]: https://github.com/Ixndex/Indax-Browser/releases/tag/v0.1.0
