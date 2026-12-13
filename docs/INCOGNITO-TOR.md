# Incógnito y TOR (opcional)

## Incógnito (ya implementado)

- **Tauri/WebView2-WKWebView**: cada pestaña incógnito usa un
  `data_directory` temporal propio (`$TMPDIR/indax-incognito-<pid>-<tab>`),
  que se borra al cerrar la pestaña. Sin cookies ni storage persistentes
  y **sin entrar en el historial global**.
- **WebKitGTK**: contexto `WebKit2.WebContext.new_ephemeral()` por pestaña.
- La pestaña se marca «◐» en la barra y la NTP muestra el chip
  «Incógnito · sin historial» en el overlay de historial.
- Limitaciones honestas (como en cualquier navegador): el proveedor de
  red y las páginas visitadas siguen viendo tu IP y el contenido; lo que
  no queda es rastro **local**. El adblocker sigue activo.

## TOR opcional (plan + gancho ya puesto)

Indax **no** incluye Tor: enrutarlo exige un demonio/proxy local
controlado por el sistema (Tor daemon, Tor Browser o Arti).

### Cómo activarlo hoy

1. Instala y arranca un SOCKS5 local, p. ej. Tor en `127.0.0.1:9050`:
   - Debian/Ubuntu: `sudo apt install tor && sudo service tor start`
   - Windows/macOS: Tor Browser (pone SOCKS en `127.0.0.1:9150`) o `tor` del sistema.
2. Lanza Indax con la variable de entorno (solo afecta a las pestañas incógnito):

   ```bash
   INDAX_TOR_PROXY=socks5://127.0.0.1:9050 indax
   ```

3. En Windows (WebView2/Chromium) las pestañas incógnito reciben
   `--proxy-server=socks5://…` vía `additional_browser_args` (**ya
   implementado** en `spawn_webview`).

### Limitaciones y pasos siguientes

- **Linux (WebKitGTK)**: wry ignora `--proxy-server`; WebKitGTK sí expone
  `WebContext.set_network_proxy_settings` / entorno `SOCKS_PROXY` de
  libsoup según versión. Paso futuro: aplicar proxy por contexto con esa
  API en las webviews incógnito de GTK (y en Tauri-Linux vía
  `WEBKIT_NETWORK_PROXY_URI` si estuviera disponible).
- **macOS (WKWebView)**: no hay flag de proxy por webview; habría que usar
  el proxy del sistema (Preferencias → Red) o un proxy local transparente.
- **Verificación**: con Tor activo, una web tipo `check.torproject.org`
  en una pestaña incógnito debe decir «Congratulations» / red Tor, y en
  una normal debe decir que no.
- Descargas dentro de incógnito y WebRTC: WebRTC puede filtrar la IP real
  en algunos motores; con proxy SOCKS del navegador el tráfico WebRTC no
  siempre pasa por él. Para anonimato serio usa Tor Browser.
