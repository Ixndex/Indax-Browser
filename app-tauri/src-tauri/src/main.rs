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
const RAIL_W: f64 = 52.0; // ancho del rail de cuentas (UI nativa, toolbar.css)
const FRAME: f64 = 8.0; // marco visible alrededor del canvas de la página

/// Hosts de publicidad/tracking bloqueados también a nivel de navegación
/// principal (los subrecursos los corta el script inyectado ADBLOCK_SCRIPT).
const BLOCKED_SUFFIXES: &[&str] = &[
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "amazon-adsystem.com",
    "adsrvr.org",
    "adnxs.com",
    "criteo.com",
    "pubmatic.com",
    "rubiconproject.com",
    "taboola.com",
    "outbrain.com",
    "smartadserver.com",
    "scorecardresearch.com",
    "connect.facebook.net",
    "googletagmanager.com",
    "google-analytics.com",
    "mgid.com",
    "propellerads.com",
];

fn is_blocked_host(host: &str) -> bool {
    let h = host.to_lowercase();
    BLOCKED_SUFFIXES
        .iter()
        .any(|s| h == *s || h.ends_with(&format!(".{s}")))
}

/// Bloqueador de anuncios inyectado en cada página (y en la NTP, inofensivo):
/// quita contenedores de anuncios conocidos (CSS + barrido con
/// MutationObserver estrangulado a un rAF por lote, para no subir la CPU),
/// y corta fetch/XHR/popups hacia hosts de publicidad. Se activa/desactiva
/// con window.__indaxSetAdblock y con el valor embebido __INDAX_ADBLOCK__.
const ADBLOCK_SCRIPT: &str = r##"
(function () {
  var HOSTS = ['doubleclick.net','googlesyndication.com','googleadservices.com',
    'amazon-adsystem.com','adsrvr.org','adnxs.com','criteo.com','pubmatic.com',
    'rubiconproject.com','taboola.com','outbrain.com','smartadserver.com',
    'scorecardresearch.com','connect.facebook.net','imasdk.googleapis.com',
    'googletagmanager.com','google-analytics.com','mgid.com','propellerads.com'];
  function blocked(u) {
    try {
      var h = new URL(u, location.href).hostname;
      for (var i = 0; i < HOSTS.length; i++) {
        if (h === HOSTS[i] || h.slice(-(HOSTS[i].length + 1)) === '.' + HOSTS[i]) return true;
      }
    } catch (e) {}
    return false;
  }
  var on = (typeof __INDAX_ADBLOCK__ !== 'undefined') ? __INDAX_ADBLOCK__ : true;
  var liveKnown = null; // lo fija el backend al empezar cada carga
  /* Contador de bloqueos reportado a la toolbar (escudo), estrangulado a
     un aviso cada >=5 s y solo si ha cambiado: coste despreciable. */
  var blockedCount = 0, lastReported = 0, lastReportAt = 0, reportTimer = null;
  function reportCount() {
    if (blockedCount === lastReported) return;
    var wait = 5000 - (Date.now() - lastReportAt);
    if (wait > 0) {
      // Flush diferido: sin esto, los bloqueos tras el primer aviso
      // quedaban sin reportar para siempre (escudo congelado).
      if (!reportTimer) {
        reportTimer = setTimeout(function () { reportTimer = null; reportCount(); }, wait);
      }
      return;
    }
    lastReported = blockedCount;
    lastReportAt = Date.now();
    try {
      window.location.href = 'http://indax.internal/cmd/adcount#' + blockedCount;
    } catch (e) {}
  }
  function noteBlocked(n) { blockedCount += n; reportCount(); }
  var SEL = 'ins.adsbygoogle,iframe[src*="doubleclick"],iframe[src*="googlesyndication"],[id^="google_ads_"],[data-ad-slot],[data-google-query-id],[class*="ad-slot"]';
  var style = document.createElement('style');
  style.textContent = SEL + '{display:none!important;height:0!important}';
  style.disabled = !on; // si nace apagado, que no oculte nada hasta activarlo
  function sweep() {
    if (!on) return;
    try {
      var found = document.querySelectorAll(SEL);
      if (found.length) {
        found.forEach(function (el) { el.remove(); });
        noteBlocked(found.length);
      }
    } catch (e) {}
  }
  /* Barrido solo del subárbol insertado (no del documento entero en cada
     Mutación: en páginas con feeds infinitos eso era CPU continua). */
  function sweepRoot(root) {
    if (!on || !root || root.nodeType !== 1) return;
    try {
      if (root.matches && root.matches(SEL)) {
        root.remove();
        noteBlocked(1);
        return;
      }
      if (root.querySelectorAll) {
        var found = root.querySelectorAll(SEL);
        if (found.length) {
          found.forEach(function (el) { el.remove(); });
          noteBlocked(found.length);
        }
      }
    } catch (e) {}
  }
  function attachStyle() {
    if (!style.isConnected && document.head) document.head.appendChild(style);
  }
  var rafPending = false;
  var pendingRoots = null;
  var mo = null;
  try {
    mo = new MutationObserver(function (muts) {
      if (!on || document.hidden) return;
      var roots = [];
      muts.forEach(function (m) {
        m.addedNodes.forEach(function (n) {
          if (n.nodeType === 1) roots.push(n);
        });
      });
      if (!roots.length) return;
      pendingRoots = pendingRoots ? pendingRoots.concat(roots) : roots;
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(function () {
        rafPending = false;
        var rs = pendingRoots;
        pendingRoots = null;
        if (rs) rs.forEach(sweepRoot);
      });
    });
  } catch (e) {}
  function observe() {
    try {
      if (mo && document.documentElement) {
        mo.disconnect();
        if (on) mo.observe(document.documentElement, { childList: true, subtree: true });
      }
    } catch (e) {}
  }
  window.__indaxSetAdblock = function (v) {
    on = !!v;
    liveKnown = on;
    style.disabled = !on;
    if (on) { attachStyle(); sweep(); }
    observe();
  };
  attachStyle();
  sweep();
  observe();
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      var u = typeof input === 'string' ? input : (input && input.url);
      if (!u || !blocked(u)) return origFetch.apply(this, arguments);
      // Carrera tras recargar: el valor embebido es el de creación de la
      // pestaña; el backend reaplica el vigente al empezar la carga. Si
      // aún no ha llegado, esperar un pelo (máx. 50 ms) su veredicto
      // antes de decidir — solo afecta a peticiones a hosts bloqueados.
      var self = this, args = arguments;
      if (liveKnown !== null) {
        if (liveKnown) noteBlocked(1);
        return liveKnown
          ? Promise.reject(new TypeError('indax-adblock'))
          : origFetch.apply(self, args);
      }
      return new Promise(function (resolve, reject) {
        var t0 = Date.now();
        (function poll() {
          if (liveKnown === false) { origFetch.apply(self, args).then(resolve, reject); }
          else if (liveKnown === true || Date.now() - t0 > 50) {
            if (on) { noteBlocked(1); reject(new TypeError('indax-adblock')); }
            else origFetch.apply(self, args).then(resolve, reject);
          } else { setTimeout(poll, 2); }
        })();
      });
    };
  }
  try {
    var xo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u) {
      this.__indaxUrl = u;
      return xo.apply(this, arguments);
    };
    var xs = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
      if (on && this.__indaxUrl && blocked(this.__indaxUrl)) { noteBlocked(1); try { this.abort(); } catch (e) {} return; }
      return xs.apply(this, arguments);
    };
  } catch (e) {}
  try {
    var wo = window.open;
    window.open = function (u) {
      if (on && u && blocked(u)) return null;
      return wo.apply(this, arguments);
    };
  } catch (e) {}
})();
"##;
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
  /* Deduplicar + estrangular: las SPA pueden hacer pushState en ráfaga
     (animaciones, autoscroll); sin esto cada uno era un evento al backend
     y un repintado de la toolbar. Se reporta como mucho cada 120 ms y
     solo si la URL cambió desde el último aviso. */
  var lastReported = '', reportTimer = null;
  function report() {
    if (window.location.href === lastReported || reportTimer) return;
    reportTimer = setTimeout(function () {
      reportTimer = null;
      var u = window.location.href;
      if (u === lastReported) return;
      lastReported = u;
      try {
        window.location.href =
          'http://indax.internal/cmd/spa#' + encodeURIComponent(u);
      } catch (e) {}
    }, 120);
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
    incognito: bool, // datos efímeros; no entra en el historial global
}

/// Entrada del historial global (todas las pestañas, persistido en disco).
#[derive(Clone, Serialize, serde::Deserialize)]
struct HistoryEntry {
    url: String,
    title: String,
    ts: u64, // epoch secs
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
    adblock_blocked: u64, // anuncios/trackers bloqueados (todas las pestañas)
    is_maximized: bool, // para que el botón dibuje ▢/❏ según el estado real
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

#[derive(Clone, Serialize, serde::Deserialize)]
struct AccountLite {
    id: String,
    name: String,
    #[serde(default)]
    color: String,
}

#[derive(Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccountsOut {
    active: String,
    accounts: Vec<AccountLite>,
}

#[derive(Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiStateFile {
    active_account: String,
    accounts: Vec<AccountLite>,
    #[serde(default = "default_true")]
    adblock: bool,
}

fn default_true() -> bool {
    true
}

struct Inner {
    views: HashMap<String, Webview>,
    infos: HashMap<String, TabOut>,
    histories: HashMap<String, Hist>,
    last_active: HashMap<String, std::time::Instant>,
    tab_order: Vec<String>, // orden de creación (ciclar con Ctrl+Tab)
    accounts: Vec<AccountLite>, // cuentas ligeras para el rail de la UI
    active_account: String,
    adblock: bool,
    ad_counts: HashMap<String, u64>, // bloqueos reportados por pestaña
    last_emit_key: String, // deduplicar emit_state (CPU en Windows)
    ui_path: Option<std::path::PathBuf>,
    global_history: Vec<HistoryEntry>, // más reciente primero (máx. 500)
    history_path: Option<std::path::PathBuf>,
    history_saved_at: std::time::Instant,
    pending_sidebar: String, // "", "personalize" | "history": al cargar la NTP
    incognito_dirs: HashMap<String, std::path::PathBuf>, // tab id -> tmp dir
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
            accounts: vec![AccountLite {
                id: "guest".to_string(),
                name: "Invitado".to_string(),
                color: "#34D399".to_string(),
            }],
            active_account: "guest".to_string(),
            adblock: true,
            ad_counts: HashMap::new(),
            last_emit_key: String::new(),
            ui_path: None,
            global_history: Vec::new(),
            history_path: None,
            history_saved_at: std::time::Instant::now(),
            pending_sidebar: String::new(),
            incognito_dirs: HashMap::new(),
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

/// Canvas de la página: rectángulo donde vive cada webview de pestaña.
/// Deja fuera el rail de cuentas (izquierda, UI nativa) y la toolbar
/// (arriba), con un marco visible alrededor. Así ninguna página puede
/// tapar la UI. En pantalla completa el canvas ocupa toda la ventana.
fn content_bounds(app: &AppHandle) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    let (w, h) = logical_size(app);
    let fullscreen = app
        .get_window("main")
        .map(|win| win.is_fullscreen().unwrap_or(false))
        .unwrap_or(false);
    if fullscreen {
        return (
            LogicalPosition::new(0.0, 0.0),
            LogicalSize::new(w, h),
        );
    }
    (
        LogicalPosition::new(RAIL_W + FRAME, TOOLBAR_H + FRAME),
        LogicalSize::new(
            (w - RAIL_W - 2.0 * FRAME).max(0.0),
            (h - TOOLBAR_H - 2.0 * FRAME).max(0.0),
        ),
    )
}

/// Carga cuentas/adblock persistidos (indax-ui-state.json en config dir).
fn load_ui_state(app: &AppHandle) {
    let path = app
        .path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("indax-ui-state.json"));
    let state = app.state::<AppState>();
    let mut inner = state.0.lock().expect("lock estado");
    inner.ui_path = path.clone();
    // Historial global: independiente de que exista el estado de UI.
    inner.history_path = path
        .as_ref()
        .map(|p| p.with_file_name("indax-history.json"));
    if let Some(hp) = inner.history_path.clone() {
        if let Ok(raw) = std::fs::read_to_string(&hp) {
            if let Ok(mut entries) = serde_json::from_str::<Vec<HistoryEntry>>(&raw) {
                entries.truncate(500);
                inner.global_history = entries;
            }
        }
    }
    let Some(path) = path else { return };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return;
    };
    let Ok(saved) = serde_json::from_str::<UiStateFile>(&raw) else {
        return;
    };
    if !saved.accounts.is_empty() {
        inner.accounts = saved
            .accounts
            .into_iter()
            .filter(|a| !a.id.is_empty() && a.id.len() <= 64)
            .take(24)
            .collect();
        if inner.accounts.is_empty() {
            inner.accounts.push(AccountLite {
                id: "guest".to_string(),
                name: "Invitado".to_string(),
                color: "#34D399".to_string(),
            });
        }
    }
    if inner
        .accounts
        .iter()
        .any(|a| a.id == saved.active_account)
    {
        inner.active_account = saved.active_account;
    } else {
        inner.active_account = inner.accounts[0].id.clone();
    }
    inner.adblock = saved.adblock;
}

/// Persiste cuentas/adblock. Llamar con el lock de Inner ya tomado.
fn persist_ui_state(inner: &Inner) {
    let Some(path) = &inner.ui_path else { return };
    let data = UiStateFile {
        active_account: inner.active_account.clone(),
        accounts: inner.accounts.clone(),
        adblock: inner.adblock,
    };
    if let Ok(text) = serde_json::to_string(&data) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(path, text);
    }
}

fn accounts_out(inner: &Inner) -> AccountsOut {
    AccountsOut {
        active: inner.active_account.clone(),
        accounts: inner.accounts.clone(),
    }
}

/// Ejecuta un script en todas las webviews de pestaña (no en la toolbar).
fn eval_all_pages(app: &AppHandle, script: &str) {
    for (_, view) in app.webviews() {
        if view.label() != "main" {
            let _ = view.eval(script);
        }
    }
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

/* ---------------- medición de RAM (Linux /proc, Windows API, macOS ps) ---------------- */

#[cfg(target_os = "linux")]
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

#[cfg(target_os = "macos")]
fn read_rss_kb(pid: u32) -> u64 {
    std::process::Command::new("ps")
        .args(["-o", "rss=", "-p", &pid.to_string()])
        .output()
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u64>().ok())
        .unwrap_or(0)
}

#[cfg(windows)]
fn read_rss_kb(pid: u32) -> u64 {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ};
    unsafe {
        let Ok(handle) = OpenProcess(
            PROCESS_QUERY_INFORMATION | PROCESS_VM_READ,
            false,
            pid,
        ) else {
            return 0;
        };
        let mut counters = PROCESS_MEMORY_COUNTERS {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        let ok = K32GetProcessMemoryInfo(handle, &mut counters, counters.cb);
        let _ = CloseHandle(handle);
        if ok.as_bool() {
            (counters.WorkingSetSize / 1024) as u64
        } else {
            0
        }
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn read_rss_kb(_pid: u32) -> u64 {
    0
}

/// PIDs hijos directos de `pid` según el SO.
fn child_pids(pid: u32) -> Vec<u32> {
    #[cfg(target_os = "linux")]
    {
        let mut out = Vec::new();
        if let Ok(entries) = std::fs::read_dir("/proc") {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let Some(cpid) = name.to_str().and_then(|s| s.parse::<u32>().ok()) else {
                    continue;
                };
                if cpid == pid {
                    continue;
                }
                // /proc/<pid>/stat: tras el comm entre paréntesis vienen
                // estado (índice 0) y ppid (índice 1).
                let Ok(stat) = std::fs::read_to_string(format!("/proc/{cpid}/stat")) else {
                    continue;
                };
                let Some(close) = stat.rfind(')') else { continue };
                let mut fields = stat[close + 1..].split_whitespace();
                let _state = fields.next();
                if fields.next().and_then(|v| v.parse::<u32>().ok()) == Some(pid) {
                    out.push(cpid);
                }
            }
        }
        out
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("pgrep")
            .args(["-P", &pid.to_string()])
            .output()
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .split_whitespace()
                    .filter_map(|s| s.parse::<u32>().ok())
                    .collect()
            })
            .unwrap_or_default()
    }
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        };
        let mut out = Vec::new();
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
                return out;
            };
            let mut entry = PROCESSENTRY32W {
                dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            if Process32FirstW(snap, &mut entry).is_ok() {
                loop {
                    if entry.th32ParentProcessID == pid && entry.th32ProcessID != pid {
                        out.push(entry.th32ProcessID);
                    }
                    if Process32NextW(snap, &mut entry).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
        out
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    {
        let _ = pid;
        Vec::new()
    }
}

/// (main MB, web MB): proceso principal + hijos directos (WebKitWebProcess /
/// NetworkProcess en Linux, msedgewebview2 en Windows, WebKit en macOS).
/// Cacheado 15 s: snapshot se llama en cada evento de carga. La atribución
/// exacta por pestaña no existe (procesos web compartidos): es el total.
fn memory_totals(inner: &mut Inner) -> (u64, u64) {
    // Un (0,0) cacheado es "aún sin medir" (arranque): no servirlo.
    if inner.ram_cache.0.elapsed() < std::time::Duration::from_secs(15)
        && (inner.ram_cache.1 > 0 || inner.ram_cache.2 > 0)
    {
        return (inner.ram_cache.1, inner.ram_cache.2);
    }
    let self_pid = std::process::id();
    let main_kb = read_rss_kb(self_pid);
    let web_kb: u64 = child_pids(self_pid).iter().map(|p| read_rss_kb(*p)).sum();
    let totals = (main_kb / 1024, web_kb / 1024);
    inner.ram_cache = (std::time::Instant::now(), totals.0, totals.1);
    totals
}

fn snapshot(app: &AppHandle, consume_focus: bool) -> StateOut {
    let is_maximized = app
        .get_window("main")
        .map(|w| w.is_maximized().unwrap_or(false))
        .unwrap_or(false);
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
    // Orden de CREACIÓN (tab_order), no lexicográfico: si no, con ≥10
    // pestañas "tab-10" se colaba antes que "tab-2" en la barra.
    let order: std::collections::HashMap<&str, usize> = inner
        .tab_order
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i))
        .collect();
    tabs.sort_by_key(|t| order.get(t.id.as_str()).copied().unwrap_or(usize::MAX));
    let (can_go_back, can_go_forward) = inner
        .active
        .as_ref()
        .and_then(|id| inner.histories.get(id))
        .map(|h| (h.can_go_back(), h.can_go_forward()))
        .unwrap_or((false, false));
    let (ram_main, ram_web) = memory_totals(&mut inner);
    let discarded_count = inner.infos.values().filter(|t| t.discarded).count() as u64;
    let adblock_blocked: u64 = inner.ad_counts.values().sum();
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
            adblock_blocked,
            is_maximized,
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
            adblock_blocked,
            is_maximized,
            update_state,
            update_version,
            update_pct,
        });
    StateOut { tabs, nav }
}

fn emit_state(app: &AppHandle) {
    // Consumir el foco aquí también: si no, el flag quedaba puesto y cada
    // evento posterior robaba el foco al omnibox (el poll se detiene en
    // cuanto llegan los eventos). El poll de arranque también lo consume.
    let snap = snapshot(app, true);
    // Deduplicar: las páginas emiten eventos a ráfagas (navegación, título,
    // SPA…); reenviar snapshots idénticos a la toolbar solo quema CPU/IPC
    // (en Windows se notaba como consumo constante sin hacer nada).
    {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        if let Ok(key) = serde_json::to_string(&snap) {
            if key == inner.last_emit_key {
                return;
            }
            inner.last_emit_key = key;
        }
    }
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
    let (pos, size) = content_bounds(app);
    let rect = Rect {
        position: Position::Logical(pos),
        size: Size::Logical(size),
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

fn now_epoch() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn persist_history(inner: &mut Inner) {
    let Some(path) = inner.history_path.clone() else { return };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(text) = serde_json::to_string(&inner.global_history) {
        let _ = std::fs::write(&path, text);
        inner.history_saved_at = std::time::Instant::now();
    }
}

fn record_navigation(app: &AppHandle, id: &str, url: &str) {
    let mut save = false;
    {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        if let Some(hist) = inner.histories.get_mut(id) {
            hist.record(url);
        }
        // Historial global (para el botón 🕘): sin incógnito, sin NTP y
        // sin comandos internos; deduplicado con la entrada más reciente.
        let incognito = inner.infos.get(id).map(|t| t.incognito).unwrap_or(false);
        if !incognito && !url.starts_with("indax.internal") && !is_ntp_url(url) {
            let dup = inner
                .global_history
                .first()
                .map(|e| e.url == url)
                .unwrap_or(false);
            if !dup {
                inner.global_history.insert(
                    0,
                    HistoryEntry {
                        url: url.to_string(),
                        title: title_for_url(url),
                        ts: now_epoch(),
                    },
                );
                inner.global_history.truncate(500);
            }
            if inner.history_saved_at.elapsed() >= std::time::Duration::from_secs(5) {
                save = true;
            }
        }
    }
    if save {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        persist_history(&mut inner);
    }
}

/// Actualiza el título de la entrada más reciente con esa URL (al cargar).
fn update_history_title(app: &AppHandle, url: &str, title: &str) {
    if title.is_empty() {
        return;
    }
    let state = app.state::<AppState>();
    let mut inner = state.0.lock().expect("lock estado");
    if let Some(e) = inner.global_history.iter_mut().find(|e| e.url == url) {
        e.title = title.to_string();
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
    incognito: bool,
) -> Result<Webview, String> {
    let (pos, size) = content_bounds(app);
    let app_nav = app.clone();
    let id_nav = id.to_string();
    let app_load = app.clone();
    let id_load = id.to_string();
    let adblock_on = {
        let state = app.state::<AppState>();
        let inner = state.0.lock().expect("lock estado");
        inner.adblock
    };
    let page_script = format!(
        "var __INDAX_ADBLOCK__ = {};\n{}{}\n{}",
        adblock_on,
        if incognito { "var __INDAXA_INCOGNITO__ = true;\n" } else { "" },
        SHORTCUT_SCRIPT,
        ADBLOCK_SCRIPT
    );

    let mut builder = WebviewBuilder::new(id, WebviewUrl::External(url.clone()))
        .initialization_script(&page_script)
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
                // Conteo del adblocker por pestaña (absoluto por carga).
                if new_url.path() == "/cmd/adcount" {
                    if let Some(frag) = new_url.fragment() {
                        if let Ok(n) = frag.parse::<u64>() {
                            let state = app_nav.state::<AppState>();
                            let mut inner = state.0.lock().expect("lock estado");
                            inner.ad_counts.insert(id_nav.clone(), n);
                        }
                        emit_state(&app_nav);
                    }
                    return false;
                }
                // Sincronización de cuentas (la NTP es la fuente de la
                // lista; el backend la persiste y la pasa al rail de la UI).
                if new_url.path() == "/cmd/accounts" {
                    if let Some(frag) = new_url.fragment() {
                        let decoded = percent_decode(frag);
                        if let Ok(incoming) = serde_json::from_str::<AccountsOut>(&decoded) {
                            let cleaned: Vec<AccountLite> = incoming
                                .accounts
                                .into_iter()
                                .filter(|a| !a.id.is_empty() && a.id.len() <= 64)
                                .take(24)
                                .collect();
                            {
                                let state = app_nav.state::<AppState>();
                                let mut inner = state.0.lock().expect("lock estado");
                                // Reemplazar (no fusionar): la NTP reporta
                                // siempre su lista completa; fusionar hacía
                                // imposibles los borrados (cuentas fantasma
                                // que el rail resucitaba al hacer clic).
                                if !cleaned.is_empty() {
                                    inner.accounts = cleaned;
                                }
                                if inner
                                    .accounts
                                    .iter()
                                    .any(|a| a.id == incoming.active)
                                {
                                    inner.active_account = incoming.active.clone();
                                }
                                persist_ui_state(&inner);
                                let out = accounts_out(&inner);
                                let _ = app_nav.emit_to("main", "indax-accounts", &out);
                            }
                        }
                    }
                    return false;
                }
                // Interruptor del bloqueador (desde el ajuste de la NTP).
                if new_url.path() == "/cmd/adblock" {
                    let on = new_url.fragment() == Some("on");
                    {
                        let state = app_nav.state::<AppState>();
                        let mut inner = state.0.lock().expect("lock estado");
                        inner.adblock = on;
                        persist_ui_state(&inner);
                    }
                    eval_all_pages(
                        &app_nav,
                        &format!(
                            "window.__indaxSetAdblock && window.__indaxSetAdblock({})",
                            on
                        ),
                    );
                    return false;
                }
                let app_cmd = app_nav.clone();
                let id_cmd = id_nav.clone();
                let path = new_url.path().to_string();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(30));
                    match path.as_str() {
                        "/cmd/newtab" => {
                            let _ = create_tab(&app_cmd, None, false);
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
            // Adblocker a nivel de navegación principal: nunca cargar
            // dominios de publicidad/tracking como página.
            if let Some(host) = new_url.host_str() {
                if is_blocked_host(host) {
                    return false;
                }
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

            // Adblock según el estado actual del backend (el script
            // inyectado trae el valor de creación de la pestaña; al
            // recargar hay que reaplicar el interruptor vigente).
            if matches!(payload.event(), PageLoadEvent::Started) {
                let on = {
                    let state = app_load.state::<AppState>();
                    let inner = state.0.lock().expect("lock estado");
                    inner.adblock
                };
                let _ = webview.eval(&format!(
                    "window.__indaxSetAdblock && window.__indaxSetAdblock({})",
                    on
                ));
            }

            // Al cargar la NTP: sincronizar cuentas (lista completa del
            // backend, para que las creadas en otra pestaña/arranque
            // existan aquí), aplicar la activa y atender pendientes
            // de los botones de ajustes/historial de la toolbar.
            if matches!(payload.event(), PageLoadEvent::Finished) && is_ntp_url(&u) {
                let (accounts_json, active_json, pending, history_json) = {
                    let state = app_load.state::<AppState>();
                    let inner = state.0.lock().expect("lock estado");
                    let all = serde_json::to_string(&accounts_out(&inner)).unwrap_or_default();
                    let act = inner
                        .accounts
                        .iter()
                        .find(|a| a.id == inner.active_account)
                        .cloned();
                    let act_js = act
                        .as_ref()
                        .map(|a| serde_json::to_string(a).unwrap_or_default())
                        .unwrap_or_default();
                    let pend = inner.pending_sidebar.clone();
                    let hist = if pend == "history" {
                        serde_json::to_string(&inner.global_history).unwrap_or_default()
                    } else {
                        String::new()
                    };
                    (all, act_js, pend, hist)
                };
                {
                    let state = app_load.state::<AppState>();
                    let mut inner = state.0.lock().expect("lock estado");
                    inner.pending_sidebar.clear();
                }
                let mut script = String::new();
                if !accounts_json.is_empty() {
                    script.push_str(&format!(
                        "window.__indaxSyncAccounts && window.__indaxSyncAccounts({});",
                        accounts_json
                    ));
                }
                if !active_json.is_empty() {
                    script.push_str(&format!(
                        "window.__indaxApplyAccount && window.__indaxApplyAccount({});",
                        active_json
                    ));
                }
                if pending == "personalize" {
                    script.push_str(
                        "window.__indaxOpenSettings && window.__indaxOpenSettings();",
                    );
                } else if pending == "history" && !history_json.is_empty() {
                    let incog = {
                        let state = app_load.state::<AppState>();
                        let inner = state.0.lock().expect("lock estado");
                        inner
                            .infos
                            .get(&id_load)
                            .map(|t| t.incognito)
                            .unwrap_or(false)
                    };
                    script.push_str(&format!(
                        "window.__indaxShowHistory && window.__indaxShowHistory({}, {});",
                        history_json, incog
                    ));
                }
                if !script.is_empty() {
                    let _ = webview.eval(&script);
                }
            }

            // Título real de la página (document.title) al terminar de cargar.
            if matches!(payload.event(), PageLoadEvent::Finished) && !is_ntp_url(&u) {
                let app_title = app_load.clone();
                let id_title = id_load.clone();
                let url_hist = u.clone();
                let _ = webview.eval_with_callback("document.title", move |res: String| {
                    let title = parse_js_string(&res);
                    if !title.is_empty() {
                        update_history_title(&app_title, &url_hist, &title);
                    }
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

    if incognito {
        // Datos efímeros en un directorio temporal propio (se borra al
        // cerrar la pestaña): cookies/localStorage no persisten.
        let dir = std::env::temp_dir()
            .join(format!("indax-incognito-{}-{}", std::process::id(), id));
        let _ = std::fs::create_dir_all(&dir);
        {
            let state = app.state::<AppState>();
            let mut inner = state.0.lock().expect("lock estado");
            inner.incognito_dirs.insert(id.to_string(), dir.clone());
        }
        builder = builder.data_directory(dir);
        // TOR opcional (ver docs/INCOGNITO-TOR.md): si hay proxy SOCKS
        // configurado, las pestañas incógnito salen por él (WebView2
        // honra --proxy-server; otros motores lo ignoran de momento).
        if let Ok(proxy) = std::env::var(concat!("IND", "AX_TOR_PROXY")) {
            let proxy = proxy.trim();
            if !proxy.is_empty() {
                builder = builder.additional_browser_args(&format!(
                    "--proxy-server={} --proxy-bypass-list=localhost;127.0.0.1",
                    proxy
                ));
            }
        }
    }

    window
        .add_child(builder, pos, size)
        .map_err(|e| e.to_string())
}

fn create_tab(app: &AppHandle, target: Option<String>, incognito: bool) -> Result<String, String> {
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
    let view = spawn_webview(app, &window, &id, &url, incognito)?;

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
                incognito,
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
        // Backoff: sondeos frecuentes solo al principio; y nada de IPC
        // mientras la ventana está minimizada (CPU en Windows).
        for delay in [800u64, 800, 800, 800, 2000, 2000, 2000, 2000] {
            std::thread::sleep(std::time::Duration::from_millis(delay));
            let minimized = app
                .get_window("main")
                .map(|win| win.is_minimized().unwrap_or(false))
                .unwrap_or(false);
            if minimized {
                continue;
            }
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
    let (removed_view, incognito_dir) = {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        let was_active = inner.active.as_deref() == Some(id);
        // Vecino en orden de creación (antes: clave arbitraria del HashMap).
        let pos = inner.tab_order.iter().position(|x| x == id);
        let view = inner.views.remove(id);
        inner.infos.remove(id);
        inner.histories.remove(id);
        inner.last_active.remove(id);
        inner.ad_counts.remove(id);
        inner.tab_order.retain(|x| x != id);
        if was_active {
            inner.active = match pos {
                Some(0) => inner.tab_order.first().cloned(),
                Some(i) => inner
                    .tab_order
                    .get(i - 1)
                    .or_else(|| inner.tab_order.first())
                    .cloned(),
                None => inner.tab_order.first().cloned(),
            };
        }
        let dir = inner.incognito_dirs.remove(id);
        (view, dir)
    };
    if let Some(view) = removed_view {
        let _ = view.close();
    }
    if let Some(dir) = incognito_dir {
        // El proceso web puede tardar un instante en soltar los ficheros:
        // reintentar en segundo plano en vez de fallar en silencio.
        std::thread::spawn(move || {
            for _ in 0..20 {
                if std::fs::remove_dir_all(&dir).is_ok() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
        });
    }
    // Nunca dejar la ventana sin pestaña.
    let needs_new = {
        let state = app.state::<AppState>();
        let empty = state.0.lock().expect("lock estado").infos.is_empty();
        empty
    };
    if needs_new {
        let _ = create_tab(app, None, false);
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
        inner.ad_counts.remove(id);
        // Marcar descartada si existe info; la webview retirada se cierra
        // SIEMPRE fuera (antes, los return anticipados dejaban una
        // webview huérfana visible al quitarla del mapa sin cerrarla).
        if let Some(info) = inner.infos.get_mut(id) {
            info.discarded = true;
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
        std::thread::sleep(std::time::Duration::from_secs(20));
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
    create_tab(&app, url, false)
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
    let discarded_url: Option<(Url, bool)> = {
        let state = app.state::<AppState>();
        let inner = state.0.lock().expect("lock estado");
        match inner.infos.get(&id) {
            Some(info) if info.discarded => Some((
                Url::parse(&info.url).unwrap_or_else(|_| ntp_url(&app)),
                info.incognito,
            )),
            _ => None,
        }
    };
    if let Some((url, incognito)) = discarded_url {
        if let Some(window) = app.get_window("main") {
            if let Ok(view) = spawn_webview(&app, &window, &id, &url, incognito) {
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
    let result = if win.is_maximized().unwrap_or(false) {
        win.unmaximize()
    } else {
        win.maximize()
    }
    .map_err(|e| e.to_string());
    if result.is_ok() {
        emit_state(&app); // la toolbar repinta ▢/❏ según isMaximized
    }
    result
}

#[tauri::command]
fn win_close(app: AppHandle) -> Result<(), String> {
    let win = app.get_window("main").ok_or("sin ventana")?;
    win.close().map_err(|e| e.to_string())
}

fn toggle_fullscreen_inner(app: &AppHandle) -> Result<(), String> {
    let win = app.get_window("main").ok_or("sin ventana")?;
    let cur = win.is_fullscreen().unwrap_or(false);
    let result = win.set_fullscreen(!cur).map_err(|e| e.to_string());
    if result.is_ok() {
        emit_state(app);
    }
    result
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

#[tauri::command]
fn new_incognito_tab(app: AppHandle) -> Result<String, String> {
    create_tab(&app, None, true)
}

/// Abre la NTP (creándola si hace falta) y ejecuta una acción pendiente
/// en ella al cargar: ajustes ("personalize") o historial ("history").
fn open_ntp_special(app: &AppHandle, kind: &str) -> Result<(), String> {
    let ntp_id: Option<String> = {
        let state = app.state::<AppState>();
        let inner = state.0.lock().expect("lock estado");
        // Preferir la activa si es NTP; si no, la primera en orden.
        let active_is_ntp = inner
            .active
            .as_ref()
            .and_then(|id| inner.infos.get(id))
            .map(|t| is_ntp_url(&t.url))
            .unwrap_or(false);
        if active_is_ntp {
            inner.active.clone()
        } else {
            inner
                .tab_order
                .iter()
                .find(|id| {
                    inner
                        .infos
                        .get(*id)
                        .map(|t| is_ntp_url(&t.url))
                        .unwrap_or(false)
                })
                .cloned()
        }
    };
    match ntp_id {
        Some(id) => {
            switch_to(app.clone(), id.clone());
            let script = if kind == "history" {
                let (hist, incog) = {
                    let state = app.state::<AppState>();
                    let inner = state.0.lock().expect("lock estado");
                    (
                        serde_json::to_string(&inner.global_history).unwrap_or_default(),
                        inner
                            .infos
                            .get(&id)
                            .map(|t| t.incognito)
                            .unwrap_or(false),
                    )
                };
                format!(
                    "window.__indaxShowHistory && window.__indaxShowHistory({}, {})",
                    hist, incog
                )
            } else {
                "window.__indaxOpenSettings && window.__indaxOpenSettings()".to_string()
            };
            let state = app.state::<AppState>();
            let view = {
                let inner = state.0.lock().expect("lock estado");
                inner.views.get(&id).cloned()
            };
            if let Some(view) = view {
                let _ = view.eval(&script);
            }
            Ok(())
        }
        None => {
            {
                let state = app.state::<AppState>();
                let mut inner = state.0.lock().expect("lock estado");
                inner.pending_sidebar = kind.to_string();
            }
            create_tab(app, None, false)?;
            Ok(())
        }
    }
}

#[tauri::command]
fn open_settings_tab(app: AppHandle) -> Result<(), String> {
    open_ntp_special(&app, "personalize")
}

#[tauri::command]
fn open_history_tab(app: AppHandle) -> Result<(), String> {
    open_ntp_special(&app, "history")
}

#[tauri::command]
fn get_accounts(app: AppHandle) -> AccountsOut {
    let state = app.state::<AppState>();
    let inner = state.0.lock().expect("lock estado");
    accounts_out(&inner)
}

/// Cambia la cuenta activa desde el rail de la UI: persiste y avisa a las
/// NTP abiertas (eval __indaxApplyAccount) y a la propia toolbar.
#[tauri::command]
fn set_active_account(app: AppHandle, id: String) -> Result<(), String> {
    let acc = {
        let state = app.state::<AppState>();
        let mut inner = state.0.lock().expect("lock estado");
        let Some(acc) = inner.accounts.iter().find(|a| a.id == id).cloned() else {
            return Err("cuenta desconocida".to_string());
        };
        inner.active_account = id.clone();
        persist_ui_state(&inner);
        let out = accounts_out(&inner);
        let _ = app.emit_to("main", "indax-accounts", &out);
        acc
    };
    if let Ok(name_js) = serde_json::to_string(&acc) {
        eval_all_pages(
            &app,
            &format!(
                "window.__indaxApplyAccount && window.__indaxApplyAccount({})",
                name_js
            ),
        );
    }
    Ok(())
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
            win_toggle_fullscreen,
            get_accounts,
            set_active_account,
            new_incognito_tab,
            open_settings_tab,
            open_history_tab
        ])
        .setup(|app| {
            load_ui_state(app.handle());
            let handle = app.handle().clone();
            if let Some(window) = app.get_window("main") {
                let h = handle.clone();
                window.on_window_event(move |event| {
                    // ScaleFactorChanged: al mover la ventana entre
                    // monitores con distinto DPI hay que reaplicar el
                    // canvas o queda descuadrado.
                    if matches!(
                        event,
                        WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
                    ) {
                        apply_layout(&h);
                        // Al maximizar, el WM asienta el estado DESPUÉS de
                        // nuestra llamada: este emit (ya con isMaximized
                        // correcto) es el que repinta ▢/❏. La dedup de
                        // emit_state evita spam durante arrastres.
                        emit_state(&h);
                    }
                });
            }
            create_tab(&handle, None, false)?;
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
