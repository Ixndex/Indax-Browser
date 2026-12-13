"""Tests de Indax: paleta/contraste, manifiestos, launcher, parches, args.gn."""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "patches"))


def load_json(*parts):
    return json.loads(ROOT.joinpath(*parts).read_text())


def luminance(hexc):
    c = [int(hexc[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    c = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def contrast(a, b):
    la, lb = luminance(a), luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def rgb_list(hexc):
    h = hexc.lstrip("#")
    return [int(h[i:i + 2], 16) for i in (0, 2, 4)]


class TestPalette(unittest.TestCase):
    def setUp(self):
        self.c = load_json("palette", "indax-palette.json")["colors"]

    def test_pure_black(self):
        self.assertEqual(self.c["black"]["pure"], "#000000")

    def test_contrast_aaa_mint_and_text(self):
        black = self.c["black"]["pure"]
        self.assertGreaterEqual(contrast(self.c["mint"]["primary"], black), 7.0)
        self.assertGreaterEqual(contrast(self.c["text"]["primary"], black), 7.0)
        self.assertGreaterEqual(contrast(self.c["text"]["secondary"], black), 7.0)
        # Muted solo debe usarse como secundario: al menos AA normal.
        self.assertGreaterEqual(contrast(self.c["text"]["muted"], black), 4.5)
        # Texto negro sobre boton menta: AAA.
        self.assertGreaterEqual(contrast(black, self.c["mint"]["primary"]), 7.0)

    def test_css_generated_from_palette(self):
        css = (ROOT / "palette/indax.css").read_text()
        self.assertIn("--indax-black: #000000", css)
        self.assertIn(self.c["mint"]["primary"], css)
        soft = rgb_list(self.c["mint"]["soft"])
        expected = "--indax-border: rgba({}, {}, {}, 0.14)".format(*soft)
        self.assertIn(expected, css)


class TestTheme(unittest.TestCase):
    def test_theme_matches_palette(self):
        palette = load_json("palette", "indax-palette.json")["colors"]
        theme = load_json("theme", "manifest.json")
        colors = theme["theme"]["colors"]
        self.assertEqual(colors["frame"], rgb_list(palette["black"]["pure"]))
        self.assertEqual(colors["toolbar"], rgb_list(palette["black"]["abyss"]))
        self.assertEqual(colors["ntp_background"], rgb_list(palette["black"]["pure"]))
        self.assertEqual(colors["ntp_link"], rgb_list(palette["mint"]["primary"]))
        self.assertEqual(colors["omnibox_background"], rgb_list(palette["black"]["raised"]))
        self.assertEqual(colors["tab_text"], rgb_list(palette["text"]["primary"]))

    def test_theme_manifest_valid(self):
        theme = load_json("theme", "manifest.json")
        self.assertEqual(theme["manifest_version"], 3)
        for path in theme["icons"].values():
            self.assertTrue((ROOT / "theme" / path).exists(), path)


class TestNewTab(unittest.TestCase):
    def test_manifest_and_files(self):
        base = ROOT / "extensions/indax-newtab"
        m = load_json("extensions", "indax-newtab", "manifest.json")
        self.assertEqual(m["chrome_url_overrides"]["newtab"], "newtab.html")
        for f in ("newtab.html", "newtab.css", "newtab.js", "indax.css"):
            self.assertTrue((base / f).exists(), f)
        html = (base / "newtab.html").read_text()
        self.assertIn('lang="es"', html)
        self.assertIn("search-input", html)
        # Página principal profesional: calendario, tiempo, sidebar de cuentas
        for needle in ("cal-grid", "weather-temp", "sidebar", "account-form",
                       "account-list", "blur-range", "city-input",
                       "bg-presets", "accent-swatches", "suggestions",
                       "rail-left", "rail-add", "rail-accounts",
                       "adblock-toggle"):
            self.assertIn(needle, html)

    def test_newtab_js_features(self):
        js = (ROOT / "extensions/indax-newtab/newtab.js").read_text()
        for needle in ("renderCalendar", "loadWeather", "openSidebar",
                       "renderAccounts", "fetchSuggestions", "opensearch",
                       "indax.settings", "indax.accounts", "#34D399",
                       "loadAccountData", "switchToAccount",
                       "indax.settings.", "indax.tiles.",
                       "indax-profile", "exportProfile", "bg-file",
                       "syncNow", "indax.syncConfig",
                       "scheduleAutoSync", "syncInFlight", "applyingRemote",
                       "cloudAuth", "/auth/register", "/auth/logout"):
            # las claves por-cuenta se construyen como "indax.settings." + id
            self.assertIn(needle, js)


class TestIcons(unittest.TestCase):
    def test_png_icons_exist_and_are_png(self):
        for size in (16, 48, 128, 512):
            p = ROOT / f"assets/icons/indax-{size}.png"
            self.assertTrue(p.exists(), p)
            self.assertEqual(p.read_bytes()[:8], b"\x89PNG\r\n\x1a\n")

    def test_icon_svg_is_circle_and_ix_times_transparent(self):
        svg = (ROOT / "assets/indax.svg").read_text()
        self.assertIn("<circle", svg)
        self.assertIn(">Ix</text>", svg)
        self.assertIn("Times New Roman", svg)
        # Transparente: nada de fondo negro en el icono.
        self.assertNotIn("#000000", svg)
        self.assertNotIn("<rect", svg)


class TestGnArgs(unittest.TestCase):
    def test_optimized_release_args(self):
        text = (ROOT / "config/gn-args/args.gn").read_text()
        for needle in ("is_official_build = true", "enable_lto = true",
                       "thin_lto_enable_optimizations = true",
                       "symbol_level = 0", "is_chrome_branded = false",
                       "proprietary_codecs = true", "enable_widevine = true"):
            self.assertIn(needle, text)


class TestLauncher(unittest.TestCase):
    def _fake_browser(self, tmp):
        fake = Path(tmp) / "fake-chrome"
        fake.write_text("#!/bin/sh\necho fake-chrome \"$@\"\n")
        fake.chmod(0o755)
        return fake

    def test_dry_run_balanced_contains_flags_and_theme(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ, INDAX_BROWSER_BIN=str(self._fake_browser(tmp)),
                       INDAX_HOME=str(Path(tmp) / "profile"))
            out = subprocess.run(
                ["bash", str(ROOT / "launcher/indax.sh"), "--dry-run"],
                capture_output=True, text=True, env=env, check=True).stdout
            self.assertIn("--enable-gpu-rasterization", out)
            self.assertIn("--enable-zero-copy", out)
            self.assertIn("--load-extension=", out)
            self.assertIn("theme", out)
            self.assertIn("indax-newtab", out)

    def test_dry_run_no_extensions_and_profile(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ, INDAX_BROWSER_BIN=str(self._fake_browser(tmp)))
            out = subprocess.run(
                ["bash", str(ROOT / "launcher/indax.sh"), "--dry-run",
                 "--no-extensions", "--profile=privacy"],
                capture_output=True, text=True, env=env, check=True).stdout
            self.assertNotIn("--load-extension", out)
            self.assertIn("--disable-sync", out)

    def test_unknown_profile_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ, INDAX_BROWSER_BIN=str(self._fake_browser(tmp)))
            r = subprocess.run(
                ["bash", str(ROOT / "launcher/indax.sh"), "--dry-run",
                 "--profile=nope"],
                capture_output=True, text=True, env=env)
            self.assertNotEqual(r.returncode, 0)


class TestTauriFrontendSources(unittest.TestCase):
    """La toolbar es fuente propia de Tauri desde que Electron se retiró."""

    def test_toolbar_sources_in_tauri_frontend(self):
        base = ROOT / "app-tauri/frontend"
        for f in ("toolbar.html", "toolbar.css", "toolbar.js"):
            self.assertTrue((base / f).exists(), f)
        sync = (ROOT / "app-tauri/scripts/sync.mjs").read_text()
        self.assertNotIn("app-electron", sync)

    def test_electron_retired(self):
        self.assertFalse(
            (ROOT / "app-electron").exists(),
            "Electron se retiró: Tauri/WebKitGTK son las variantes ligeras")


class TestSyncServer(unittest.TestCase):
    """Mini-backend local: endpoints reales, auth y control de conflictos."""

    @unittest.skipUnless(shutil.which("node"), "node no disponible")
    def test_endpoints_auth_and_conflict(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        profile = {
            "app": "indax-profile", "version": 1,
            "accounts": [{"id": "guest", "name": "Invitado", "email": "",
                          "color": "#34D399"}],
            "activeAccountId": "guest", "dataByAccount": {},
        }

        def req(method, path, headers=None, body=None):
            data = json.dumps(body).encode() if body is not None else None
            r = urllib.request.Request(base + path, data=data, method=method,
                                         headers=headers or {})
            try:
                with urllib.request.urlopen(r, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode())

        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ, PORT=str(port),
                       INDAX_SYNC_KEY="clave-de-prueba",
                       INDAX_SYNC_DATA=str(Path(tmp) / "store.json"))
            proc = subprocess.Popen(
                ["node", str(ROOT / "sync-server/server.mjs")], env=env,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                deadline = None
                import time
                deadline = time.time() + 10
                while time.time() < deadline:
                    try:
                        code, body = req("GET", "/health")
                        break
                    except Exception:
                        time.sleep(0.2)
                else:
                    self.fail("el servidor de sync no respondió a /health")
                self.assertEqual(code, 200)
                self.assertTrue(body["ok"])

                code, _ = req("GET", "/profile")
                self.assertEqual(code, 401)  # sin clave

                key_h = {"x-indax-key": "clave-de-prueba",
                         "content-type": "application/json"}
                code, body = req("GET", "/profile", key_h)
                self.assertEqual((code, body["rev"], body["profile"]), (200, 0, None))

                code, body = req("PUT", "/profile",
                                 {**key_h, "x-indax-base-rev": "0"}, profile)
                self.assertEqual((code, body["rev"]), (200, 1))

                # Conflicto: base-rev desactualizada
                code, _ = req("PUT", "/profile",
                              {**key_h, "x-indax-base-rev": "0"}, profile)
                self.assertEqual(code, 409)

                # Perfil inválido
                code, _ = req("PUT", "/profile",
                              {**key_h, "x-indax-base-rev": "1"}, {"app": "otro"})
                self.assertEqual(code, 400)

                code, body = req("GET", "/profile", key_h)
                self.assertEqual(code, 200)
                self.assertEqual(body["profile"]["accounts"][0]["name"], "Invitado")
            finally:
                proc.terminate()
                proc.wait(timeout=5)


class TestSyncServerMultiProfile(unittest.TestCase):
    """Multi-perfil: cada clave tiene su propio almacén aislado."""

    @unittest.skipUnless(shutil.which("node"), "node no disponible")
    def test_isolation_and_add_profile(self):
        import re
        import time
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        profile = {
            "app": "indax-profile", "version": 1,
            "accounts": [{"id": "guest", "name": "De Alice", "email": "",
                          "color": "#34D399"}],
            "activeAccountId": "guest", "dataByAccount": {},
        }

        def req(method, path, headers=None, body=None):
            data = json.dumps(body).encode() if body is not None else None
            r = urllib.request.Request(base + path, data=data, method=method,
                                         headers=headers or {})
            try:
                with urllib.request.urlopen(r, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode())

        def wait_health():
            deadline = time.time() + 10
            while time.time() < deadline:
                try:
                    code, body = req("GET", "/health")
                    if code == 200:
                        return body
                except Exception:
                    pass
                time.sleep(0.2)
            self.fail("el servidor multi-perfil no respondió")

        with tempfile.TemporaryDirectory() as tmp:
            data_file = str(Path(tmp) / "store.json")
            env = dict(os.environ, PORT=str(port),
                       INDAX_SYNC_DATA=data_file,
                       INDAX_PROFILES="alice:clave-alice,bea:clave-bea")
            env.pop("IND" + "AX_SYNC_KEY", None)  # sin clave única heredada
            proc = subprocess.Popen(
                ["node", str(ROOT / "sync-server/server.mjs")], env=env,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                health = wait_health()
                self.assertEqual(sorted(health["profiles"]), ["alice", "bea"])
                h_alice = {"x-indax-key": "clave-alice",
                           "content-type": "application/json"}
                h_bea = {"x-indax-key": "clave-bea",
                         "content-type": "application/json"}
                code, body = req("PUT", "/profile",
                                 {**h_alice, "x-indax-base-rev": "0"}, profile)
                self.assertEqual((code, body["rev"], body["namespace"]), (200, 1, "alice"))
                code, body = req("GET", "/profile", h_bea)
                self.assertEqual((code, body["rev"], body["profile"]), (200, 0, None))
            finally:
                proc.terminate()
                proc.wait(timeout=5)

            # add-profile por CLI y arranque con el fichero resultante
            cli_env = dict(os.environ, INDAX_SYNC_DATA=data_file)
            out = subprocess.run(
                ["node", str(ROOT / "sync-server/server.mjs"),
                 "add-profile", "carol"],
                env=cli_env, capture_output=True, text=True, timeout=15)
            self.assertEqual(out.returncode, 0, out.stderr)
            m = re.search(r"Clave de emparejamiento: ([0-9a-f]+)", out.stdout)
            self.assertIsNotNone(m, out.stdout)
            carol_key = m.group(1)

            proc = subprocess.Popen(
                ["node", str(ROOT / "sync-server/server.mjs")], env=env,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                health = wait_health()
                self.assertIn("carol", health["profiles"])
                code, body = req("GET", "/profile",
                                 {"x-indax-key": carol_key})
                self.assertEqual((code, body["namespace"], body["rev"]),
                                 (200, "carol", 0))
            finally:
                proc.terminate()
                proc.wait(timeout=5)


class TestSyncServerHttps(unittest.TestCase):
    """HTTPS opcional del mini-backend con certificado autofirmado."""

    @unittest.skipUnless(shutil.which("node") and shutil.which("openssl"),
                         "node/openssl no disponibles")
    def test_https_roundtrip(self):
        import ssl
        import time
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        base = f"https://127.0.0.1:{port}"
        ctx = ssl._create_unverified_context()  # cert autofirmado de test
        profile = {
            "app": "indax-profile", "version": 1,
            "accounts": [{"id": "guest", "name": "TLS", "email": "",
                          "color": "#34D399"}],
            "activeAccountId": "guest", "dataByAccount": {},
        }

        def req(method, path, headers=None, body=None):
            data = json.dumps(body).encode() if body is not None else None
            r = urllib.request.Request(base + path, data=data, method=method,
                                         headers=headers or {})
            try:
                with urllib.request.urlopen(r, timeout=5, context=ctx) as resp:
                    return resp.status, json.loads(resp.read().decode())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode())

        with tempfile.TemporaryDirectory() as tmp:
            cert = Path(tmp) / "cert.pem"
            key = Path(tmp) / "key.pem"
            subprocess.run(
                ["openssl", "req", "-x509", "-newkey", "rsa:2048",
                 "-keyout", str(key), "-out", str(cert), "-days", "1",
                 "-nodes", "-subj", "/CN=indax-sync"],
                capture_output=True, timeout=60, check=True)
            env = dict(os.environ, PORT=str(port),
                       INDAX_SYNC_KEY="clave-tls",
                       INDAX_SYNC_TLS_CERT=str(cert),
                       INDAX_SYNC_TLS_KEY=str(key),
                       INDAX_SYNC_DATA=str(Path(tmp) / "store.json"))
            env.pop("IND" + "AX_PROFILES", None)
            proc = subprocess.Popen(
                ["node", str(ROOT / "sync-server/server.mjs")], env=env,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                deadline = time.time() + 10
                while time.time() < deadline:
                    try:
                        code, body = req("GET", "/health")
                        break
                    except Exception:
                        time.sleep(0.2)
                else:
                    self.fail("el servidor HTTPS no respondió")
                self.assertEqual((code, body["profiles"]), (200, ["default"]))
                h = {"x-indax-key": "clave-tls",
                     "content-type": "application/json"}
                code, body = req("PUT", "/profile",
                                 {**h, "x-indax-base-rev": "0"}, profile)
                self.assertEqual((code, body["rev"]), (200, 1))
                code, body = req("GET", "/profile", h)
                self.assertEqual(body["profile"]["accounts"][0]["name"], "TLS")
            finally:
                proc.terminate()
                proc.wait(timeout=5)


class TestSyncCloudAuth(unittest.TestCase):
    """Cuentas en la nube: registro/login/logout y convivencia con legacy."""

    @unittest.skipUnless(shutil.which("node"), "node no disponible")
    def test_register_login_logout_and_legacy_key(self):
        import time
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        profile = {
            "app": "indax-profile", "version": 1,
            "accounts": [{"id": "guest", "name": "Nube A", "email": "",
                          "color": "#34D399"}],
            "activeAccountId": "guest", "dataByAccount": {},
        }

        def req(method, path, headers=None, body=None):
            data = json.dumps(body).encode() if body is not None else None
            r = urllib.request.Request(base + path, data=data, method=method,
                                         headers=headers or {})
            try:
                with urllib.request.urlopen(r, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode())

        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ, PORT=str(port),
                       INDAX_SYNC_KEY="clave-legacy",
                       INDAX_SYNC_DATA=str(Path(tmp) / "store.json"))
            env.pop("IND" + "AX_PROFILES", None)
            proc = subprocess.Popen(
                ["node", str(ROOT / "sync-server/server.mjs")], env=env,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                deadline = time.time() + 10
                while time.time() < deadline:
                    try:
                        code, body = req("GET", "/health")
                        break
                    except Exception:
                        time.sleep(0.2)
                else:
                    self.fail("el servidor cloud no respondió")
                self.assertTrue(body["auth"])

                h_json = {"content-type": "application/json"}
                # Registro (201 + token) y duplicado (409)
                code, body = req("POST", "/auth/register", h_json,
                                 {"username": "AliceNube",
                                  "password": "secreto12345"})
                self.assertEqual(code, 201)
                self.assertEqual(body["namespace"], "user:alicenube")
                token1 = body["token"]
                code, _ = req("POST", "/auth/register", h_json,
                              {"username": "alicenube",
                               "password": "secreto12345"})
                self.assertEqual(code, 409)
                # Contraseña corta (400) y login malo (401)
                code, _ = req("POST", "/auth/register", h_json,
                              {"username": "bea", "password": "corta"})
                self.assertEqual(code, 400)
                code, _ = req("POST", "/auth/login", h_json,
                              {"username": "alicenube",
                               "password": "incorrecta"})
                self.assertEqual(code, 401)

                # PUT con el token del registro; login nuevo ve el mismo perfil
                code, body = req("PUT", "/profile",
                                 {"x-indax-key": token1,
                                  "x-indax-base-rev": "0",
                                  "content-type": "application/json"}, profile)
                self.assertEqual((code, body["rev"]), (200, 1))
                code, body = req("POST", "/auth/login", h_json,
                                 {"username": "alicenube",
                                  "password": "secreto12345"})
                self.assertEqual(code, 200)
                token2 = body["token"]
                self.assertNotEqual(token1, token2)
                code, body = req("GET", "/profile", {"x-indax-key": token2})
                self.assertEqual(body["namespace"], "user:alicenube")
                self.assertEqual(body["profile"]["accounts"][0]["name"], "Nube A")

                # Logout invalida token2, pero token1 sigue vivo
                code, _ = req("POST", "/auth/logout",
                              {"x-indax-key": token2})
                self.assertEqual(code, 200)
                code, _ = req("GET", "/profile", {"x-indax-key": token2})
                self.assertEqual(code, 401)
                code, _ = req("GET", "/profile", {"x-indax-key": token1})
                self.assertEqual(code, 200)

                # La clave legacy sigue funcionando en su propio espacio
                code, body = req("GET", "/profile",
                                 {"x-indax-key": "clave-legacy"})
                self.assertEqual((code, body["namespace"], body["rev"]),
                                 (200, "default", 0))
            finally:
                proc.terminate()
                proc.wait(timeout=5)


class TestManagedHosting(unittest.TestCase):
    """Assets de despliegue gestionado del mini-backend (Docker/compose)."""

    def test_docker_assets_exist_and_are_safe(self):
        base = ROOT / "sync-server"
        dockerfile = (base / "Dockerfile").read_text()
        self.assertIn("FROM node:", dockerfile)
        self.assertIn("HEALTHCHECK", dockerfile)
        self.assertIn("USER indax", dockerfile)  # sin root en el contenedor
        compose = (base / "docker-compose.yml").read_text()
        self.assertIn("127.0.0.1:8787:8787", compose)  # solo loopback
        self.assertIn("caddy", compose)
        self.assertTrue((base / "Caddyfile").exists())
        self.assertTrue((base / ".env.example").exists())
        self.assertTrue((base / ".dockerignore").exists())
        gitignore = (ROOT / ".gitignore").read_text()
        self.assertIn("sync-server/.env", gitignore)  # secretos fuera de git


class TestTauriApp(unittest.TestCase):
    """Alternativa elegida: Tauri ligero multiplataforma (WebView del SO)."""

    BASE = ROOT / "app-tauri"

    def test_files_exist(self):
        for f in ("src-tauri/src/main.rs", "src-tauri/Cargo.toml",
                  "src-tauri/tauri.conf.json", "frontend/toolbar.js",
                  "scripts/sync.mjs", "package.json"):
            self.assertTrue((self.BASE / f).exists(), f)

    def test_cargo_unstable_and_optimized_release(self):
        cargo = (self.BASE / "src-tauri/Cargo.toml").read_text()
        # add_child (pestañas como webviews hijas) requiere el feature unstable.
        self.assertIn('"unstable"', cargo)
        self.assertIn("lto = true", cargo)
        self.assertIn("strip = true", cargo)

    def test_conf_and_backend(self):
        conf = load_json("app-tauri", "src-tauri", "tauri.conf.json")
        win = conf["app"]["windows"][0]
        self.assertEqual(win["url"], "toolbar.html")
        self.assertEqual(win["backgroundColor"], "#000000")
        main_rs = (self.BASE / "src-tauri/src/main.rs").read_text()
        for needle in ("add_child", "get_window", "eval_with_callback", "new_tab",
                       "indax.internal", "set_focus", "initialization_script",
                       "can_go_back", "record_navigation", "emit_to",
                       "spawn_webview", "discard_after", "memory_totals",
                       "apply_portable_env", "emit_to",
                       "win_minimize", "win_close", "toggle_fullscreen_inner",
                       "cycle_tab", "content_bounds", "RAIL_W",
                       "ADBLOCK_SCRIPT", "is_blocked_host",
                       "get_accounts", "set_active_account",
                       "__indaxApplyAccount", "load_ui_state",
                       "last_emit_key", "adcount", "adblock_blocked",
                       "sweepRoot", "ScaleFactorChanged", "lastReported",
                       "new_incognito_tab", "open_settings_tab",
                       "open_history_tab", "__indaxShowHistory",
                       "AX_TOR_PROXY", "global_history"):
            self.assertIn(needle, main_rs)
        toolbar_js = (self.BASE / "frontend/toolbar.js").read_text()
        self.assertIn("canGoBack", toolbar_js)
        self.assertIn("ramTotalMb", toolbar_js)
        self.assertIn("indax-update-installing", toolbar_js)
        self.assertIn("win_toggle_maximize", toolbar_js)
        self.assertIn("stopPolling", toolbar_js)
        self.assertIn("rail-accounts-ui", toolbar_js)
        self.assertIn("adblockBlocked", toolbar_js)
        self.assertIn("faviconCache", toolbar_js)
        self.assertIn("set_active_account", toolbar_js)
        workflow = (self.BASE.parent / ".github/workflows/release-tauri.yml").read_text()
        self.assertIn("LINUX-x64", workflow)
        self.assertIn("WINDOWS-x64", workflow)
        self.assertIn("MACOS-arm64", workflow)
        self.assertIn("lastTabsJson", toolbar_js)  # dedup de renders
        # Regresión del bug de eventos: nada de get_webview_window para emitir
        # (solo debe quedar en comentarios explicativos).
        emit_code = [l for l in main_rs.splitlines()
                     if "get_webview_window" in l and not l.strip().startswith("//")]
        self.assertEqual(emit_code, [])
        toolbar_js = (self.BASE / "frontend/toolbar.js").read_text()
        self.assertIn("get_state", toolbar_js)  # polling de estado (respaldo)


class TestWebkitGtkApp(unittest.TestCase):
    """Alternativa Linux-first: WebKitGTK nativo en Python (sin Electron)."""

    BASE = ROOT / "app-webkitgtk"

    def test_files_and_syntax(self):
        import ast
        script = self.BASE / "indax.py"
        self.assertTrue(script.exists())
        self.assertTrue((self.BASE / "run.sh").exists())
        ast.parse(script.read_text())  # sintaxis válida sin ejecutar imports GI

    def test_uses_system_webkit_and_palette(self):
        src = (self.BASE / "indax.py").read_text()
        self.assertIn('require_version("WebKit2", "4.1")', src)
        self.assertIn("indax-palette.json", src)
        self.assertIn("newtab.html", src)


class TestPatcher(unittest.TestCase):
    def _fixture(self, base: Path):
        (base / "chrome/app").mkdir(parents=True)
        (base / "chrome/common").mkdir(parents=True)
        (base / "chrome/browser/ui/color").mkdir(parents=True)
        (base / "chrome/app/chromium_strings.grd").write_text(
            '<string name="IDS_PRODUCT_NAME">Chromium</string>\n'
            '<string name="IDS_SHORT_PRODUCT_NAME">Chromium</string>\n'
            '<string name="IDS_AUTHORS">The Chromium Authors</string>\n')
        (base / "chrome/common/chrome_constants.cc").write_text(
            'const char kChromeAppName[] = "Chromium";\n')

    def test_apply_branding_idempotent_and_keeps_authors(self):
        import apply_indax
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "src"
            src.mkdir()
            self._fixture(src)
            self.assertEqual(apply_indax.main(["--src", str(src)]), 0)
            grd = (src / "chrome/app/chromium_strings.grd").read_text()
            self.assertIn('<string name="IDS_PRODUCT_NAME">Indax</string>', grd)
            # La licencia/créditos BSD NO se tocan.
            self.assertIn("The Chromium Authors", grd)
            consts = (src / "chrome/common/chrome_constants.cc").read_text()
            self.assertIn('kChromeAppName[] = "Indax"', consts)
            header = (src / "chrome/browser/ui/color/indax_palette.h").read_text()
            mint = load_json("palette", "indax-palette.json")["colors"]["mint"]["primary"]
            self.assertIn(f"kMintPrimary = 0x{mint.lstrip('#').upper()}", header)
            # Segunda pasada: idempotente, sin error.
            self.assertEqual(apply_indax.main(["--src", str(src)]), 0)

    def test_rejects_non_chromium_tree(self):
        import apply_indax
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(apply_indax.main(["--src", tmp]), 2)


if __name__ == "__main__":
    unittest.main()
