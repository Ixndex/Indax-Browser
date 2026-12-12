/* Indax (Electron) — proceso principal.
 *
 * Alternativa ligera al fork de Chromium: mismo motor Chromium, pero
 * empaquetado con Electron. Sin compilar Chromium (todo el checkout):
 * `npm install && npm start` y tienes Indax. Ver docs/ALTERNATIVAS.md.
 *
 * Ventana = toolbar HTML (pestañas + omnibox, arriba) + una WebContentsView
 * por pestaña debajo. La nueva pestaña es la NTP de este repo
 * (extensions/indax-newtab, sincronizada a newtab-resources/).
 */
"use strict";

const { app, BrowserWindow, WebContentsView, ipcMain, session } = require("electron");
const fs = require("fs");
const path = require("path");

const TOOLBAR_HEIGHT = 93; // tabsbar (39) + addressbar (54), ver toolbar.css
const SEARCH_URL = "https://duckduckgo.com/?q=";
const BLACK = "#000000";

/* ---------------- rutas ---------------- */
function firstExisting(candidates) {
  return candidates.find((p) => fs.existsSync(p)) || null;
}

const NTP_FILE = firstExisting([
  path.join(__dirname, "newtab-resources/newtab.html"), // empaquetado / tras `npm run sync`
  path.join(__dirname, "../extensions/indax-newtab/newtab.html"), // desarrollo en el repo
]);

const WINDOW_ICON = firstExisting([
  path.join(__dirname, "build/icon.png"),
  path.join(__dirname, "../assets/icons/indax-512.png"),
]);

const PRELOAD = path.join(__dirname, "preload.js");
const TOOLBAR_FILE = path.join(__dirname, "toolbar.html");

/* ---------------- utilidades de URL ---------------- */
function toNavigableUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return NTP_FILE ? `file://${NTP_FILE}` : SEARCH_URL;
  if (/^(https?|file|about):/i.test(raw)) return raw;
  const looksLikeUrl = !/\s/.test(raw) && /[^.]+\.[a-z]{2,}(\/|$)/i.test(raw);
  if (looksLikeUrl) {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      return new URL(withScheme).href;
    } catch {
      /* cae a búsqueda */
    }
  }
  return SEARCH_URL + encodeURIComponent(raw);
}

function isNtpUrl(url) {
  return !url || url === "about:blank" || url.includes("newtab.html");
}

/* ---------------- estado ---------------- */
let win = null;
let toolbarView = null; // la vista con pestañas/omnibox (NO win.webContents)
let nextId = 1;
let activeId = null;
const tabs = new Map(); // id -> { view, url, title, favicon, loading }

function toolbarWin() {
  // Los eventos de pestañas van a la WebContentsView de la toolbar,
  // no a win.webContents (esa es la página vacía bajo las vistas).
  if (toolbarView && !toolbarView.webContents.isDestroyed()) {
    return toolbarView.webContents;
  }
  return win && !win.isDestroyed() ? win.webContents : null;
}

function send(channel, payload) {
  const wc = toolbarWin();
  if (wc && !wc.isDestroyed()) wc.send(channel, payload);
}

function tabList() {
  return [...tabs.entries()].map(([id, t]) => ({
    id,
    title: t.title,
    url: t.url,
    favicon: t.favicon,
    loading: t.loading,
    active: id === activeId,
  }));
}

function navState() {
  const t = tabs.get(activeId);
  if (!t) return { canGoBack: false, canGoForward: false, loading: false, url: "" };
  const wc = t.view.webContents;
  return {
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    loading: t.loading,
    url: t.url || wc.getURL(),
  };
}

function emitState() {
  send("indax:tabs", tabList());
  send("indax:nav-state", navState());
}

function layout() {
  if (!win || win.isDestroyed()) return;
  const { width, height } = win.getContentBounds();
  const active = tabs.get(activeId);
  for (const [id, t] of tabs) {
    if (id === activeId && active) {
      t.view.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(0, height - TOOLBAR_HEIGHT) });
      t.view.setVisible(true);
    } else {
      t.view.setVisible(false);
    }
  }
}

/* ---------------- pestañas ---------------- */
function createTab(url) {
  const id = nextId++;
  const view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  view.setBackgroundColor(BLACK);

  const tab = {
    view,
    url: "",
    title: "Nueva pestaña",
    favicon: null,
    loading: false,
  };
  tabs.set(id, tab);

  const wc = view.webContents;

  wc.on("did-start-loading", () => { tab.loading = true; emitState(); });
  wc.on("did-stop-loading", () => { tab.loading = false; emitState(); });
  wc.on("did-navigate", (_e, u) => { tab.url = u; emitState(); });
  wc.on("did-navigate-in-page", (_e, u) => {
    if (u) tab.url = u;
    emitState();
  });
  wc.on("page-title-updated", (_e, title) => {
    tab.title = isNtpUrl(tab.url) ? "Nueva pestaña" : title || "Sin título";
    emitState();
  });
  wc.on("page-favicon-updated", (_e, favicons) => {
    tab.favicon = favicons && favicons[0] ? favicons[0] : null;
    emitState();
  });
  wc.on("did-fail-load", (_e, code, desc, validatedURL) => {
    if (code === -3) return; // navegación abortada (p. ej. por otra navegación)
    tab.loading = false;
    tab.title = "No se pudo cargar";
    if (validatedURL) tab.url = validatedURL;
    emitState();
  });

  // Enlaces target=_blank -> pestaña nueva de Indax (no ventana suelta).
  wc.setWindowOpenHandler(({ url }) => {
    createTab(url);
    return { action: "deny" };
  });

  installShortcuts(wc);

  win.contentView.addChildView(view);
  activeId = id;
  layout();
  emitState();

  wc.loadURL(toNavigableUrl(url));
  return id;
}

function switchTab(id) {
  if (!tabs.has(id)) return;
  activeId = id;
  layout();
  emitState();
}

function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  win.contentView.removeChildView(tab.view);
  tab.view.webContents.close();
  tabs.delete(id);

  if (id === activeId) {
    const remaining = [...tabs.keys()];
    if (remaining.length) {
      activeId = remaining[remaining.length - 1];
    } else {
      createTab(undefined); // nunca dejar la ventana sin pestaña
      return;
    }
  }
  layout();
  emitState();
}

function activeView() {
  const t = tabs.get(activeId);
  return t ? t.view : null;
}

/* ---------------- atajos de teclado ---------------- */
function installShortcuts(wc) {
  wc.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const mod = input.control || input.meta;
    if (!mod) return;
    switch (input.key.toLowerCase()) {
      case "t":
        event.preventDefault();
        createTab(undefined);
        break;
      case "w":
        event.preventDefault();
        if (activeId !== null) closeTab(activeId);
        break;
      case "l":
        event.preventDefault();
        send("indax:focus-omnibox");
        break;
      case "r":
        event.preventDefault();
        activeView()?.webContents.reload();
        break;
    }
  });
}

/* ---------------- IPC desde la toolbar ---------------- */
function installIpc() {
  ipcMain.handle("indax:navigate", (_e, value) => {
    const v = activeView();
    if (v) v.webContents.loadURL(toNavigableUrl(value));
  });
  ipcMain.handle("indax:new-tab", (_e, url) => createTab(url));
  ipcMain.handle("indax:close-tab", (_e, id) => closeTab(id));
  ipcMain.handle("indax:switch-tab", (_e, id) => switchTab(id));
  ipcMain.handle("indax:back", () => {
    const wc = activeView()?.webContents;
    if (wc && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  });
  ipcMain.handle("indax:forward", () => {
    const wc = activeView()?.webContents;
    if (wc && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  });
  ipcMain.handle("indax:reload", () => activeView()?.webContents.reload());
}

/* ---------------- ventana ---------------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    title: "Indax",
    backgroundColor: BLACK,
    autoHideMenuBar: true,
    ...(WINDOW_ICON ? { icon: WINDOW_ICON } : {}),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // La toolbar ocupa la parte superior de la ventana principal.
  toolbarView = new WebContentsView({
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  toolbarView.setBackgroundColor(BLACK);
  win.contentView.addChildView(toolbarView);
  toolbarView.setBounds({ x: 0, y: 0, width: 1280, height: TOOLBAR_HEIGHT });
  installShortcuts(toolbarView.webContents);
  toolbarView.webContents.loadFile(TOOLBAR_FILE);

  const syncToolbarBounds = () => {
    const { width } = win.getContentBounds();
    toolbarView.setBounds({ x: 0, y: 0, width, height: TOOLBAR_HEIGHT });
  };
  win.on("resize", () => { syncToolbarBounds(); layout(); });
  // Al terminar de cargar la toolbar hay que re-emitir el estado: cualquier
  // emitState() anterior a su primer did-finish-load se perdería (sin listener).
  toolbarView.webContents.on("did-finish-load", () => {
    syncToolbarBounds();
    emitState();
  });

  // Permisos denegados por defecto (cámara, micrófono, geolocalización...).
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  createTab(undefined);
  syncToolbarBounds();
  layout();
  emitState();
}

app.whenReady().then(() => {
  installIpc();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
