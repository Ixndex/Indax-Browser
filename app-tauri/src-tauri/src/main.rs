/* Indax (Tauri) — proceso principal.
 *
 * Alternativa ligera y multiplataforma a Electron: binario Rust de pocos MB
 * que usa el WebView del sistema operativo (WebView2 en Windows, WebKitGTK
 * en Linux, WKWebView en macOS). Sin empaquetar un navegador entero.
 *
 * Ventana principal: la toolbar HTML (frontend/) arriba y una Webview por
 * pestaña debajo (hijas de la ventana, vía Window::add_child).
 * La pestaña nueva carga la NTP de este repo (frontend/newtab/).
 */
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use tauri::webview::WebviewBuilder;
use tauri_plugin_updater::UpdaterExt;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Rect, Size, Webview,
    WebviewUrl, WindowEvent,
};
use url::Url;

const TOOLBAR_H: f64 = 93.0; // alto CSS de tabsbar + addressbar (toolbar.css)
// Lite en vez de la web principal: la SPA de duckduckgo.com no renderiza
// en WebKitGTK (página en blanco); Lite es HTML simple, rápido y universal.
const SEARCH_URL: &str = "https://lite.duckduckgo.com/lite/?q=";

/// Script inyectado en CADA pestaña (también en las páginas web): traduce
/// Ctrl+T / Ctrl+W / Ctrl+L a una navegación a indax.internal que el
/// backend intercepta en on_navigation (y cancela). Es el canal JS->Rust
/// disponible para webviews externas, que no tienen IPC de Tauri.
const SHORTCUT_SCRIPT: &str = r#"
window.addEventListener('keydown', function (e) {
  if (e.key === 'F11') {
    e.preventDefault();
    try { window.location.href = 'http://indax.internal/cmd/fullscreen'; } catch (err) {}
    return;
  }
  if (!(e.ctrlKey || e.metaKey)) return;
  var k = (e.key || '').toLowerCase();
  var cmd = null;
  if (k === 't') cmd = 'newtab';
  else if (k === 'w') cmd = 'closetab';
  else if (k === 'l') cmd = 'focusaddress';
  else if (k === 'tab') cmd = e.shiftKey ? 'prevtab' : 'nexttab';
  if (!cmd) return;
  e.preventDefault();
  e.stopPropagation();
  try { window.location.href = 'http://indax.internal/cmd/' + cmd; } catch (err) {}
}, true);

/* Historial SPA: pushState/replaceState/popstate no disparan on_navigation,
   así que se reportan por el mismo canal (el backend registra la URL en
   la pila y cancela la navegación ficticia). */
(function () {
  function report() {
    try {
      window.location.href =
        'http://indax.internal/cmd/spa#' + encodeURIComponent(window.location.href);
    } catch (e) {}
  }
  ['pushState', 'replaceState'].forEach(function (k) {
    var orig = history[k];
    history[k] = function () {
      var r = orig.apply(this, arguments);
      report();
      return r;
    };
  });
  window.addEventListener('popstate', report);
})();
"#;

#[derive(Clone, Serialize)]
struct TabOut {
    id: String,
    title: String,
    url: String,
    loading: bool,
    active: bool,
    discarded: bool, // sin webview (memoria liberada); se recrea al activarla
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NavOut {
    url: String,
    loading: bool,
    focus_address: bool, // el JS lo consume (poll) y enfoca el omnibox
    can_go_back: bool,
    can_go_forward: bool,
    update_state: String, // "none" | "installing" | "error" (splash de la toolbar)
    update_version: String,
    update_pct: i32, // -1 = indeterminado
    ram_total_mb: u64,
    ram_main_mb: u64,
    ram_web_mb: u64,
    discarded_count: u64,
}

#[derive(Clone, Serialize)]
struct StateOut {
    tabs: Vec<TabOut>,
    nav: NavOut,
}

/// Historial por pestaña mantenido por Rust (wry no expone canGoBack):
/// pila de URLs + índice actual + dirección esperada tras back/forward.
#[derive(Clone)]
struct Hist {
    stack: Vec<String>,
    index: usize,
    expect_back: bool,
    expect_fwd: bool,
}

impl Hist {
    fn new(first: String) -> Self {
        Self {
            stack: vec![first],
            index: 0,
            expect_back: false,
            expect_fwd: false,
        }
    }

    fn can_go_back(&self) -> bool {
        self.index > 0
    }

    fn can_go_forward(&self) -> bool {
        self.index + 1 < self.stack.len()
    }

    /// Registra una navegación del marco principal.
    fn record(&mut self, url: &str) {
        let current = self.stack.get(self.index).cloned().unwrap_or_default();
        if current == url {
            // Recarga o redirección al mismo destino: sin cambio de historial.
            self.expect_back = false;
            self.expect_fwd = false;
            return;
        }
        if self.expect_back && self.index > 0 && self.stack[self.index - 1] == url {
            self.index -= 1;
        } else if self.expect_fwd
            && self.index + 1 < self.stack.len()
            && self.stack[self.index + 1] == url
        {
            self.index += 1;
        } else {
            // Navegación nueva: trunca el futuro y apila.
            self.stack.truncate(self.index + 1);
            self.stack.push(url.to_string());
            self.index = self.stack.len() - 1;
        }
        self.expect_back = false;
        self.expect_fwd = false;
    }
}

struct Inner {
    views: HashMap<String, Webview>,
    infos: HashMap<String, TabOut>,
    histories: HashMap<String, Hist>,
    last_active: HashMap<String, std::time::Instant>,
    tab_order: Vec<String>, // orden de creación (ciclar con Ctrl+Tab)
    ram_cache: (std::time::Instant, u64, u64), // (cuándo, main MB, web MB)
    active: Option<String>,
    counter: u64,
    pending_focus: bool, // petición de enfocar el omnibox (Ctrl+L en una página)
    updating: bool, // splash de actualización visible (pestañas ocultas)
    update_state: String,
    update_version: String,
    update_pct: i32,
}

impl Default for Inner {
    fn default() -> Self {
        let stale = std::time::Instant::now()
            .checked_sub(std::time::Duration::from_secs(10))
            .unwrap_or_else(std::time::Instant::now);
        Self {
            views: HashMap::new(),
            infos: HashMap::new(),
            histories: HashMap::new(),
            last_active: HashMap::new(),
            tab_order: Vec::new(),
            ram_cache: (stale, 0, 0),
            active: None,
            counter: 0,
            pending_focus: false,
            updating: false,
            update_state: String::new(),
            update_version: String::new(),
            update_pct: -1,
        }
    }
}

struct AppState(Mutex<Inner>);

/* ---------------- utilidades ---------------- */

fn logical_size(app: &AppHandle) -> (f64, f64) {
    // Ojo: get_webview_window("main") devuelve None para la ventana de
    // configuración en esta versión; la ventana plana sí está registrada.
    let Some(win) = app.get_window("main") else {
        return (1280.0, 800.0);
    };
    let size = win.inner_size().unwrap_or(tauri::PhysicalSize::new(1280, 800));
    let scale = win.scale_factor().unwrap_or(1.0);
    (
        size.width as f64 / scale,
        size.height as f64 / scale,
    )
}

fn is_ntp_url(url: &str) -> bool {
    url.contains("newtab") || url == "about:blank"
}

fn title_for_url(url: &str) -> String {
    if is_ntp_url(url) {
        return "Nueva pestaña".into();
    }
    match Url::parse(url) {
        Ok(u) => u
            .host_str()
            .map(|h| h.to_string())
            .unwrap_or_else(|| url.to_string()),
        Err(_) => url.to_string(),
    }
}

fn ntp_url(app: &AppHandle) -> Url {
    // El WebView principal sirve frontend/; su URL base nos da el esquema
    // correcto en cada plataforma (tauri://localhost o https://tauri.localhost).
    if let Some(wv) = app
        .webviews()
        .into_iter()
        .find(|(_, w)| w.label() == "main")
        .map(|(_, w)| w)
    {
        if let Ok(base) = wv.url() {
            if let Ok(u) = base.join("newtab/newtab.html") {
                return u;
            }
        }
    }
    Url::parse("tauri://localhost/newtab/newtab.html")
        .expect("URL NTP por defecto válida")
}

fn navigable(app: &AppHandle, value: &str) -> Url {
    let raw = value.trim();
    if raw.is_empty() {
        return ntp_url(app);
    }
    if let Ok(u) = Url::parse(raw) {
        if matches!(u.scheme(), "http" | "https" | "file" | "about") {
            return u;
        }
    }
    let looks_like_url = !raw.contains(char::is_whitespace)
        && raw
            .split('/')
            .next()
            .map(|h| h.contains('.'))
            .unwrap_or(false);
    if looks_like_url {
        if let Ok(u) = Url::parse(&format!("https://{raw}")) {
            return u;
        }
    }
    Url::parse(&format!("{}{}", SEARCH_URL, urlencoding(raw)))
        .expect("URL de búsqueda válida")
}

// Percent-encoding mínimo para el término de búsqueda.
fn urlencoding(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(
                std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or(""),
                16,
            ) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_js_string(res: &str) -> String {
    serde_json::from_str::<String>(res)
        .unwrap_or_else(|_| res.trim().trim_matches('"').to_string())
}

/* ---------------- estado / eventos hacia la toolbar ---------------- */

/* ---------------- medición de RAM (Linux /proc; en otros SO da 0) ---------------- */

fn read_rss_kb(pid: u32) -> u64 {
    std::fs::read_to_string(format!("/proc/{pid}/status"))
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("VmRSS:"))
                .and_then(|l| l.split_whitespace().nth(1))
                .and_then(|v| v.parse().ok())
        })
        .unwrap_or(0)
}

/// (main MB, web MB): proceso principal + hijos directos (WebKitWebProcess /
/// NetworkProcess cuelgan del binario). Cacheado 2 s: snapshot se llama en
/// cada evento de carga. La atribución exacta por pestaña no existe en
/// WebKitGTK (procesos compartidos posibles): esto es el total de la app.
fn memory_totals(inner: &mut Inner) -> (u64, u64) {
    if inner.ram_cache.0.elapsed() < std::time::Duration::from_secs(5) {
        return (inner.ram_cache.1, inner.ram_cache.2);
    }
    let self_pid = std::process::id();
    let main_kb = read_rss_kb(self_pid);
    let mut web_kb = 0u64;
    if let Ok(entries) = std::fs::read_dir("/proc") {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(pid) = name.to_str().and_then(|s| s.parse::<u32>().ok()) else {
                continue;
            };
            if pid == self_pid {
                continue;
            }
            // /proc/<pid>/stat: tras el comm entre paréntesis vienen
            // estado (índice 0) y ppid (índice 1).
            let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else {
                continue;
            };
            let Some(close) = stat.rfind(')') else { continue };
            let mut fields = stat[close + 1..].split_whitespace();
            let _state = fields.next();
            let ppid: u32 = fields.next().and_then(|v| v.parse().ok()).unwrap_or(0);
            if ppid == self_pid {
                web_kb += read_rss_kb(pid);
            }
        }
    }
    let totals = (main_kb / 1024, web_kb / 1024);
    inner.ram_cache = (std::time::Instant::now(), totals.0, totals.1);
    totals
}

fn snapshot(app: &AppHandle, consume_focus: bool) -> StateOut {
    let state = app.state::<AppState>();
    let mut inner = state.0.lock().expect("lock estado");
    let focus = if consume_focus {
        let f = inner.pending_focus;
        inner.pending_focus = false;
        f
    } else {
        inner.pending_focus
    };
    let mut tabs: Vec<TabOut> = inner
        .infos
        .values()
        .cloned()
        .map(|mut t| {
            t.active = Some(&t.id) == inner.active.as_ref();
            t
        })
        .collect();
    tabs.sort_by_key(|t| t.id.clone());
    let (can_go_back, can_go_forward) = inner
        .active
        .as_ref()
        .and_then(|id| inner.histories.get(id))
        .map(|h| (h.can_go_back(), h.can_go_forward()))
        .unwrap_or((false, false));
    let (ram_main, ram_web) = memory_totals(&mut inner);
    let discarded_count = inner.infos.values().filter(|t| t.discarded).count() as u64;
    let update_state = inner.update_state.clone();
    let update_version = inner.update_version.clone();
    let update_pct = inner.update_pct;
    let nav = inner
        .active
        .as_ref()
        .and_then(|id| inner.infos.get(id))
        .map(|t| NavOut {
            url: t.url.clone(),
            loading: t.loading,
            focus_address: focus,
            can_go_back,
            can_go_forward,
            ram_total_mb: ram_main + ram_web,
            ram_main_mb: ram_main,
            ram_web_mb: ram_web,
            discarded_count,
            update_state: update_state.clone(),
            update_version: update_version.clone(),
            update_pct,
        })
        .unwrap_or(NavOut {
            url: String::new(),
            loading: false,
            focus_address: focus,
            can_go_back,
            can_go_forward,
            ram_total_mb: ram_main + ram_web,
            ram_main_mb: ram_main,
            ram_web_mb: ram_web,
            discarded_count,
            update_state,
            update_version,
            update_pct,
        });
    StateOut { tabs, nav }
}

fn emit_state(app: &AppHandle) {
    let snap = snapshot(app, false); // no consume el foco: lo consume el poll JS
    // OJO (bug histórico): emitir vía get_webview_window("main").emit() no
    // entregaba NADA porque esa ventana no está en ese registro y el
    // `if let` lo descartaba en silencio. emit_to por label sí llega a la
    // webview de la toolbar.
    let _ = app.emit_to("main", "indax-tabs", &snap.tabs);
    let _ = app.emit_to("main", "indax-nav", &snap.nav);
}

fn apply_layout(app: &AppHandle) {
    // Durante la actualización el splash (webview de la toolbar a pantalla
    // completa) no debe quedar tapado por las pestañas.
    {
        let state = app.state::<AppState>();
        let inner = state.0.lock().expect("lock estado");
        if inner.updating {
            for view in inner.views.values() {
                let _ = view.hide();
            }
            return;
        }
    }
    let (w, h) = logical_size(app);
    let rect = Rect {
        position: Position::Logical(LogicalPosition::new(0.0, TOOLBAR_H)),
        size: Size::Logical(LogicalSize::new(w, (h - TOOLBAR_H).max(0.0))),
    };
    let state = app.state::<AppState>();
    let inner = state.0.lock().expect("lock estado");
    for (id, view) in &inner.views {
        if Some(id) == inner.active.as_ref() {
            let _ = view.set_bounds(rect.clone());
            let _ = view.show();
        } else {
            let _ = view.hide();
        }
    }
}

fn record_navigation(app: &AppHandle, id: &str, url: &str) {
    let state = app.state::<AppState>();
    let mut inner = state.0.lock().expect("lock estado");
    if let Some(hist) = inner.histories.get_mut(id) {
        hist.record(url);
    }
}

fn update_tab(app: &AppHandle, id: &str, f: impl FnOnce(&mut TabOut)) {
    let state = app.state::<AppState>();
    let mut inner = state.0.lock().expect("lock estado");
    if let Some(info) = inner.infos.get_mut(id) {
        f(info);
    }
}

/* ---------------- pestañas ---------------- */

fn spawn_webview(
    app: &AppHandle,
    window: &tauri::Window,
    id: &str,
    url: &Url,
) -> Result<Webview, String> {
    let (w, h) = logical_size(app);
    let app_nav = app.clone();
    let id_nav = id.to_string();
    let app_load = app.clone();
    let id_load = id.to_string();

    let builder = WebviewBuilder::new(id, WebviewUrl::External(url.clone()))
        .initialization_script(SHORTCUT_SCRIPT)
        .on_navigation(move |new_url: &Url| {
            // Comandos internos desde el script de atajos (Ctrl+T/W/L en la página).
            if new_url.host_str() == Some("indax.internal") {
                // Reporte de navegación SPA: registrar y cancelar.
                if new_url.path() == "/cmd/spa" {
                    if let Some(frag) = new_url.fragment() {
                        let decoded = percent_decode(frag);
                        record_navigation(&app_nav, &id_nav, &decoded);
                        update_tab(&app_nav, &id_nav, |t| {
                            t.url = decoded;
                            t.loading = false;
                        });
                        emit_state(&app_nav);
                    }
                    return false;
                }
                let app_cmd = app_nav.clone();
                let id_cmd = id_nav.clone();
                let path = new_url.path().to_string();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(30));
                    match path.as_str() {
                        "/cmd/newtab" => {
                            let _ = create_tab(&app_cmd, None);
                        }
                        "/cmd/closetab" => close_tab_inner(&app_cmd, &id_cmd),
                        "/cmd/nexttab" => cycle_tab(&app_cmd, true),
                        "/cmd/prevtab" => cycle_tab(&app_cmd, false),
                        "/cmd/fullscreen" => {
                            let _ = toggle_fullscreen_inner(&app_cmd);
                        }
                        "/cmd/focusaddress" => {
                            {
                                let state = app_cmd.state::<AppState>();
                                let mut inner = state.0.lock().expect("lock estado");
                                inner.pending_focus = true;
                            }
                            // El foco JS en la toolbar no basta: hay que dar el
                            // foco nativo (GTK) a su webview para que reciba el teclado.
                            if let Some(main_wv) = app_cmd
                                .webviews()
                                .into_iter()
                                .find(|(_, w)| w.label() == "main")
                                .map(|(_, w)| w)
                            {
                                let _ = main_wv.set_focus();
                            }
                            emit_state(&app_cmd);
                        }
                        _ => {}
                    }
                });
                return false; // cancelar la navegación ficticia
            }
            record_navigation(&app_nav, &id_nav, new_url.as_str());
            let u = new_url.to_string();
            let title = title_for_url(&u);
            let to_ntp = is_ntp_url(&u);
            update_tab(&app_nav, &id_nav, |t| {
                t.url = u;
                t.loading = true;
                if to_ntp {
                    t.title = "Nueva pestaña".to_string();
                } else {
                    t.title = title;
                }
            });
            emit_state(&app_nav);
            true
        })
        .on_page_load(move |webview, payload| {
            use tauri::webview::PageLoadEvent;
            let loading = matches!(payload.event(), PageLoadEvent::Started);
            let u = payload.url().to_string();
            let fallback = title_for_url(&u);
            update_tab(&app_load, &id_load, |t| {
                t.url = u.clone();
                t.loading = loading;
                if t.title.is_empty() || t.title == "Nueva pestaña" {
                    t.title = fallback.clone();
                }
            });
            emit_state(&app_load);

            // Título real de la página (document.title) al terminar de cargar.
            if matches!(payload.event(), PageLoadEvent::Finished) && !is_ntp_url(&u) {
                let app_title = app_load.clone();
                let id_title = id_load.clone();
                let _ = webview.eval_with_callback("document.title", move |res: String| {
                    let title = parse_js_string(&res);
                    update_tab(&app_title, &id_title, |t| {
                        if !title.is_empty() {
                            t.title = title;
                        }
                        t.loading = false;
                    });
                    emit_state(&app_title);
                });
            }
        });

    window
        .add_child(
            builder,
            LogicalPosition::new(0.0, TOOLBAR_H),
            LogicalSize::new(w, (h - TOOLBAR_H).max(0.0)),
        )
        .map_err(|e| e.to_string())
}

fn create_tab(app: &AppHandle, target: Option<String>) -> Result<String, String> {
    // add_child vive en la Window plana (tras el feature `unstable`).
    let window = app
        .get_window("main")
        .ok_or_else(|| "ventana principal no encontrada".to_string())?;
    let counter = {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        inner.counter += 1;
        inner.counter
    };
    let id = format!("tab-{counter}");
    let url = match target.as_deref().map(str::trim) {
        None | Some("") => ntp_url(app),
        Some(v) => navigable(app, v),
    };
    let view = spawn_webview(app, &window, &id, &url)?;

    {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        inner.views.insert(id.clone(), view);
        inner.infos.insert(
            id.clone(),
            TabOut {
                id: id.clone(),
                title: title_for_url(&url.to_string()),
                url: url.to_string(),
                loading: true,
                active: true,
                discarded: false,
            },
        );
        inner
            .histories
            .insert(id.clone(), Hist::new(url.to_string()));
        inner
            .last_active
            .insert(id.clone(), std::time::Instant::now());
        inner.tab_order.push(id.clone());
        inner.active = Some(id.clone());
    }
    apply_layout(app);
    emit_state(app);
    schedule_load_watchdog(app, &id);
    Ok(id)
}

/// El evento Finished puede perderse si la página termina de cargar antes de
/// que la pestaña exista en el estado (p. ej. la NTP inicial). Este watchdog
/// pregunta por readyState+título hasta que la carga se asienta y limpia el
/// estado "loading" (y pone el título real) sin depender solo de ese evento.
fn schedule_load_watchdog(app: &AppHandle, id: &str) {
    let view = {
        let state = app.state::<AppState>();
        let inner = state.0.lock().expect("lock estado");
        inner.views.get(id).cloned()
    };
    let Some(view) = view else { return };
    let app = app.clone();
    let id = id.to_string();
    std::thread::spawn(move || {
        for _ in 0..15 {
            std::thread::sleep(std::time::Duration::from_millis(800));
            // ¿sigue existiendo y cargando?
            let (exists, loading) = {
                let state = app.state::<AppState>();
                let inner = state.0.lock().expect("lock estado");
                (
                    inner.infos.contains_key(&id),
                    inner
                        .infos
                        .get(&id)
                        .map(|t| t.loading)
                        .unwrap_or(false),
                )
            };
            if !exists || !loading {
                break;
            }
            let app_cb = app.clone();
            let id_cb = id.clone();
            let _ = view.eval_with_callback(
                "document.readyState + '|' + document.title",
                move |res: String| {
                    let parsed = parse_js_string(&res);
                    let (ready, title) = match parsed.split_once('|') {
                        Some((r, t)) => (r.to_string(), t.to_string()),
                        None => (String::new(), String::new()),
                    };
                    if ready == "complete" || ready == "interactive" {
                        update_tab(&app_cb, &id_cb, |t| {
                            t.loading = false;
                            if !title.is_empty() && !is_ntp_url(&t.url.clone()) {
                                t.title = title;
                            }
                        });
                        emit_state(&app_cb);
                    }
                },
            );
        }
    });
}

fn close_tab_inner(app: &AppHandle, id: &str) {
    let removed_view = {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        let was_active = inner.active.as_deref() == Some(id);
        let view = inner.views.remove(id);
        inner.infos.remove(id);
        inner.histories.remove(id);
        inner.last_active.remove(id);
        inner.tab_order.retain(|x| x != id);
        if was_active {
            inner.active = inner.infos.keys().next().cloned();
        }
        view
    };
    if let Some(view) = removed_view {
        let _ = view.close();
    }
    // Nunca dejar la ventana sin pestaña.
    let needs_new = {
        let state = app.state::<AppState>();
        let empty = state.0.lock().expect("lock estado").infos.is_empty();
        empty
    };
    if needs_new {
        let _ = create_tab(app, None);
        return;
    }
    apply_layout(app);
    emit_state(app);
}

/* ---------------- descarte de pestañas (control de RAM) ----------------
   Las pestañas inactivas se cierran de verdad (su webview/proceso web
   desaparece) conservando título, URL e historial en Rust. Al volver a
   ellas se recrean. Es el equivalente a "discard" de Chrome/Edge,
   automático tras INDAX_DISCARD_AFTER_SECS (defecto 120, clamp 5-3600). */

fn parse_discard_secs(s: &str) -> u64 {
    s.trim()
        .parse::<u64>()
        .map(|v| v.clamp(5, 3600))
        .unwrap_or(120)
}

fn discard_after() -> std::time::Duration {
    let raw = std::env::var(concat!("IND", "AX_DISCARD_AFTER_SECS"))
        .unwrap_or_else(|_| "120".to_string());
    std::time::Duration::from_secs(parse_discard_secs(&raw))
}

fn discard_tab_inner(app: &AppHandle, id: &str) {
    let removed = {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        if inner.active.as_deref() == Some(id) {
            return; // nunca se descarta la activa
        }
        let view = inner.views.remove(id);
        if let Some(info) = inner.infos.get_mut(id) {
            if info.discarded {
                return;
            }
            info.discarded = true;
        } else {
            return;
        }
        view
    };
    if let Some(view) = removed {
        let _ = view.close();
    }
    emit_state(app);
}

fn spawn_discard_watchdog(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(10));
        let threshold = discard_after();
        let candidates: Vec<String> = {
            let state = app.state::<AppState>();
            let inner = state.0.lock().expect("lock estado");
            inner
                .infos
                .iter()
                .filter(|(id, info)| {
                    inner.active.as_deref() != Some(id.as_str())
                        && !info.discarded
                        && !info.loading
                        && inner
                            .last_active
                            .get(*id)
                            .map(|t| t.elapsed() >= threshold)
                            .unwrap_or(false)
                })
                .map(|(id, _)| id.clone())
                .collect()
        };
        for id in candidates {
            discard_tab_inner(&app, &id);
        }
    });
}

fn active_view(app: &AppHandle) -> Option<Webview> {
    let state = app.state::<AppState>();
    let inner = state.0.lock().expect("lock estado");
    inner
        .active
        .as_ref()
        .and_then(|id| inner.views.get(id).cloned())
}

/* ---------------- comandos (toolbar -> Rust) ---------------- */

#[tauri::command]
fn new_tab(app: AppHandle, url: Option<String>) -> Result<String, String> {
    create_tab(&app, url)
}

#[tauri::command]
fn close_tab(app: AppHandle, id: String) {
    close_tab_inner(&app, &id);
}

#[tauri::command]
fn close_active_tab(app: AppHandle) {
    let active = {
        let state = app.state::<AppState>();
        let current = state.0.lock().expect("lock estado").active.clone();
        current
    };
    if let Some(id) = active {
        close_tab_inner(&app, &id);
    }
}

#[tauri::command]
fn switch_to(app: AppHandle, id: String) {
    // Pestaña descartada (sin memoria): recrear su webview con su URL
    // (el historial de navegación de Rust se conserva).
    let discarded_url: Option<Url> = {
        let state = app.state::<AppState>();
        let inner = state.0.lock().expect("lock estado");
        match inner.infos.get(&id) {
            Some(info) if info.discarded => {
                Some(Url::parse(&info.url).unwrap_or_else(|_| ntp_url(&app)))
            }
            _ => None,
        }
    };
    if let Some(url) = discarded_url {
        if let Some(window) = app.get_window("main") {
            if let Ok(view) = spawn_webview(&app, &window, &id, &url) {
                {
                    let state = app.state::<AppState>();
                    let mut inner = state.0.lock().expect("lock estado");
                    inner.views.insert(id.clone(), view);
                    if let Some(info) = inner.infos.get_mut(&id) {
                        info.discarded = false;
                        info.loading = true;
                    }
                }
                schedule_load_watchdog(&app, &id);
            }
        }
    }
    {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        if inner.infos.contains_key(&id) {
            inner.active = Some(id.clone());
            inner.last_active.insert(id, std::time::Instant::now());
        }
    }
    apply_layout(&app);
    emit_state(&app);
}

#[tauri::command]
fn switch_tab(app: AppHandle, id: String) {
    switch_to(app, id);
}

/// Cicla a la pestaña siguiente/anterior en orden de creación (Ctrl+Tab).
fn cycle_tab(app: &AppHandle, forward: bool) {
    let target: Option<String> = {
        let state = app.state::<AppState>();
        let inner = state.0.lock().expect("lock estado");
        if inner.tab_order.is_empty() {
            None
        } else {
            let cur = inner
                .tab_order
                .iter()
                .position(|x| Some(x) == inner.active.as_ref())
                .unwrap_or(0);
            let n = inner.tab_order.len();
            let next = if forward {
                (cur + 1) % n
            } else {
                (cur + n - 1) % n
            };
            Some(inner.tab_order[next].clone())
        }
    };
    if let Some(id) = target {
        switch_to(app.clone(), id);
    }
}

/* Controles de ventana por comandos Rust: no dependen de la API JS
   window.* ni de su ACL (que ya no incluía close/minimize/maximize). */
#[tauri::command]
fn win_minimize(app: AppHandle) -> Result<(), String> {
    let win = app.get_window("main").ok_or("sin ventana")?;
    win.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn win_toggle_maximize(app: AppHandle) -> Result<(), String> {
    let win = app.get_window("main").ok_or("sin ventana")?;
    // Window no expone toggle_maximize (es de la API JS): alternar manual.
    if win.is_maximized().unwrap_or(false) {
        win.unmaximize()
    } else {
        win.maximize()
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn win_close(app: AppHandle) -> Result<(), String> {
    let win = app.get_window("main").ok_or("sin ventana")?;
    win.close().map_err(|e| e.to_string())
}

fn toggle_fullscreen_inner(app: &AppHandle) -> Result<(), String> {
    let win = app.get_window("main").ok_or("sin ventana")?;
    let cur = win.is_fullscreen().unwrap_or(false);
    win.set_fullscreen(!cur).map_err(|e| e.to_string())
}

#[tauri::command]
fn win_toggle_fullscreen(app: AppHandle) -> Result<(), String> {
    toggle_fullscreen_inner(&app)
}

#[tauri::command]
fn navigate(app: AppHandle, url: String) -> Result<(), String> {
    let target = navigable(&app, &url);
    let active_id = {
        let state = app.state::<AppState>();
        let current = state.0.lock().expect("lock estado").active.clone();
        current
    };
    match active_view(&app) {
        Some(view) => {
            let result = view.navigate(target).map_err(|e| e.to_string());
            if let (Ok(()), Some(id)) = (&result, &active_id) {
                schedule_load_watchdog(&app, id);
            }
            result
        }
        None => Err("sin pestaña activa".into()),
    }
}

fn mark_expect(app: &AppHandle, back: bool) {
    let state = app.state::<AppState>();
    let mut inner = state.0.lock().expect("lock estado");
    if let Some(id) = inner.active.clone() {
        if let Some(hist) = inner.histories.get_mut(&id) {
            if back {
                hist.expect_back = true;
            } else {
                hist.expect_fwd = true;
            }
        }
    }
}

#[tauri::command]
fn go_back(app: AppHandle) {
    // El WebView no expone historial por API: JS del propio marco navega
    // y Rust clasifica la navegación resultante en record_navigation().
    mark_expect(&app, true);
    if let Some(view) = active_view(&app) {
        let _ = view.eval("history.back()");
    }
}

#[tauri::command]
fn go_forward(app: AppHandle) {
    mark_expect(&app, false);
    if let Some(view) = active_view(&app) {
        let _ = view.eval("history.forward()");
    }
}

#[tauri::command]
fn reload_tab(app: AppHandle) {
    if let Some(view) = active_view(&app) {
        let _ = view.reload();
    }
}

#[tauri::command]
fn get_state(app: AppHandle) -> StateOut {
    snapshot(&app, true) // el poll JS consume la petición de foco
}

fn set_updating(app: &AppHandle, on: bool) {
    {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        inner.updating = on;
    }
    if on {
        let state = app.state::<AppState>();
        let views: Vec<Webview> = {
            let inner = state.0.lock().expect("lock estado");
            inner.views.values().cloned().collect()
        };
        for view in views {
            let _ = view.hide();
        }
    } else {
        apply_layout(app);
    }
}

/// Descarga con progreso (eventos a la toolbar para el splash), verifica
/// la firma, instala y relanza. En error: restaura las pestañas y avisa.
async fn download_install(app: AppHandle, update: tauri_plugin_updater::Update) {
    let version = update.version.clone();
    {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        inner.update_state = "installing".to_string();
        inner.update_version = version.clone();
        inner.update_pct = -1;
    }
    set_updating(&app, true);
    let _ = app.emit_to(
        "main",
        "indax-update-installing",
        serde_json::json!({ "version": version }),
    );
    let app_progress = app.clone();
    let last_pct = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(u64::MAX));
    let result = update
        .download_and_install(
            move |downloaded: usize, total: Option<u64>| {
                if let Some(t) = total {
                    if t > 0 {
                        let pct = (downloaded as u64 * 100) / t;
                        let prev = last_pct.load(std::sync::atomic::Ordering::SeqCst);
                        if pct != prev {
                            last_pct.store(pct, std::sync::atomic::Ordering::SeqCst);
                            {
                                let state = app_progress.state::<AppState>();
                                let mut inner = state.0.lock().expect("lock estado");
                                inner.update_pct = pct as i32;
                            }
                            let _ = app_progress.emit_to(
                                "main",
                                "indax-update-progress",
                                serde_json::json!({
                                    "downloaded": downloaded,
                                    "total": t,
                                }),
                            );
                        }
                    }
                }
            },
            || {},
        )
        .await;
    match result {
        Ok(()) => {
            eprintln!("[indax] actualización instalada; relanzando");
            app.restart();
        }
        Err(e) => {
            eprintln!("[indax] actualización falló: {e}");
            {
                let state = app.state::<AppState>();
                let mut inner = state.0.lock().expect("lock estado");
                inner.update_state = "error".to_string();
            }
            set_updating(&app, false);
            let _ = app.emit_to(
                "main",
                "indax-update-error",
                serde_json::json!({ "message": e.to_string() }),
            );
        }
    }
}

/// Descarga, verifica la firma e instala la actualización disponible;
/// después relanza la app (en Windows el instalador NSIS reinicia solo).
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(());
    };
    download_install(app, update).await;
    Ok(())
}

/* ---------------- arranque ---------------- */

/// Modo portable: si hay un marcador `indax-portable.txt` junto al
/// ejecutable (lo trae el zip portable) o INDAX_PORTABLE=1, todos los
/// datos/temporales de la app (perfil, cachés) se guardan en
/// `<dir del exe>/indax-data/` en vez de las carpetas del sistema.
fn apply_portable_env() {
    let flagged = std::env::var(concat!("IND", "AX_PORTABLE"))
        .map(|v| v == "1")
        .unwrap_or(false);
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()));
    let Some(dir) = exe_dir else { return };
    if !flagged && !dir.join("indax-portable.txt").exists() {
        return;
    }
    let base = dir.join("indax-data");
    let _ = std::fs::create_dir_all(&base);
    std::env::set_var("XDG_DATA_HOME", base.join("xdg-data"));
    std::env::set_var("XDG_CACHE_HOME", base.join("xdg-cache"));
    std::env::set_var("APPDATA", base.join("roaming"));
    std::env::set_var("LOCALAPPDATA", base.join("local"));
}

fn main() {
    apply_portable_env();
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState(Mutex::new(Inner::default())))
        .invoke_handler(tauri::generate_handler![
            new_tab,
            close_tab,
            close_active_tab,
            switch_tab,
            navigate,
            go_back,
            go_forward,
            reload_tab,
            get_state,
            install_update,
            win_minimize,
            win_toggle_maximize,
            win_close,
            win_toggle_fullscreen
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            if let Some(window) = app.get_window("main") {
                let h = handle.clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::Resized(_) = event {
                        apply_layout(&h);
                    }
                });
            }
            create_tab(&handle, None)?;
            spawn_discard_watchdog(handle.clone());
            // Chequeo de actualización a los pocos segundos de abrir (que
            // no compita con el arranque): si hay versión nueva se instala
            // sola mostrando el splash «Indax» con barra de progreso.
            let upd_handle = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(4));
                tauri::async_runtime::block_on(async move {
                    match upd_handle.updater() {
                        Ok(updater) => match updater.check().await {
                            Ok(Some(update)) => {
                                eprintln!("[indax] actualización disponible: {}", update.version);
                                download_install(upd_handle, update).await;
                            }
                            Ok(None) => eprintln!("[indax] sin actualizaciones"),
                            Err(e) => eprintln!("[indax] chequeo de actualización falló: {e}"),
                        },
                        Err(e) => eprintln!("[indax] updater no disponible: {e}"),
                    }
                });
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error al ejecutar Indax (Tauri)");
}

#[cfg(test)]
mod tests {
    use super::Hist;

    #[test]
    fn push_back_forward() {
        let mut h = Hist::new("https://a.test/".into());
        assert!(!h.can_go_back() && !h.can_go_forward());
        h.record("https://b.test/");
        assert!(h.can_go_back() && !h.can_go_forward());
        h.expect_back = true;
        h.record("https://a.test/");
        assert!(!h.can_go_back() && h.can_go_forward());
        h.expect_fwd = true;
        h.record("https://b.test/");
        assert!(h.can_go_back() && !h.can_go_forward());
    }

    #[test]
    fn percent_decode_roundtrip() {
        use super::percent_decode;
        assert_eq!(
            percent_decode("http%3A%2F%2F127.0.0.1%3A8899%2Fpaso1"),
            "http://127.0.0.1:8899/paso1"
        );
        assert_eq!(percent_decode("sin-codificar"), "sin-codificar");
        assert_eq!(percent_decode("100%25"), "100%");
    }

    #[test]
    fn parse_discard_secs_clamps() {
        use super::parse_discard_secs;
        assert_eq!(parse_discard_secs("30"), 30);
        assert_eq!(parse_discard_secs("1"), 5);
        assert_eq!(parse_discard_secs("99999"), 3600);
        assert_eq!(parse_discard_secs("xyz"), 120);
    }

    #[test]
    fn new_navigation_truncates_forward_and_reload_is_noop() {
        let mut h = Hist::new("https://a.test/".into());
        h.record("https://b.test/");
        h.expect_back = true;
        h.record("https://a.test/");
        // Nueva navegación desde el pasado: trunca el futuro (b queda fuera).
        h.record("https://c.test/");
        assert!(h.can_go_back() && !h.can_go_forward());
        assert_eq!(h.stack, vec!["https://a.test/", "https://c.test/"]);
        // Recargar la misma URL no duplica entradas.
        h.record("https://c.test/");
        assert_eq!(h.stack.len(), 2);
    }
}
