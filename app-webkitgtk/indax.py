#!/usr/bin/env python3
"""Indax (WebKitGTK) — navegador ligero para Linux, sin Electron ni Chromium.

Usa WebKitGTK 4.1 (el motor de GNOME Web/Epiphany, del sistema) + GTK3.
Mismo resultado visual que el resto de Indax: verde menta sobre negro puro,
paleta leída de palette/indax-palette.json.

Alternativa ligera y rápida: no descarga ni empaqueta un navegador entero;
el motor lo pone el sistema operativo. Ver docs/ALTERNATIVAS.md.

Requisitos (Debian/Ubuntu):
    sudo apt install python3-gi gir1.2-webkit2-4.1 gir1.2-gtk-3.0
    # en esta sesion de desarrollo (python de codespace sin PyGObject) se
    # ejecuta con el python del sistema: /usr/bin/python3

Uso:
    python3 indax.py [URL]
Atajos: Ctrl+T nueva pestaña · Ctrl+W cerrar · Ctrl+L dirección · Ctrl+R recargar
"""
import json
import sys
import time
from pathlib import Path
from urllib.parse import quote, urlparse

import gi

gi.require_version("GLib", "2.0")
gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, GLib, Gtk, WebKit2  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SEARCH_URL = "https://lite.duckduckgo.com/lite/?q="
NTP_FILE = ROOT / "extensions/indax-newtab/newtab.html"
ICON_FILE = ROOT / "assets/icons/indax-128.png"

# --- Adblocker (mismo criterio que en Tauri, ver ADBLOCK_SCRIPT en main.rs):
# quita contenedores de anuncios y corta fetch/XHR a hosts de publicidad;
# a nivel de navegación principal decide-policy cancela esos dominios.
BLOCKED_SUFFIXES = (
    "doubleclick.net", "googlesyndication.com", "googleadservices.com",
    "amazon-adsystem.com", "adsrvr.org", "adnxs.com", "criteo.com",
    "pubmatic.com", "rubiconproject.com", "taboola.com", "outbrain.com",
    "smartadserver.com", "scorecardresearch.com", "connect.facebook.net",
    "googletagmanager.com", "google-analytics.com", "mgid.com",
    "propellerads.com",
)


def is_blocked_host(host):
    host = (host or "").lower()
    return any(host == s or host.endswith("." + s) for s in BLOCKED_SUFFIXES)


ADBLOCK_JS = r"""
window.__INDAXA_GTK__ = true;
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
  var SEL = 'ins.adsbygoogle,iframe[src*="doubleclick"],iframe[src*="googlesyndication"],[id^="google_ads_"],[data-ad-slot],[data-google-query-id],[class*="ad-slot"]';
  var style = document.createElement('style');
  style.textContent = SEL + '{display:none!important;height:0!important}';
  function sweep() {
    try { document.querySelectorAll(SEL).forEach(function (el) { el.remove(); }); } catch (e) {}
  }
  function sweepRoot(root) {
    if (!root || root.nodeType !== 1) return;
    try {
      if (root.matches && root.matches(SEL)) { root.remove(); return; }
      if (root.querySelectorAll) {
        root.querySelectorAll(SEL).forEach(function (el) { el.remove(); });
      }
    } catch (e) {}
  }
  function attachStyle() {
    if (!style.isConnected && document.head) document.head.appendChild(style);
  }
  var rafPending = false;
  var pendingRoots = null;
  try {
    new MutationObserver(function (muts) {
      if (document.hidden) return;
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
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
  attachStyle();
  sweep();
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      var u = typeof input === 'string' ? input : (input && input.url);
      if (u && blocked(u)) return Promise.reject(new TypeError('indax-adblock'));
      return origFetch.apply(this, arguments);
    };
  }
})();
"""


def load_palette():
    defaults = {
        "black": {"pure": "#000000", "abyss": "#020604", "panel": "#050A07",
                  "raised": "#07110B", "elevated": "#0A1810", "hover": "#0E2417"},
        "mint": {"primary": "#34D399", "bright": "#6EE7B7", "soft": "#A7F3D0",
                 "deep": "#059669"},
        "text": {"primary": "#E8FFF3", "secondary": "#9EC9B2", "muted": "#5F7D6B"},
        "semantic": {"danger": "#FF5C5C"},
    }
    path = ROOT / "palette/indax-palette.json"
    if path.exists():
        try:
            data = json.loads(path.read_text())
            return data.get("colors", defaults)
        except (ValueError, OSError):
            pass
    return defaults


C = load_palette()


def to_navigable_url(value):
    raw = (value or "").strip()
    if not raw:
        return NTP_FILE.as_uri() if NTP_FILE.exists() else SEARCH_URL
    if raw.startswith(("http://", "https://", "file://", "about:")):
        return raw
    looks_like_url = " " not in raw and "." in raw.split("/")[0]
    if looks_like_url:
        return raw if "://" in raw else f"https://{raw}"
    return SEARCH_URL + quote(raw)


def is_ntp_url(url):
    return not url or url == "about:blank" or "newtab.html" in url


def build_css():
    b, m, t = C["black"], C["mint"], C["text"]
    return f"""
window, .indax-bg {{ background-color: {b['pure']}; color: {t['primary']};
                     font-family: "Times New Roman", "Liberation Serif", serif; }}
button, entry, label {{ font-family: "Times New Roman", "Liberation Serif", serif; }}
.indax-tabsbar {{
    background-color: {b['abyss']};
    border-bottom: 1px solid alpha({m['soft']}, 0.14);
    padding: 6px 8px 0 8px;
}}
.indax-addressbar {{
    background-color: {b['pure']};
    border-bottom: 1px solid alpha({m['soft']}, 0.14);
    padding: 7px 8px;
}}
.indax-tab {{ background-color: transparent; background-image: none; border: none;
              border-radius: 0;
              color: {t['secondary']}; padding: 7px 10px; }}
.indax-tab:hover {{ background-color: {b['panel']}; }}
.indax-tab.active {{ background-color: {b['pure']}; background-image: none;
                     color: {t['primary']};
                     box-shadow: inset 0 0 0 1px alpha({m['soft']}, 0.14); }}
.indax-tab-close {{ background: transparent; background-image: none; border: none;
                    color: {t['muted']}; padding: 0 2px; box-shadow: none; }}
.indax-tab-close:hover {{ color: {C['semantic']['danger']}; }}
.indax-navbtn {{ background: transparent; background-image: none; border: none;
                border-radius: 0;
                color: {t['secondary']}; padding: 6px 10px; box-shadow: none; }}
.indax-navbtn:hover:not(:disabled) {{ background-color: {b['hover']}; color: {m['primary']}; }}
.indax-navbtn:disabled {{ opacity: 0.32; }}
.indax-omnibox {{ background-color: {b['raised']}; background-image: none;
                  border: 1px solid alpha({m['soft']}, 0.14); border-radius: 0;
                  color: {t['primary']}; padding: 6px 14px; }}
.indax-omnibox:focus {{ border-color: alpha({m['primary']}, 0.38); }}
.indax-newtab-btn {{ background: transparent; background-image: none; border: none;
                    color: {t['secondary']};
                    font-size: 18px; padding: 4px 9px; border-radius: 0;
                    box-shadow: none; }}
.indax-newtab-btn:hover {{ background-color: {b['hover']}; color: {m['primary']}; }}
.indax-brand {{ color: {t['primary']}; font-weight: bold; letter-spacing: 2px;
                font-size: 12px; }}
"""


class Tab:
    def __init__(self, app, view):
        self.app = app
        self.view = view
        self.title = "Nueva pestaña"
        self.url = ""
        self.loading = False
        self.incognito = False
        # --- botón-pestaña en la barra ---
        self.button = Gtk.Button()
        self.button.get_style_context().add_class("indax-tab")
        hbox = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=7)
        self.spinner = Gtk.Spinner()
        self.spinner.set_size_request(14, 14)
        self.fav_icon = Gtk.Image()
        self.fav_stack = Gtk.Stack()
        self.fav_stack.add_named(self.fav_icon, "icon")
        self.fav_stack.add_named(self.spinner, "spinner")
        hbox.pack_start(self.fav_stack, False, False, 0)
        self.label = Gtk.Label(label=self.title)
        self.label.set_ellipsize(3)  # END
        self.label.set_max_width_chars(24)
        hbox.pack_start(self.label, True, True, 0)
        close = Gtk.Button(label="×")
        close.get_style_context().add_class("indax-tab-close")
        close.connect("clicked", lambda *_: app.close_tab(self))
        hbox.pack_start(close, False, False, 0)
        self.button.add(hbox)
        self.button.connect("clicked", lambda *_: app.show_tab(self))

    def refresh(self):
        self.label.set_text(("◐ " + self.title) if self.incognito else self.title)
        active = self.app.active_tab is self
        ctx = self.button.get_style_context()
        if active:
            ctx.add_class("active")
        else:
            ctx.remove_class("active")
        if self.loading:
            self.fav_stack.set_visible_child_name("spinner")
            self.spinner.start()
        else:
            self.fav_stack.set_visible_child_name("icon")
            self.spinner.stop()


class IndaxWindow(Gtk.Window):
    def __init__(self):
        super().__init__(title="Indax")
        self.set_default_size(1280, 800)
        self.set_position(Gtk.WindowPosition.CENTER)
        if ICON_FILE.exists():
            try:
                self.set_icon_from_file(str(ICON_FILE))
            except GLib.Error:
                pass

        self.tabs = []
        self.active_tab = None
        self.history_list = []  # [{url,title,ts}] sin incógnito
        self.pending_action = ""  # "settings" | "history" al cargar la NTP

        vbox = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=0)
        vbox.get_style_context().add_class("indax-bg")
        self.add(vbox)

        # --- fila de pestañas ---
        tabsbar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4)
        tabsbar.get_style_context().add_class("indax-tabsbar")
        self.tabs_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4)
        tabsbar.pack_start(self.tabs_box, True, True, 0)
        newbtn = Gtk.Button(label="+")
        newbtn.get_style_context().add_class("indax-newtab-btn")
        newbtn.set_tooltip_text("Nueva pestaña (Ctrl+T)")
        newbtn.connect("clicked", lambda *_: self.open_tab(None))
        tabsbar.pack_start(newbtn, False, False, 0)
        brand = Gtk.Label(
            label=f"IND<span foreground=\"{C['mint']['primary']}\">A</span>X")
        brand.set_use_markup(True)
        brand.get_style_context().add_class("indax-brand")
        tabsbar.pack_start(brand, False, False, 6)
        vbox.pack_start(tabsbar, False, False, 0)

        # --- fila de dirección ---
        addrbar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4)
        addrbar.get_style_context().add_class("indax-addressbar")
        self.back_btn = self._nav_button("‹", "Atrás", lambda *_: self.active_tab and self.active_tab.view.go_back())
        self.fwd_btn = self._nav_button("›", "Adelante", lambda *_: self.active_tab and self.active_tab.view.go_forward())
        self.reload_btn = self._nav_button("⟳", "Recargar (Ctrl+R)",
                                           lambda *_: self.active_tab and self.active_tab.view.reload())
        addrbar.pack_start(self.back_btn, False, False, 0)
        addrbar.pack_start(self.fwd_btn, False, False, 0)
        addrbar.pack_start(self.reload_btn, False, False, 0)
        self.omnibox = Gtk.Entry()
        self.omnibox.get_style_context().add_class("indax-omnibox")
        self.omnibox.set_placeholder_text("Buscar con DuckDuckGo o escribir una URL")
        self.omnibox.connect("activate", self._on_omnibox_activate)
        self.omnibox.connect("focus-in-event", lambda *_: self.omnibox.select_region(0, -1))
        addrbar.pack_start(self.omnibox, True, True, 0)
        self.settings_btn = self._nav_button(
            "⚙", "Configuración", lambda *_: self._open_special("settings"))
        self.history_btn = self._nav_button(
            "🕘", "Historial", lambda *_: self._open_special("history"))
        self.incognito_btn = self._nav_button(
            "◐", "Nueva pestaña incógnito",
            lambda *_: self.open_tab(None, incognito=True))
        for b in (self.settings_btn, self.history_btn, self.incognito_btn):
            addrbar.pack_start(b, False, False, 0)
        vbox.pack_start(addrbar, False, False, 0)

        # --- contenido: una WebView por pestaña en un Gtk.Stack ---
        self.stack = Gtk.Stack()
        vbox.pack_start(self.stack, True, True, 0)

        self.connect("key-press-event", self._on_key_press)
        self.connect("destroy", Gtk.main_quit)

        # CSS del tema
        provider = Gtk.CssProvider()
        provider.load_from_data(build_css().encode())
        Gtk.StyleContext.add_provider_for_screen(
            Gdk.Screen.get_default(), provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

    def _nav_button(self, label, tooltip, callback):
        btn = Gtk.Button(label=label)
        btn.get_style_context().add_class("indax-navbtn")
        btn.set_tooltip_text(tooltip)
        btn.connect("clicked", callback)
        return btn

    # ---------------- pestañas ----------------
    def make_webview(self, incognito=False):
        if incognito:
            # Contexto efímero: sin cookies/storage persistentes.
            try:
                ctx = WebKit2.WebContext.new_ephemeral()
                view = WebKit2.WebView.new_with_context(ctx)
            except Exception:
                view = WebKit2.WebView()
        else:
            view = WebKit2.WebView()
        settings = view.get_settings()
        settings.set_enable_smooth_scrolling(True)
        settings.set_hardware_acceleration_policy(
            WebKit2.HardwareAccelerationPolicy.ON_DEMAND)
        settings.set_media_playback_requires_user_gesture(False)
        # Adblocker + marca de variante (la NTP conserva su rail en GTK).
        try:
            ucm = view.get_user_content_manager()
            src = ("window.__INDAXA_INCOGNITO__ = true;\n" if incognito else "") + ADBLOCK_JS
            # En GI 4.1 el 3er argumento son los flags (0 = NONE), no None.
            ucm.add_script(WebKit2.UserScript(
                src, WebKit2.UserScriptInjectionTime.START, 0))
        except Exception as e:  # sin adblocker la app sigue, pero avisa
            print("[indax] no se pudo inyectar el adblocker:", e, file=sys.stderr)

        def on_decide_policy(_v, decision, decision_type):
            if decision_type == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
                try:
                    req = decision.get_navigation_action().get_request()
                    if is_blocked_host(urlparse(req.get_uri()).hostname):
                        decision.ignore()
                        return True
                except Exception:
                    pass
            return False

        view.connect("decide-policy", on_decide_policy)
        return view

    def create_tab(self, url=None, *, load=True, incognito=False):
        view = self.make_webview(incognito)
        tab = Tab(self, view)
        tab.incognito = incognito
        self.tabs.append(tab)
        self.tabs_box.pack_start(tab.button, False, False, 0)
        self.stack.add_named(view, f"tab-{id(tab)}")
        self._wire_webview(tab)

        self.show_tab(tab)
        if load:
            view.load_uri(to_navigable_url(url))
        return tab

    def _wire_webview(self, tab):
        view = tab.view

        def on_load_changed(_v, event):
            tab.loading = event in (WebKit2.LoadEvent.STARTED,
                                    WebKit2.LoadEvent.COMMITTED,
                                    WebKit2.LoadEvent.REDIRECTED)
            tab.url = view.get_uri() or tab.url
            tab.refresh()
            self._sync_chrome()
            if event == WebKit2.LoadEvent.FINISHED:
                uri = view.get_uri() or ""
                if not tab.incognito and uri and not is_ntp_url(uri):
                    if not self.history_list or self.history_list[0]["url"] != uri:
                        self.history_list.insert(0, {
                            "url": uri,
                            "title": view.get_title() or uri,
                            "ts": int(time.time()),
                        })
                        del self.history_list[500:]
                if self.pending_action and is_ntp_url(uri):
                    kind, self.pending_action = self.pending_action, ""
                    self._eval_ntp_action(tab, kind)

        def on_title_changed(_v, _pspec):
            title = view.get_title()
            if title and not is_ntp_url(view.get_uri()):
                tab.title = title
            tab.refresh()

        def on_favicon_changed(_v, _pspec):
            # WebKit devuelve un cairo.Surface; lo convertimos a pixbuf 16x16.
            favicon = view.get_favicon()
            if favicon is None:
                return
            try:
                pixbuf = Gdk.pixbuf_get_from_surface(favicon, 0, 0, 16, 16)
            except Exception:
                return
            if pixbuf is not None:
                tab.fav_icon.set_from_pixbuf(pixbuf)
                tab.fav_stack.set_visible_child_name("icon")

        def on_create(_v, action):
            # target=_blank: creamos la pestaña y devolvemos SU vista;
            # WebKit carga ahí la URL pedida.
            new_tab = self.create_tab(None, load=False)
            return new_tab.view

        def on_download(_v, download):
            dest_dir = Path.home() / "Downloads"
            dest_dir.mkdir(exist_ok=True)
            suggested = download.get_destination()
            name = Path(urlparse(suggested).path).name if suggested else "descarga"
            uri = GLib.filename_to_uri(str(dest_dir / (name or "descarga")), "localhost")
            download.set_destination(uri)

        view.connect("load-changed", on_load_changed)
        view.connect("notify::title", on_title_changed)
        view.connect("notify::uri", on_load_changed)
        # En WebKitGTK 4.1 el favicon es la propiedad "favicon" (sin señal propia).
        view.connect("notify::favicon", on_favicon_changed)
        view.connect("create", on_create)
        view.get_context().connect("download-started", on_download)

    def open_tab(self, url, incognito=False):
        return self.create_tab(url, incognito=incognito)

    def _eval_ntp_action(self, tab, kind):
        if kind == "history":
            payload = json.dumps(self.history_list).replace("</", "<\\/")
            inc = "true" if tab.incognito else "false"
            script = f"window.__indaxShowHistory&&window.__indaxShowHistory({payload}, {inc})"
        else:
            script = "window.__indaxOpenSettings&&window.__indaxOpenSettings()"
        try:
            tab.view.evaluate_javascript(script, -1, None, None, None, None)
        except Exception:
            pass

    def _open_special(self, kind):
        # Preferir la pestaña activa si ya es la NTP.
        cand = []
        if self.active_tab is not None:
            cand.append(self.active_tab)
        cand += [t for t in self.tabs if t is not self.active_tab]
        for tab in cand:
            if is_ntp_url(tab.view.get_uri() or tab.url):
                self.show_tab(tab)
                self._eval_ntp_action(tab, kind)
                return
        self.pending_action = kind
        self.open_tab(None)

    def show_tab(self, tab):
        if tab not in self.tabs:  # p. ej. clic en ×: el botón padre no resucita la pestaña
            return
        self.active_tab = tab
        self.stack.set_visible_child_name(f"tab-{id(tab)}")
        # Sin esto, una webview añadida con la ventana ya mostrada (p. ej.
        # al recrear la última pestaña cerrada) no se mapea nunca y la
        # página carga... en negro. La inicial se salvaba por show_all().
        tab.view.show()
        for t in self.tabs:
            t.refresh()
        tab.button.show_all()
        self._sync_chrome()

    def close_tab(self, tab):
        if tab not in self.tabs:
            return
        self.tabs.remove(tab)
        tab.button.destroy()
        self.stack.remove(tab.view)
        tab.view.destroy()
        if self.active_tab is tab:
            if self.tabs:
                self.show_tab(self.tabs[-1])
            else:
                self.open_tab(None)
                return
        self._sync_chrome()

    # ---------------- omnibox / navegación ----------------
    def _sync_chrome(self):
        tab = self.active_tab
        if tab is None:
            return
        view = tab.view
        self.back_btn.set_sensitive(view.can_go_back())
        self.fwd_btn.set_sensitive(view.can_go_forward())
        if not self.omnibox.has_focus():
            uri = tab.url or view.get_uri() or ""
            self.omnibox.set_text("" if is_ntp_url(uri) else uri)

    def _on_omnibox_activate(self, _entry):
        if self.active_tab is not None:
            self.active_tab.view.load_uri(to_navigable_url(self.omnibox.get_text()))

    def _on_key_press(self, _win, event):
        if not (event.state & Gdk.ModifierType.CONTROL_MASK):
            return False
        key = Gdk.keyval_to_lower(event.keyval)
        if key == Gdk.KEY_t:
            self.open_tab(None)
            return True
        if key == Gdk.KEY_w:
            if self.active_tab is not None:
                self.close_tab(self.active_tab)
            return True
        if key == Gdk.KEY_l:
            self.omnibox.grab_focus()
            return True
        if key == Gdk.KEY_r and self.active_tab is not None:
            self.active_tab.view.reload()
            return True
        return False


def main(argv):
    if "--version" in argv:
        print("Indax (WebKitGTK) 0.1.0")
        return 0
    url = next((a for a in argv[1:] if not a.startswith("-")), None)

    win = IndaxWindow()
    win.open_tab(url)
    win.show_all()
    Gtk.main()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
