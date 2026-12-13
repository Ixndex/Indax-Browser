# Changelog

## [0.2.4] — 2026-12-13

### Seguridad

- **Segunda rotación de la clave de firma**: la clave de la 0.2.3 se
  expuso de nuevo (pegada en un chat en lugar de fijarse como secreto
  desde fuera del codespace, donde el token no tiene permiso para
  ello) y queda revocada al cambiar la pubkey embebida por una tercera.
- **Las instalaciones ≤0.2.3 no pueden verificar las actualizaciones
  firmadas con la clave nueva**: actualiza manualmente una vez a la
  0.2.4; a partir de ahí la cadena continúa con normalidad.
- La clave privada vive solo en local (gitignored). Su único destino
  correcto es el secreto `TAURI_SIGNING_PRIVATE_KEY` de GitHub,
  fijado desde la máquina del propietario — nunca por un chat.

Sin cambios funcionales respecto a la 0.2.3.

## [0.2.3] — 2026-12-13

### Seguridad

- **Rotación de la clave de firma del updater**: la clave anterior se
  expuso por error y queda revocada de facto al cambiar la clave
  pública embebida por una nueva. La privada nueva vive solo en local
  (gitignored) y debe fijarse como secreto en GitHub para que la CI
  firme también Windows/macOS.
- **Las instalaciones ≤0.2.2 no pueden verificar las actualizaciones
  firmadas con la clave nueva**: actualiza manualmente una vez a la
  0.2.3 (descarga de esta release); a partir de ahí la cadena sigue
  con normalidad.

Sin cambios funcionales respecto a la 0.2.2.

## [0.2.2] — 2026-12-13

### Añadido

- **Botones nuevos en la barra**: ⚙ Configuración (abre la NTP en
  Personalizar), 🕘 Historial (overlay con la lista global persistente;
  clic en una entrada navega) y ◐ **Incógnito** (pestaña con datos
  efímeros que se borran al cerrar y que no entra en el historial).
  En WebKitGTK igual: contexto efímero y su propio historial.
- **TOR opcional en incógnito**: con `INDAX_TOR_PROXY=socks5://…`
  las pestañas incógnito salen por ese proxy en WebView2; plan completo
  y limitaciones por motor en `docs/INCOGNITO-TOR.md`.
- **Cuentas a prueba de reinicios**: la NTP sincroniza la lista
  completa desde el backend al cargar (una pestaña nueva hereda las
  cuentas y la activa aunque su almacenamiento nazca vacío).

### Corregido

- **Medidor de RAM**: en Windows y macOS siempre daba 0 (solo había
  /proc de Linux). Ahora: API de Windows (WorkingSet + hijos por
  snapshot del sistema), `ps`/`pgrep` en macOS, /proc en Linux; y un
  (0,0) cacheado ya no se sirve como válido al arrancar.
- **Maximizar**: el icono ▢/❏ ahora refleja el estado real (emit al
  asentar el WM vía Resized) y la ventana se puede **mover** y
  **redimensionar** arrastrando bordes/esquinas en la ventana sin
  marco (grips + `allow-start-resize-dragging`). Verificado con WM:
  maximizar→1400×900, restaurar, arrastrar y grip este 1280→1133.
- **Chip de incógnito** en el historial: el flag viaja explícito desde
  el backend (la marca global fallaba en WebKitGTK).

### Optimizado

- Animaciones ligeras (solo transform/opacity): entrada escalonada de
  tiles/paneles en la NTP, hover en tiles/avatares/pestañas, con
  `prefers-reduced-motion` respetado. Verificado con fotogramas.

### Verificado

- Capturas: cuentas (crear «Tercera», reiniciar, alternar), ajustes e
  historial desde la toolbar, incógnito sin rastro en el historial y
  con limpieza del directorio temporal, RAM >0 desde el arranque,
  mover/redimensionar/maximizar-restaurar con openbox, GTK con
  botones/incógnito/historial/chip.

## [0.2.1] — 2026-12-13

### Corregido (caza de bugs)

- **Escudo del adblocker congelado**: el throttle de reportes no tenía
  envío final, así que tras el primer aviso el conteo ya no se
  actualizaba. Ahora hay flush diferido (verificado: 1 → 3).
- **Cuentas fantasma en el rail**: al fusionar listas, una cuenta
  borrada en la NTP reaparecía en el rail para siempre. La lista del
  backend ahora se reemplaza con la de la NTP (verificado: borrar
  «Segunda» quita su avatar y persiste tras reiniciar).
- **Webview huérfana al descartar**: los returns anticipados de
  `discard_tab_inner` dejaban la webview fuera del mapa sin cerrar.
  Ahora se cierra siempre la retirada.
- **Foco robado por el omnibox**: el flag de foco no se consumía en la
  ruta de eventos y cada cambio de estado volvía a enfocar la barra.
- **Orden de pestañas**: el snapshot ordenaba por id como texto
  (`tab-10` antes que `tab-2`); ahora por orden de creación. Al cerrar
  la activa se activa la vecina (antes: clave arbitraria del HashMap).
- **Canvas al cambiar de monitor**: faltaba `ScaleFactorChanged`
  (distinto DPI dejaba el layout descuadrado).
- **Ajustes corruptos tumbaban la NTP**: `mergeSettings` no validaba
  motor/fondo/blur guardados.

### Optimizado

- **Barrido del adblocker por subárbol** insertado (antes: documento
  entero en cada mutación; en feeds infinitos era CPU continua) en
  Tauri y WebKitGTK; el CSS inicial respeta el interruptor apagado.
- **Reportes SPA estrangulados/deduplicados** en el script inyectado
  (máx. 1 aviso/120 ms y solo si cambió la URL): menos IPC y repintados.
- El «+» del rail reutiliza la pestaña principal si ya existe.

### Verificado

- Capturas: anuncios dinámicos inyectados por JS eliminados con el
  escudo subiendo a 3, borrado de cuenta sin fantasma en el rail,
  reuso de la NTP con el «+», navegación a doubleclick bloqueada en
  WebKitGTK, descarte automático visible («1 descartada»).
- Tests 27 Python + 4 Rust; `.deb` limpio en `ubuntu:24.04`.

## [0.2.0] — 2026-12-13

### Cambiado

- **Assets con etiqueta de OS en las dists**: desde esta versión todos
  los ficheros llevan el sistema en el nombre
  (`Indax_0.2.0_LINUX-x64.deb`, `_WINDOWS-x64-setup.exe`,
  `_MACOS-arm64.dmg`, …), con `.sig` a juego. La CI renombra al publicar
  y genera `SHA256SUMS.txt` agrupado por sistema. Las notas de la
  release llevan la tabla de descarga por OS.
- El job `publish` de la CI ya no se pierde entero si GitHub cancela
  una plataforma por capacidad de runners: publica lo que sí compiló.

### Añadido

- **Contador del adblocker en la toolbar**: escudo con el total de
  anuncios/trackers bloqueados (fetch/XHR/contenedores), reportado por
  las páginas con throttle de 5 s. Lista de hosts ampliada
  (googletagmanager, google-analytics, mgid, propellerads).

### Optimizado

- **Menos blur en la NTP**: fuera el `backdrop-filter` de paneles de
  tiempo/calendario, botones, tiles y sugerencias (quedan fondos
  sólidos; WebView2 repintaba cada capa difuminada). El blur del
  ajuste de personalización solo actúa en el buscador y la sidebar.
- **Caché de favicons** en la toolbar: un `<img>` por host reutilizado
  entre renders (sin re-descargas ni nodos nuevos por evento).
- El tiempo no se pide con la pestaña oculta (se refresca al volver a
  ser visible). CPU en reposo medida: ~0,2 % (3 ticks/15 s).
- Perfil de release ya era máximo: LTO + `codegen-units=1` +
  `panic=abort` + strip (verificado, sin cambios).

### Verificado

- Capturas: NTP sin blur en paneles pero profesional, escudo SVG con
  «3» sobre la página de prueba (2 contenedores + 1 fetch bloqueados),
  rail/alternancia de cuentas y canvas intactos; WebKitGTK con su rail.
- `latest.json` mapea las 4 plataformas con los nombres nuevos
  (probado con artefactos firmados renombrados).
- Paquetes 0.2.0 firmados (Linux); `.deb` limpio en `ubuntu:24.04`.

> Auto-update firmado en Windows/macOS sigue dependiendo del secreto
> `TAURI_SIGNING_PRIVATE_KEY` en GitHub (ver `docs/UPDATER.md` y el plan
> en `docs/PLAN-OPTIMIZACION.md`).

## [0.1.9] — 2026-12-13

### Corregido

- **CPU alta en Windows**: los eventos de estado idénticos ya no se
  reenvían ni se repintan (deduplicación en Rust y en la toolbar: sin
  reconstruir las pestañas ni recargar favicons por cada evento), el
  polling de respaldo baja de 800 ms a 2 s y se pausa con la ventana
  oculta, la medición de RAM se cachea 15 s, el watchdog de descarte
  pasa a 20 s y el de carga usa backoff y no sondea minimizada. CPU en
  reposo medida: ~0,1 % (≈2 ticks en 15 s).
- La persistencia de la UI ahora sí escribe en disco (faltaba crear el
  directorio de configuración): cuentas y adblock sobreviven reinicios.

### Añadido

- **Bloqueador de anuncios** de serie (Tauri y WebKitGTK): corta la
  navegación principal a dominios de publicidad, bloquea fetch/XHR/
  popups a esas redes y elimina sus contenedores (CSS + MutationObserver
  estrangulado a un rAF por lote). Interruptor en la sidebar de la NTP,
  con persistencia y aplicación inmediata; verificado con página de
  prueba (anuncios fuera y petición bloqueada; apagado, todo vuelve).
- **Rail de cuentas en la UI nativa** (Tauri): franja fija de 52 px a la
  izquierda de la ventana, siempre visible, con avatares de 34 px; clic
  para cambiar de cuenta y «+» a la NTP. La lista se persiste en
  `indax-ui-state.json`, se fusiona desde la NTP y se aplica a cualquier
  NTP abierta. En WebKitGTK la NTP conserva su rail interior.
- Sidebar de la NTP más estrecha (362 → 300 px).

### Cambiado

- **Canvas de página**: las pestañas viven en un rectángulo enmarcado
  (con el rail a la izquierda y un marco de 8 px); ninguna página puede
  tapar la toolbar ni el rail, ni al redimensionar. En pantalla
  completa ocupa toda la ventana.

### Verificado

- Capturas: rail nativo con dos cuentas y cambio en ambos sentidos,
  persistencia tras reinicio, canvas enmarcado sobre NTP y página de
  prueba, adblock en Tauri y WebKitGTK (on/off), sidebar estrecha.
- Paquetes 0.1.9 firmados; `.deb` limpio en `ubuntu:24.04` (Docker).

## [0.1.8] — 2026-12-13

### Cambiado

- **El repositorio `Ixndex/Indax-Browser` pasa a público** y el updater
  descarga las actualizaciones directamente de sus releases
  (`releases/latest/download/latest.json`), sin espejar en
  `Indax-Releases` ni necesitar autenticación. `make-latest-json.mjs`
  genera ya las URLs contra este repo.
- Auditado el historial antes de abrirlo: la clave privada de firma
  nunca se commiteó (vive solo en local, gitignored) y no hay secretos
  en los ficheros versionados.

### Verificado

- Endpoint público sin autenticación devolviendo el `latest.json`
  firmado de la 0.1.8; paquetes 0.1.8 firmados en Linux; `.deb`
  instalado en `ubuntu:24.04` limpio vía Docker.

> Las instalaciones <=0.1.7 consultan el endpoint antiguo
> (Indax-Releases): puente de un fichero o actualización manual una vez
> (ver `docs/UPDATER.md`).

## [0.1.7] — 2026-12-13

### Añadido

- **Splash de actualización robusto**: el estado (instalando/progreso/
  error) vive en el backend y se refleja en cada render, así que se ve
  aunque el evento inicial llegue antes de registrar el listener; el
  polling no se detiene mientras hay una instalación en curso.
- **Ctrl+Tab / Ctrl+Mayús+Tab** para ciclar pestañas (también dentro
  de las páginas, vía script inyectado) y **F11** pantalla completa.
- Doble clic en la franja de pestañas: maximizar/restaurar.
- Ayuda de atajos de teclado en la sidebar de la página principal.
- Reglas `-webkit-app-region` para que en Windows la franja de pestañas
  arrastre la ventana sin comerse los clics de los botones.

### Corregido

- **Controles de ventana**: minimizar/maximizar/cerrar no hacían nada
  (el set `core:window:default` no incluye los permisos de acción).
  Ahora van por comandos Rust (`win_minimize`, `win_toggle_maximize`,
  `win_close`, `win_toggle_fullscreen`) más los permisos explícitos en
  la capability; verificado que cerrar termina el proceso.
- **Splash invisible en la carrera de arranque**: el evento
  `indax-update-installing` podía emitirse antes de registrar el
  listener y no se mostraba nada (solo se veía la pill de error).

### Optimizado

- Objetivos táctiles mayores (controles de ventana 46×32, botones 38 px,
  botón + de pestaña con área más generosa).
- El chequeo de actualizaciones se difiere 4 s para no competir con el
  arranque; la medición de RAM se cachea 5 s.

### Verificado

- Capturas: splash a mitad de descarga («Indax» iluminado + barra),
  recuperación tras firma inválida, controles de ventana, Ctrl+Tab,
  rail de cuentas y su botón +, clicks de pestañas.
- Paquetes 0.1.7 firmados; `.deb` en `ubuntu:24.04` limpio vía Docker.

## [0.1.6] — 2026-12-13

### Corregido

- **La búsqueda no cargaba la página** con el motor por defecto: la SPA
  principal de DuckDuckGo no renderiza en WebKitGTK (página en blanco);
  el motor por defecto pasa a **DuckDuckGo Lite** (HTML simple, rápido,
  funciona en los tres motores). Verificado por omnibox y por la NTP.
- **Controles de ventana**: minimizar/maximizar/cerrar no hacían nada
  porque el set `core:window:default` no incluye los permisos de acción;
  añadidos `allow-close/minimize/maximize/toggle-maximize` a la capability.
- Splash de actualización: ahora se manda por estado (aunque el evento
  llegue antes del listener) y el polling no se detiene mientras instala.

### Añadido

- **Brave** como motor de búsqueda seleccionable.

### Optimizado

- Sync push-first (sin GET previo cuando hay rev conocida y cambios).
- Chequeo de actualizaciones diferido 4 s (no compite con el arranque).
- Cache de medición de RAM de 2 s a 5 s; sugerencias con AbortController;
  aceleración de hardware a demanda en WebKitGTK; el tiempo llega tras
  el primer pintado.

### Verificado

- Capturas: búsqueda por omnibox y por NTP cargando resultados,
  splash de actualización a mitad de descarga, cierre de ventana
  terminando el proceso, historial SPA.
- Paquetes 0.1.6 firmados; `.deb` en `ubuntu:24.04` limpio vía Docker.

## [0.1.5] — 2026-12-13

### Añadido

- **Splash de actualización al abrir**: si hay versión nueva, la app la
  descarga e instala sola mostrando «Indax» iluminado a pantalla completa
  con barra de progreso real; si falla, restaura las pestañas y deja la
  pill de reintento.
- Endpoint del updater apuntando al repo público **Indax-Releases**
  (el código sigue privado; los binarios son públicos y descargables
  sin autenticación, requisito del updater).

### Corregido

- Botones de ventana (minimizar/maximizar/cerrar): el set por defecto
  `core:window:default` no incluye los permisos de acción, así que no
  hacían nada; añadidos explícitamente a la capability.
- Errores HTTPS de sincronización: el mensaje distingue fallo de red de
  error de certificado TLS.

### Verificado

- Splash E2E con servidor de actualización falso (descarga lenta +
  firma inválida): progreso visible y recuperación limpia al fallar.
- Cerrar con el botón × termina el proceso (antes no hacía nada).
- Paquetes 0.1.5 firmados con la clave vigente
  (deb/rpm/pacman 3,01 MiB, AppImage 78,01 MiB).

## [0.1.4] — 2026-12-13

### Añadido

- **Ventana sin marco en Tauri**: pestañas junto al borde superior,
  controles propios (minimizar/maximizar/cerrar) y región de arrastre
  en las zonas no interactivas.
- **Rail izquierdo de iconos** en la página principal: avatares de
  cuenta (clic cambia de cuenta) y botón `+` para añadir una.
- **Modo portable**: con marcador `indax-portable.txt` junto al
  ejecutable (o `INDAX_PORTABLE=1`), perfil, cachés y temporales viven en
  `indax-data/` junto a la app. Los zips portables lo incluyen.

### Diseño

- Fuente **Times New Roman** (Liberation Serif de reserva) en NTP,
  toolbar y WebKitGTK.
- **Esquinas rectas** (radio 0) en paneles, tarjetas, inputs y botones;
  los elementos circulares (avatares, día actual) se conservan.

### Optimizado

- Release con `panic=abort` e incremental desactivado
  (binario ~7,0 MB frente a 9,3 MB).
- El tiempo de la NTP se pide tras el primer pintado.

### Corregido

- Zip portable de Windows: `Indax.exe` ahora va en la raíz (antes el
  zip guardaba rutas `tmp/opencode/…` al comprimir con rutas absolutas).
- WebKitGTK: la pestaña recreada tras Ctrl+W quedaba en negro
  (ya venía en la 0.1.3; aquí se suma el rediseño completo).

### Seguridad / notas

- **Rotación de la clave del updater**: la clave inicial se perdió al
  limpiar `/tmp` (no estaba versionada, como es correcto, pero tampoco
  respaldada). La 0.1.4 publica con clave nueva: las instalaciones
  0.1.2/0.1.3 **no** auto-actualizarán a la 0.1.4 (actualización manual
  una sola vez). La clave privada vigente vive solo en el workspace
  (`.indax-updater.key`, ignorada por git) y debe pasar a los secretos
  de GitHub cuanto antes (ver `docs/UPDATER.md`).

### Verificado

- Capturas: ventana sin marco con controles, rail de cuentas con su +
  funcionando, clics de pestañas, modo portable creando `indax-data/`
  junto al ejecutable, WebKitGTK tras Ctrl+W, historial SPA.
- Paquetes 0.1.4 firmados (deb/rpm/pacman ~3,0 MiB, AppImage 78,01 MiB)
  con `SHA256SUMS.txt`; `.deb` instalado en `ubuntu:24.04` limpio.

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
