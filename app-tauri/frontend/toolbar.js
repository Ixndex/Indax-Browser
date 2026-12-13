/* Indax (Tauri) — lógica de la barra (pestañas + omnibox) vía __TAURI__. */
"use strict";

const core = window.__TAURI__.core;
const event = window.__TAURI__.event;
const invoke = core.invoke;

const tabsEl = document.getElementById("tabs");
const omnibox = document.getElementById("omnibox");
let omniboxShown = "";
let lastTabs = [];
const backBtn = document.getElementById("nav-back");
const forwardBtn = document.getElementById("nav-forward");
const reloadBtn = document.getElementById("nav-reload");

const isNtpUrl = (url) => !url || url.includes("newtab") || url === "about:blank";
const prettyUrl = (url) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
const hostOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
};

/* Caché de favicons por host: reutilizar el mismo <img> entre renders
   evita recrear nodos y re-descargar el icono en cada evento de estado. */
const faviconCache = new Map(); // host -> HTMLImageElement (o null si falló)
function faviconFor(tab, container) {
  container.innerHTML = "";
  const host = hostOf(tab.url || "");
  if (!host) {
    showLetter(container, tab);
    return;
  }
  let img = faviconCache.get(host);
  if (img === null) {
    showLetter(container, tab);
    return;
  }
  if (!img) {
    img = document.createElement("img");
    img.className = "favicon";
    img.alt = "";
    img.src = "https://www.google.com/s2/favicons?domain=" +
      encodeURIComponent(host) + "&sz=32";
    img.addEventListener("error", () => {
      faviconCache.set(host, null);
      const span = document.createElement("span");
      span.className = "favicon-letter";
      span.textContent = (tab.title || "I").charAt(0).toUpperCase();
      img.replaceWith(span);
    }, { once: true });
    if (faviconCache.size > 200) faviconCache.clear();
    faviconCache.set(host, img);
  }
  container.appendChild(img);
}
function showLetter(container, tab) {
  container.innerHTML = "";
  const span = document.createElement("span");
  span.className = "favicon-letter";
  span.textContent = (tab.title || "I").charAt(0).toUpperCase();
  container.appendChild(span);
}

function renderTabs(tabs) {
  lastTabs = tabs;
  tabsEl.innerHTML = "";
  for (const tab of tabs) {
    const el = document.createElement("div");
    el.className = "tab" + (tab.active ? " active" : "") +
      (tab.discarded ? " discarded" : "") +
      (tab.incognito ? " incognito" : "");
    el.setAttribute("role", "tab");
    el.setAttribute("aria-selected", tab.active ? "true" : "false");
    el.title = (tab.title || "") + (tab.url ? "\n" + tab.url : "") +
      (tab.discarded ? "\n(Descartada: sin memoria; se recarga al activarla)" : "") +
      (tab.incognito ? "\n(Incógnito: no se guarda nada)" : "");

    const fav = document.createElement("span");
    if (tab.loading) {
      fav.className = "spinner";
    } else {
      faviconFor(tab, fav);
    }
    el.appendChild(fav);

    const title = document.createElement("span");
    title.className = "tab-title";
    title.textContent = tab.title || "Nueva pestaña";
    el.appendChild(title);

    const close = document.createElement("button");
    close.className = "tab-close";
    close.textContent = "×";
    close.title = "Cerrar pestaña";
    close.setAttribute("aria-label", "Cerrar " + (tab.title || "pestaña"));
    close.addEventListener("click", (ev) => {
      ev.stopPropagation();
      invoke("close_tab", { id: tab.id });
    });
    el.appendChild(close);

    el.addEventListener("click", () => invoke("switch_tab", { id: tab.id }));
    el.addEventListener("auxclick", (ev) => {
      if (ev.button === 1) invoke("close_tab", { id: tab.id });
    });
    tabsEl.appendChild(el);
  }
}

function renderNav(state) {
  // Splash mandado por el estado del backend (no solo por eventos):
  // inmune a que el evento "installing" se emita antes del listener.
  if (state.updateState === "installing") {
    splashEl.hidden = false;
    splashStatus.textContent =
      "Actualizando a v" + (state.updateVersion || "") + "… " +
      (state.updatePct >= 0 ? state.updatePct + "%" : "");
    if (state.updatePct >= 0) splashFill.style.width = state.updatePct + "%";
  } else {
    splashEl.hidden = true;
    if (state.updateState === "error") {
      updatePill.hidden = false;
      updatePill.disabled = false;
      updatePill.textContent = "⬆ Actualizar (error, reintentar)";
    }
    stopPolling(); // sin instalación en curso, los eventos ya bastan
  }
  // Ctrl+L pulsado dentro de una página web: el backend lo marca y lo
  // consumimos aquí vía poll (ver get_state en el backend Rust).
  if (state.focusAddress && document.activeElement !== omnibox) {
    omnibox.focus();
    omnibox.select();
  }
  // Estado real de historial (mantenido por el backend Rust, Hist).
  backBtn.disabled = !state.canGoBack;
  forwardBtn.disabled = !state.canGoForward;
  // RAM aproximada de la app (proceso + procesos web, Linux) y descartes.
  const ramEl = document.getElementById("ram-indicator");
  if (ramEl && typeof state.ramTotalMb === "number") {
    const disc = state.discardedCount
      ? " · " + state.discardedCount + " descartada(s)" : "";
    ramEl.textContent = "RAM ~" + state.ramTotalMb + " MB" + disc;
    ramEl.title =
      "Proceso principal: " + state.ramMainMb + " MB · Procesos web: " +
      state.ramWebMb + " MB\nLas pestañas inactivas se descartan solas " +
      "tras un rato para liberar memoria (se recargan al volver a ellas).";
  }
  const adEl = document.getElementById("adblock-indicator");
  if (adEl && typeof state.adblockBlocked === "number") {
    adEl.hidden = state.adblockBlocked <= 0;
    const adCount = document.getElementById("adblock-count");
    if (adCount) adCount.textContent = String(state.adblockBlocked);
  }
  const wcMax = document.getElementById("wc-max");
  if (wcMax && typeof state.isMaximized === "boolean") {
    wcMax.textContent = state.isMaximized ? "❏" : "▢";
    wcMax.title = state.isMaximized ? "Restaurar" : "Maximizar";
  }
  reloadBtn.textContent = state.loading ? "×" : "⟳";
  reloadBtn.title = state.loading ? "Recargar" : "Recargar (Ctrl+R)";
  // No sobrescribir lo que el usuario está tecleando; pero si el texto
  // visible es el que pintamos nosotros (aunque tenga el foco DOM en esta
  // webview separada), sí seguir a la URL real (p. ej. cambios SPA).
  const pretty = isNtpUrl(state.url) ? "" : prettyUrl(state.url || "");
  if (document.activeElement !== omnibox || omnibox.value === omniboxShown) {
    omnibox.value = pretty;
    omniboxShown = pretty;
  }
}

document.getElementById("new-tab").addEventListener("click", () =>
  invoke("new_tab", { url: null }));
backBtn.addEventListener("click", () => invoke("go_back"));
forwardBtn.addEventListener("click", () => invoke("go_forward"));
reloadBtn.addEventListener("click", () => invoke("reload_tab"));

document.getElementById("omnibox-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const value = omnibox.value.trim();
  if (value) {
    omniboxShown = omnibox.value; // línea base: lo tecleado ya es «mostrado»
    invoke("navigate", { url: value });
  }
  omnibox.select();
});
omnibox.addEventListener("focus", () => omnibox.select());

/* Atajos con el foco en la toolbar (dentro de las páginas web los pone
   el script inyectado del backend por el mismo canal). */
function cycleTab(dir) {
  if (!lastTabs.length) return;
  const cur = lastTabs.findIndex((t) => t.active);
  const n = lastTabs.length;
  const next = lastTabs[(cur + dir + n) % n];
  if (next) invoke("switch_tab", { id: next.id }).catch(() => {});
}
document.addEventListener("keydown", (ev) => {
  if (ev.key === "F11") {
    ev.preventDefault();
    invoke("win_toggle_fullscreen").catch(() => {});
    return;
  }
  if (!(ev.ctrlKey || ev.metaKey)) return;
  const k = ev.key.toLowerCase();
  if (k === "t") { ev.preventDefault(); invoke("new_tab", { url: null }); }
  else if (k === "l") { ev.preventDefault(); omnibox.focus(); omnibox.select(); }
  else if (k === "r") { ev.preventDefault(); invoke("reload_tab"); }
  else if (k === "w") { ev.preventDefault(); invoke("close_active_tab"); }
  else if (k === "tab") { ev.preventDefault(); cycleTab(ev.shiftKey ? -1 : 1); }
});

/* Eventos Rust -> toolbar: en cuanto llega el primero, el polling de
   respaldo (abajo) se detiene — los eventos son el camino principal. */
let pollTimer = null;
function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
/* Deduplicar renders: reconstruir las pestañas (favicons incluidos) por
   cada evento idéntico gastaba CPU/IPC en Windows sin cambiar nada. */
let lastTabsJson = "", lastNavJson = "";
event.listen("indax-tabs", (e) => {
  const j = JSON.stringify(e.payload);
  if (j === lastTabsJson) return;
  lastTabsJson = j;
  renderTabs(e.payload);
}).catch((err) => console.error("listen indax-tabs", err));
event.listen("indax-nav", (e) => {
  const j = JSON.stringify(e.payload);
  if (j === lastNavJson) return;
  lastNavJson = j;
  renderNav(e.payload);
}).catch((err) => console.error("listen indax-nav", err));

/* Rail de cuentas (UI nativa): avatares compactos; clic = cambiar cuenta
   (el backend persiste y lo aplica a la NTP); «+» abre la NTP para
   gestionarlas. */
const railAccountsEl = document.getElementById("rail-accounts-ui");
function renderRail(payload) {
  if (!payload || !Array.isArray(payload.accounts)) return;
  railAccountsEl.innerHTML = "";
  for (const a of payload.accounts) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rail-avatar" + (a.id === payload.active ? " active" : "");
    btn.style.background = a.color || "#34D399";
    btn.textContent = (a.name || "I").charAt(0).toUpperCase();
    btn.title = a.name + (a.id === payload.active ? " (activa)" : "");
    btn.setAttribute("aria-label", "Cambiar a la cuenta " + a.name);
    btn.addEventListener("click", () => {
      if (a.id !== payload.active) {
        invoke("set_active_account", { id: a.id }).catch(() => {});
      }
    });
    railAccountsEl.appendChild(btn);
  }
}
invoke("get_accounts").then(renderRail).catch(() => {});
event.listen("indax-accounts", (e) => renderRail(e.payload))
  .catch((err) => console.error("listen indax-accounts", err));
document.getElementById("rail-add-ui").addEventListener("click", () => {
  // Reutilizar la pestaña principal si ya existe (no acumular NTPs).
  const ntp = lastTabs.find((t) => isNtpUrl(t.url));
  if (ntp) invoke("switch_tab", { id: ntp.id });
  else invoke("new_tab", { url: null });
});

/* Pill de actualización: el backend avisa por evento al encontrar una
   versión nueva (chequeo firmado al arrancar). Pulsar instala y relanza. */
const updatePill = document.getElementById("update-pill");
event.listen("indax-update", (e) => {
  const v = e.payload && e.payload.version;
  updatePill.textContent = "⬆ Actualizar a v" + (v || "nueva");
  updatePill.hidden = false;
}).catch((err) => console.error("listen indax-update", err));
updatePill.addEventListener("click", () => {
  updatePill.disabled = true;
  updatePill.textContent = "Actualizando…";
  invoke("install_update").catch((err) => {
    console.error("install_update", err);
    updatePill.disabled = false;
    updatePill.textContent = "⬆ Actualizar (error, reintentar)";
  });
});

/* Splash de actualización: al abrir, si hay versión nueva el backend la
   instala solo mostrando esta pantalla con el progreso real. */
const splashEl = document.getElementById("update-splash");
const splashFill = document.getElementById("splash-fill");
const splashStatus = document.getElementById("splash-status");
event.listen("indax-update-installing", (e) => {
  stopPolling();
  splashEl.hidden = false;
  splashFill.style.width = "0%";
  splashStatus.textContent =
    "Actualizando a v" + ((e.payload && e.payload.version) || "") + "…";
}).catch((err) => console.error("listen indax-update-installing", err));
event.listen("indax-update-progress", (e) => {
  const p = e.payload || {};
  if (p.total) {
    const pct = Math.min(100, Math.round((p.downloaded * 100) / p.total));
    splashFill.style.width = pct + "%";
    splashStatus.textContent = "Descargando actualización… " + pct + "%";
  }
}).catch((err) => console.error("listen indax-update-progress", err));
event.listen("indax-update-error", () => {
  splashEl.hidden = true;
  updatePill.hidden = false;
  updatePill.disabled = false;
  updatePill.textContent = "⬆ Actualizar (error, reintentar)";
}).catch((err) => console.error("listen indax-update-error", err));

/* Controles de ventana (marco propio: la ventana va sin decoraciones
   del SO y la tabsbar hace de región de arrastre). */
/* Controles de ventana vía comandos Rust (sin depender del ACL de la
   API JS window.*): funcionan igual en Linux/Windows/macOS. */
document.getElementById("wc-min").addEventListener("click", () =>
  invoke("win_minimize").catch(() => {}));
document.getElementById("wc-max").addEventListener("click", () =>
  invoke("win_toggle_maximize").catch(() => {}));
document.getElementById("wc-close").addEventListener("click", () =>
  invoke("win_close").catch(() => {}));
/* Botones de la barra de direcciones: ajustes, historial, incógnito. */
document.getElementById("btn-settings").addEventListener("click", () =>
  invoke("open_settings_tab").catch(() => {}));
document.getElementById("btn-history").addEventListener("click", () =>
  invoke("open_history_tab").catch(() => {}));
document.getElementById("btn-incognito").addEventListener("click", () =>
  invoke("new_incognito_tab").catch(() => {}));

/* Redimensionar arrastrando los bordes (ventana sin marco). */
document.querySelectorAll(".grip").forEach((g) => {
  g.addEventListener("mousedown", (e) => {
    e.preventDefault();
    try {
      window.__TAURI__.window.getCurrentWindow()
        .startResizeDragging(g.dataset.dir).catch(() => {});
    } catch (err) {}
  });
});

/* Doble clic en la franja de pestañas (sin levantar en botones): maximizar. */
document.querySelector(".tabsbar").addEventListener("dblclick", (e) => {
  if (e.target.closest("button, input, select, [role='tab']")) return;
  invoke("win_toggle_maximize").catch(() => {});
});

/* Respaldo por polling SOLO hasta que llega el primer evento (los
   listeners de arriba lo detienen con stopPolling). Cubre la carrera de
   arranque (eventos emitidos antes de registrar los listeners). */
let lastStateJson = "";
function pollState() {
  if (document.hidden) return; // sin IPC con la ventana oculta (CPU)
  invoke("get_state")
    .then((s) => {
      const json = JSON.stringify(s);
      if (json !== lastStateJson) {
        lastStateJson = json;
        renderTabs(s.tabs);
        renderNav(s.nav);
      }
    })
    .catch(() => {});
}
pollState();
pollTimer = setInterval(pollState, 2000);
