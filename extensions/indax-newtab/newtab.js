/* Indax — Nueva pestaña.
 * Sin telemetría: el único tráfico es el que tú provocas (búsqueda al enviar,
 * favicons de tus accesos, sugerencias de DuckDuckGo y el tiempo de Open-Meteo).
 * Almacenamiento local: chrome.storage (extensión) -> localStorage (app) -> memoria. */
(function () {
  "use strict";

  /* WebKitGTK no tiene rail nativo: la NTP conserva el suyo (body.with-rail).
     En Tauri el rail vive en la toolbar y este queda oculto. */
  if (window.__INDAXA_GTK__) document.body.classList.add("with-rail");

  /* ¿Corre dentro de la app Tauri? El script inyectado por el backend define
     __INDAX_ADBLOCK__ en cada webview; en la extensión de navegador no. */
  function inTauriApp() {
    try { return typeof __INDAX_ADBLOCK__ !== "undefined"; } catch (e) { return false; }
  }
  function reportToRust(path, payload) {
    if (!inTauriApp()) return;
    try {
      window.location.href = "http://indax.internal" + path +
        "#" + encodeURIComponent(payload);
    } catch (e) {}
  }

  var ENGINES = {
    duckduckgo: { label: "DuckDuckGo", url: "https://lite.duckduckgo.com/lite/?q=" },
    brave:      { label: "Brave",      url: "https://search.brave.com/search?q=" },
    google:     { label: "Google",     url: "https://www.google.com/search?q=" },
    bing:       { label: "Bing",       url: "https://www.bing.com/search?q=" },
    startpage:  { label: "Startpage",  url: "https://www.startpage.com/sp/search?query=" },
    wikipedia:  { label: "Wikipedia",  url: "https://es.wikipedia.org/wiki/Especial:Buscar?search=" }
  };

  var DEFAULT_TILES = [
    { name: "YouTube",       url: "https://www.youtube.com" },
    { name: "GitHub",        url: "https://github.com" },
    { name: "Wikipedia",     url: "https://es.wikipedia.org" },
    { name: "MDN",           url: "https://developer.mozilla.org" },
    { name: "Stack Overflow",url: "https://stackoverflow.com" },
    { name: "Reddit",        url: "https://www.reddit.com" },
    { name: "Twitch",        url: "https://www.twitch.tv" },
    { name: "DuckDuckGo",    url: "https://duckduckgo.com" }
  ];

  var DEFAULT_SETTINGS = {
    engine: "duckduckgo",
    bg: "carbon",          // carbon | midnight | forest | image
    bgUrl: "",
    blur: 14,
    accent: "",            // "" = acento de la paleta; si no, hex elegido
    city: "Madrid",
    adblock: true
  };

  var ACCENTS = [
    { name: "Esmeralda profesional", hex: "#34D399" },
    { name: "Verde suave",           hex: "#4ADE80" },
    { name: "Menta pastel",          hex: "#6EE7B7" },
    { name: "Turquesa apagado",      hex: "#5EEAD4" }
  ];

  var AVATAR_COLORS = ["#34D399", "#2DD4BF", "#7FB69E", "#8FA3B8", "#C9A86A", "#B08CC6"];

  var DEFAULT_ACCOUNT = { id: "guest", name: "Invitado", email: "", color: "#34D399" };

  /* ---------------- almacenamiento ---------------- */
  var memory = {};
  function lsGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function lsSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (e) { /* sin localStorage */ }
  }
  function lsRemove(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* sin localStorage */ }
  }
  function storeGet(key, fallback, cb) {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get([key], function (res) {
        cb(res && res[key] !== undefined ? res[key] : fallback);
      });
    } else {
      var raw = lsGet(key);
      if (raw !== null) {
        try { cb(JSON.parse(raw)); return; } catch (e) { /* valor corrupto: fallback */ }
      }
      cb(key in memory ? memory[key] : fallback);
    }
  }
  function storeSet(key, value) {
    memory[key] = value;
    lsSet(key, JSON.stringify(value));
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ [key]: value });
    }
  }
  function storeGetPromise(key, fallback) {
    return new Promise(function (resolve) { storeGet(key, fallback, resolve); });
  }
  function normalizeUrl(raw) {
    var u = String(raw || "").trim();
    if (!u) return null;
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    try { return new URL(u).href; } catch (e) { return null; }
  }
  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return url; }
  }
  function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  /* ---------------- estado global ---------------- */
  var settings = Object.assign({}, DEFAULT_SETTINGS);
  var accounts = [Object.assign({}, DEFAULT_ACCOUNT)];
  var activeAccountId = "guest";
  var recents = [];
  var tiles = DEFAULT_TILES.slice();

  function currentAccount() {
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i].id === activeAccountId) return accounts[i];
    }
    return accounts[0] || DEFAULT_ACCOUNT;
  }

  /* ---------------- reloj y saludo ---------------- */
  var clockEl = document.getElementById("clock");
  var dateEl = document.getElementById("date");
  var greetingEl = document.getElementById("greeting");
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function tick() {
    if (document.hidden) return; // pestaña oculta: sin trabajo de reloj
    var now = new Date();
    var h = now.getHours();
    clockEl.textContent = pad(h) + ":" + pad(now.getMinutes());
    dateEl.textContent = capitalize(now.toLocaleDateString("es-ES",
      { weekday: "long", day: "numeric", month: "long" }));
    var saludo =
      h >= 6 && h < 12 ? "Buenos días" :
      h >= 12 && h < 21 ? "Buenas tardes" :
      h >= 21 || h < 4 ? "Buenas noches" : "Buenas madrugadas";
    var acc = currentAccount();
    if (acc && acc.name && acc.name !== "Invitado") {
      saludo += ", " + acc.name.split(/\s+/)[0];
    }
    greetingEl.textContent = saludo;
  }
  tick();
  setInterval(tick, 15000);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) { tick(); loadWeather(false); }
  });

  /* ---------------- ajustes: fondo / blur / acento ---------------- */
  var bgimgEl = document.getElementById("bgimg");
  var blurRange = document.getElementById("blur-range");
  var blurValue = document.getElementById("blur-value");
  var bgUrlInput = document.getElementById("bg-url");
  var cityInput = document.getElementById("city-input");

  function hexToRgba(hex, a) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) return "rgba(52, 211, 153, " + a + ")";
    var n = parseInt(m[1], 16);
    return "rgba(" + ((n >> 16) & 255) + ", " + ((n >> 8) & 255) + ", " + (n & 255) + ", " + a + ")";
  }

  function applySettings() {
    document.body.dataset.bg = settings.bg || "carbon";
    bgimgEl.style.backgroundImage =
      settings.bg === "image" && settings.bgUrl
        ? 'url("' + settings.bgUrl.replace(/"/g, "") + '")'
        : "";
    var root = document.documentElement.style;
    root.setProperty("--indax-blur", (settings.blur || 0) + "px");
    if (settings.accent) {
      root.setProperty("--indax-mint", settings.accent);
      root.setProperty("--indax-border-strong", hexToRgba(settings.accent, 0.45));
      root.setProperty("--indax-glow", hexToRgba(settings.accent, 0.10));
    } else {
      root.removeProperty("--indax-mint");
      root.removeProperty("--indax-border-strong");
      root.removeProperty("--indax-glow");
    }
  }

  function syncSettingsUI() {
    blurRange.value = settings.blur;
    blurValue.textContent = settings.blur + " px";
    bgUrlInput.value = settings.bgUrl || "";
    cityInput.value = settings.city || "";
    document.querySelectorAll(".bg-preset").forEach(function (btn) {
      btn.classList.toggle("sel", btn.dataset.bg === settings.bg);
    });
    document.querySelectorAll("#accent-swatches .swatch").forEach(function (btn) {
      btn.classList.toggle("sel", btn.dataset.accent === settings.accent);
    });
    var adblockToggle = document.getElementById("adblock-toggle");
    if (adblockToggle) adblockToggle.checked = settings.adblock !== false;
  }

  /* Claves por cuenta: cada cuenta tiene sus ajustes, accesos y recientes. */
  function settingsKey(id) { return "indax.settings." + (id || activeAccountId); }
  function tilesKey(id) { return "indax.tiles." + (id || activeAccountId); }
  function recentsKey(id) { return "indax.recents." + (id || activeAccountId); }

  function saveSettings() {
    storeSet(settingsKey(), settings);
    scheduleAutoSync();
  }

  function buildAccentSwatches() {
    var box = document.getElementById("accent-swatches");
    ACCENTS.forEach(function (a) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch";
      btn.style.background = a.hex;
      btn.title = a.name + " (" + a.hex + ")";
      btn.setAttribute("aria-label", "Acento " + a.name);
      btn.dataset.accent = a.hex;
      btn.addEventListener("click", function () {
        settings.accent = a.hex;
        applySettings(); syncSettingsUI(); saveSettings();
      });
      box.appendChild(btn);
    });
  }

  document.querySelectorAll(".bg-preset").forEach(function (btn) {
    btn.addEventListener("click", function () {
      settings.bg = btn.dataset.bg;
      applySettings(); syncSettingsUI(); saveSettings();
      if (settings.bg === "image") bgUrlInput.focus();
    });
  });
  bgUrlInput.addEventListener("change", function () {
    settings.bgUrl = bgUrlInput.value.trim();
    if (settings.bgUrl) settings.bg = "image";
    applySettings(); syncSettingsUI(); saveSettings();
  });

  var bgFileInput = document.getElementById("bg-file");
  bgFileInput.addEventListener("change", function () {
    var file = bgFileInput.files && bgFileInput.files[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      bgUrlInput.value = "";
      bgUrlInput.placeholder = "Imagen demasiado grande (máx. 4 MB)";
      bgFileInput.value = "";
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      settings.bgUrl = String(reader.result || "");
      settings.bg = "image";
      applySettings(); syncSettingsUI(); saveSettings();
    };
    reader.readAsDataURL(file);
  });

  var blurSaveTimer = null;
  blurRange.addEventListener("input", function () {
    settings.blur = parseInt(blurRange.value, 10) || 0;
    blurValue.textContent = settings.blur + " px";
    applySettings();
    clearTimeout(blurSaveTimer);
    blurSaveTimer = setTimeout(saveSettings, 300);
  });

  document.getElementById("city-save").addEventListener("click", function () {
    settings.city = cityInput.value.trim() || "Madrid";
    saveSettings();
    lsRemove("indax.weatherCache");
    loadWeather(true);
  });

  document.getElementById("reset-settings").addEventListener("click", function () {
    settings = Object.assign({}, DEFAULT_SETTINGS);
    lsRemove("indax.weatherCache");
    applySettings(); syncSettingsUI(); saveSettings();
    select.value = settings.engine;
    engineNote.textContent = ENGINES[settings.engine].label;
    loadWeather(true);
  });

  /* ---------------- cuentas (sidebar) ---------------- */
  var accountAvatarEl = document.getElementById("account-avatar");
  var accountNameEl = document.getElementById("account-chip-name");
  var accountListEl = document.getElementById("account-list");
  var selectedColor = AVATAR_COLORS[0];

  function buildAvatarSwatches() {
    var box = document.getElementById("account-colors");
    AVATAR_COLORS.forEach(function (hex, i) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch" + (i === 0 ? " sel" : "");
      btn.style.background = hex;
      btn.title = hex;
      btn.setAttribute("aria-label", "Color de avatar " + hex);
      btn.addEventListener("click", function () {
        selectedColor = hex;
        box.querySelectorAll(".swatch").forEach(function (b) { b.classList.remove("sel"); });
        btn.classList.add("sel");
      });
      box.appendChild(btn);
    });
  }

  /* Sincroniza la lista ligera de cuentas con el backend (rail de la UI). */
  function reportAccountsToRust() {
    reportToRust("/cmd/accounts", JSON.stringify({
      active: activeAccountId,
      accounts: accounts.map(function (a) {
        return { id: a.id, name: a.name || "Invitado", color: a.color || "#34D399" };
      })
    }));
  }
  function reportAdblockToRust() {
    reportToRust("/cmd/adblock", settings.adblock !== false ? "on" : "off");
  }

  function saveAccounts() {
    storeSet("indax.accounts", accounts);
    storeSet("indax.activeAccountId", activeAccountId);
    scheduleAutoSync();
    reportAccountsToRust();
  }

  function renderAccounts() {
    var acc = currentAccount();
    accountAvatarEl.textContent = (acc.name || "I").charAt(0).toUpperCase();
    accountAvatarEl.style.background = acc.color || "#34D399";
    accountNameEl.textContent = acc.name || "Invitado";

    accountListEl.innerHTML = "";
    accounts.forEach(function (a) {
      var li = document.createElement("li");
      li.className = "account-item" + (a.id === activeAccountId ? " active" : "");

      var avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.style.background = a.color || "#34D399";
      avatar.textContent = (a.name || "I").charAt(0).toUpperCase();
      li.appendChild(avatar);

      var meta = document.createElement("div");
      meta.className = "account-meta";
      var row = document.createElement("div");
      row.className = "account-name-row";
      var full = document.createElement("span");
      full.className = "account-fullname";
      full.textContent = a.name;
      row.appendChild(full);
      if (a.id === activeAccountId) {
        var badge = document.createElement("span");
        badge.className = "badge-active";
        badge.textContent = "Activa";
        row.appendChild(badge);
      }
      meta.appendChild(row);
      var email = document.createElement("div");
      email.className = "account-email";
      email.textContent = a.email || "Sin correo";
      meta.appendChild(email);
      li.appendChild(meta);

      if (a.id !== activeAccountId) {
        var useBtn = document.createElement("button");
        useBtn.type = "button";
        useBtn.className = "account-use-btn";
        useBtn.textContent = "Usar";
        useBtn.addEventListener("click", function () {
          switchToAccount(a.id);
        });
        li.appendChild(useBtn);
      }

      if (accounts.length > 1) {
        var delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "account-delete";
        delBtn.textContent = "×";
        delBtn.title = "Eliminar cuenta";
        delBtn.setAttribute("aria-label", "Eliminar " + a.name);
        delBtn.addEventListener("click", function () {
          var wasActive = activeAccountId === a.id;
          accounts = accounts.filter(function (x) { return x.id !== a.id; });
          if (wasActive) {
            switchToAccount(accounts[0].id);
          } else {
            saveAccounts(); renderAccounts();
          }
        });
        li.appendChild(delBtn);
      }
      accountListEl.appendChild(li);
    });
    renderRailAccounts();
  }

  /* Rail izquierdo de iconos: cambiar de cuenta con un clic, + para añadir. */
  var railAccountsEl = document.getElementById("rail-accounts");
  function renderRailAccounts() {
    if (!document.body.classList.contains("with-rail")) return; // rail nativo en Tauri
    railAccountsEl.innerHTML = "";
    accounts.forEach(function (a) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rail-account" + (a.id === activeAccountId ? " active" : "");
      btn.style.background = a.color || "#34D399";
      btn.textContent = (a.name || "I").charAt(0).toUpperCase();
      btn.title = a.name + (a.email ? " · " + a.email : "") +
        (a.id === activeAccountId ? " (activa)" : "");
      btn.setAttribute("aria-label", "Cambiar a la cuenta " + a.name);
      btn.addEventListener("click", function () {
        if (a.id !== activeAccountId) switchToAccount(a.id);
      });
      railAccountsEl.appendChild(btn);
    });
  }
  document.getElementById("rail-add").addEventListener("click", function () {
    openSidebar("accounts-section");
    setTimeout(function () {
      document.getElementById("account-name").focus();
    }, 350);
  });

  document.getElementById("account-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var nameInput = document.getElementById("account-name");
    var emailInput = document.getElementById("account-email");
    var name = nameInput.value.trim();
    if (!name) return;
    var acc = {
      id: "acc-" + Date.now().toString(36),
      name: name.slice(0, 30),
      email: emailInput.value.trim().slice(0, 60),
      color: selectedColor
    };
    accounts.push(acc);
    switchToAccount(acc.id); // cuenta nueva = ajustes/accesos limpios por defecto
    nameInput.value = "";
    emailInput.value = "";
    nameInput.focus();
  });

  /* ---------------- perfil portátil (exportar/importar) ---------------- */
  var portableMsgEl = document.getElementById("portable-msg");
  function portableMsg(text, isError) {
    portableMsgEl.textContent = text;
    portableMsgEl.classList.toggle("error", !!isError);
    portableMsgEl.hidden = false;
  }

  async function buildProfilePayload() {
    var dataByAccount = {};
    for (var i = 0; i < accounts.length; i++) {
      var acc = accounts[i];
      var results = await Promise.all([
        storeGetPromise(settingsKey(acc.id), null),
        storeGetPromise(tilesKey(acc.id), null),
        storeGetPromise(recentsKey(acc.id), null)
      ]);
      dataByAccount[acc.id] = { settings: results[0], tiles: results[1], recents: results[2] };
    }
    return {
      app: "indax-profile",
      version: 1,
      exportedAt: new Date().toISOString(),
      accounts: accounts,
      activeAccountId: activeAccountId,
      dataByAccount: dataByAccount
    };
  }

  function applyProfilePayload(payload) {
    if (!payload || payload.app !== "indax-profile" ||
        !Array.isArray(payload.accounts) || !payload.accounts.length ||
        typeof payload.dataByAccount !== "object" || !payload.dataByAccount) {
      throw new Error("formato no válido");
    }
    var clean = payload.accounts
      .map(function (a) {
        return {
          id: String((a && a.id) || ""),
          name: String((a && a.name) || "").slice(0, 30),
          email: String((a && a.email) || "").slice(0, 60),
          color: String((a && a.color) || "#34D399")
        };
      })
      .filter(function (a) { return a.id && a.name; });
    if (!clean.length) throw new Error("sin cuentas válidas");
    applyingRemote = true; // lo que se aplique ahora NO debe re-disparar auto-sync
    accounts = clean;
    for (var i = 0; i < accounts.length; i++) {
      var d = payload.dataByAccount[accounts[i].id] || {};
      if (d.settings && typeof d.settings === "object") {
        storeSet(settingsKey(accounts[i].id), mergeSettings(d.settings));
      }
      if (Array.isArray(d.tiles)) storeSet(tilesKey(accounts[i].id), d.tiles);
      if (Array.isArray(d.recents)) storeSet(recentsKey(accounts[i].id), d.recents);
    }
    activeAccountId = accounts.some(function (a) { return a.id === payload.activeAccountId; })
      ? payload.activeAccountId
      : accounts[0].id;
    saveAccounts();
    renderAccounts();
    tick();
    loadAccountData(activeAccountId, null);
    applyingRemote = false;
  }

  async function exportProfile() {
    var payload = await buildProfilePayload();
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "indax-perfil.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    portableMsg("Perfil exportado (" + accounts.length + " cuenta(s)) a indax-perfil.json.");
  }
  document.getElementById("export-profile").addEventListener("click", function () {
    exportProfile().catch(function () {
      portableMsg("No se pudo exportar el perfil.", true);
    });
  });

  var importFileInput = document.getElementById("import-file");
  importFileInput.addEventListener("change", async function () {
    var file = importFileInput.files && importFileInput.files[0];
    if (!file) return;
    try {
      var payload = JSON.parse(await file.text());
      applyProfilePayload(payload);
      portableMsg("Perfil importado: " + accounts.length + " cuenta(s).");
    } catch (e) {
      portableMsg("No se pudo importar: el archivo no es un perfil de Indax válido.", true);
    }
    importFileInput.value = "";
  });

  /* ---------------- mini-backend de sincronización (LAN) ----------------
     Configuración aparte del perfil (no viaja en exportaciones).
     Protocolo por revisiones: el servidor lleva un `rev` creciente; el
     cliente recuerda el último rev y el hash de lo último sincronizado.
     - Sin cambios locales y rev nueva en servidor -> bajar y aplicar.
     - Con botón manual y cambios locales -> subir (409 si otro llegó
       antes: gana el servidor y se avisa en la UI).
     - Al abrir: solo bajar si procede (pull silencioso). */
  var syncConfig = { url: "", key: "", lastRev: null, lastHash: "", cloudUser: "" };
  var syncInFlight = false;
  var applyingRemote = false;
  var autoSyncTimer = null;

  /* Auto-sync: tras cualquier cambio local (ajustes, cuentas, accesos,
     recientes) se programa una sincronización con debounce de 2,5 s.
     Lo aplicado desde el servidor/importación no se re-dispara (flag). */
  function scheduleAutoSync() {
    if (applyingRemote) return;
    if (!syncConfig.url || !syncConfig.key) return;
    clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(function () {
      autoSyncTimer = null;
      syncNow(true);
    }, 2500);
  }
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && autoSyncTimer) {
      clearTimeout(autoSyncTimer);
      autoSyncTimer = null;
      syncNow(true); // vaciar la cola antes de salir del dispositivo
    }
  });
  var syncUrlInput = document.getElementById("sync-url");
  var syncKeyInput = document.getElementById("sync-key");
  var syncMsgEl = document.getElementById("sync-msg");

  function saveSyncConfig() {
    storeSet("indax.syncConfig", syncConfig);
  }
  function syncMsg(text, isError) {
    syncMsgEl.textContent = text;
    syncMsgEl.classList.toggle("error", !!isError);
    syncMsgEl.hidden = false;
  }
  function hashPayload(payload) {
    var copy = Object.assign({}, payload);
    delete copy.exportedAt; // la fecha cambia en cada build: fuera del hash
    var s = JSON.stringify(copy);
    var h = 5381;
    for (var i = 0; i < s.length; i++) {
      h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    }
    return String(h);
  }

  function isFactoryProfile(payload) {
    if (!payload || !Array.isArray(payload.accounts) || payload.accounts.length !== 1) {
      return false;
    }
    var acc = payload.accounts[0];
    if (acc.id !== "guest") return false;
    var data = payload.dataByAccount && payload.dataByAccount.guest;
    if (!data) return true;
    var st = data.settings;
    if (st && JSON.stringify(mergeSettings(st)) !== JSON.stringify(DEFAULT_SETTINGS)) {
      return false;
    }
    if (Array.isArray(data.tiles) && data.tiles.length &&
        JSON.stringify(data.tiles) !== JSON.stringify(DEFAULT_TILES)) {
      return false;
    }
    return !(Array.isArray(data.recents) && data.recents.length);
  }

  async function syncNow(manual) {
    var url = (syncConfig.url || "").trim().replace(/\/+$/, "");
    var key = (syncConfig.key || "").trim();
    if (!url || !key) {
      syncMsg("Escribe la URL y la clave del servidor de sincronización.", true);
      return;
    }
    if (syncInFlight) return;
    syncInFlight = true;
    try {
      var payload = await buildProfilePayload();
      var localHash = hashPayload(payload);
      var localUnchanged = !!syncConfig.lastHash && syncConfig.lastHash === localHash;

      // Push-first (optimización): con rev conocida y cambios locales se
      // sube directamente sin el GET previo; el servidor valida la
      // base-rev y un 409 cae al flujo GET de abajo (gana el servidor).
      if (manual && syncConfig.lastRev != null && !localUnchanged) {
        var fastPut = await fetch(url + "/profile", {
          method: "PUT",
          headers: {
            "x-indax-key": key,
            "content-type": "application/json",
            "x-indax-base-rev": String(syncConfig.lastRev)
          },
          body: JSON.stringify(payload)
        });
        if (fastPut.status === 401) throw new Error("Clave no válida");
        if (fastPut.ok) {
          var fastJson = await fastPut.json();
          syncConfig.lastRev = fastJson.rev;
          syncConfig.lastHash = localHash;
          saveSyncConfig();
          syncMsg("Sincronizado: cambios enviados al servidor (rev " + fastJson.rev + ").");
          return;
        }
        if (fastPut.status !== 409) throw new Error("Servidor: HTTP " + fastPut.status);
        // 409: continuar con el GET para aplicar la copia del servidor.
      }

      var res = await fetch(url + "/profile", { headers: { "x-indax-key": key } });
      if (res.status === 401) throw new Error("Clave no válida");
      if (!res.ok) throw new Error("Servidor: HTTP " + res.status);
      var remote = await res.json();
      var serverRev = remote.rev || 0;

      var factory = isFactoryProfile(payload);
      if (remote.profile && serverRev !== syncConfig.lastRev &&
          (localUnchanged || (syncConfig.lastRev == null && factory))) {
        applyProfilePayload(remote.profile);
        syncConfig.lastRev = serverRev;
        syncConfig.lastHash = hashPayload(await buildProfilePayload());
        saveSyncConfig();
        syncMsg("Sincronizado: cambios del servidor aplicados (rev " + serverRev + ").");
        return;
      }
      if (!manual) {
        syncMsg("Sincronización al día.");
        return;
      }
      // Primera sincronización con datos propios frente a un servidor con
      // perfil: la pulsación manual manda (base = rev actual del servidor).
      var effectiveBaseRev = syncConfig.lastRev == null && remote.profile && !factory
        ? serverRev
        : (syncConfig.lastRev == null ? 0 : syncConfig.lastRev);
      var putRes = await fetch(url + "/profile", {
        method: "PUT",
        headers: {
          "x-indax-key": key,
          "content-type": "application/json",
          "x-indax-base-rev": String(effectiveBaseRev)
        },
        body: JSON.stringify(payload)
      });
      if (putRes.status === 409) {
        var cur = await putRes.json().catch(function () { return {}; });
        if (cur.profile) {
          applyProfilePayload(cur.profile);
          syncConfig.lastRev = cur.rev || serverRev;
          syncConfig.lastHash = hashPayload(await buildProfilePayload());
          saveSyncConfig();
          syncMsg("El servidor tenía cambios más nuevos: se han aplicado (rev " +
            syncConfig.lastRev + ").");
          return;
        }
        throw new Error("Conflicto de sincronización");
      }
      if (!putRes.ok) throw new Error("Servidor: HTTP " + putRes.status);
      var putJson = await putRes.json();
      syncConfig.lastRev = putJson.rev;
      syncConfig.lastHash = localHash;
      saveSyncConfig();
      syncMsg("Sincronizado: cambios enviados al servidor (rev " + putJson.rev + ").");
    } catch (e) {
      // Un TypeError de fetch suele ser red caída o certificado TLS no
      // confiado (p. ej. HTTPS autofirmado): dar la pista concreta.
      var detalle = e instanceof TypeError
        ? "error de red o certificado TLS (si usas HTTPS, necesita un certificado válido; en LAN usa HTTP o la CA de tu proxy)"
        : (e.message || "error de red");
      syncMsg("Sincronización fallida: " + detalle, true);
    } finally {
      syncInFlight = false;
    }
  }

  document.getElementById("sync-now").addEventListener("click", function () {
    syncConfig.url = syncUrlInput.value.trim();
    syncConfig.key = syncKeyInput.value.trim();
    saveSyncConfig();
    syncNow(true);
  });

  /* Cuenta en la nube: login/registro contra el mismo servidor. Al entrar,
     el token de sesión pasa a ser la credencial de sync (syncConfig.key),
     y se sincroniza en el acto. La clave legacy de LAN sigue valiendo si
     no se usa cuenta. */
  var cloudUserInput = document.getElementById("cloud-user");
  var cloudPassInput = document.getElementById("cloud-pass");
  var cloudMsgEl = document.getElementById("cloud-msg");
  var cloudLogoutBtn = document.getElementById("cloud-logout");

  function cloudMsg(text, isError) {
    cloudMsgEl.textContent = text;
    cloudMsgEl.classList.toggle("error", !!isError);
    cloudMsgEl.hidden = false;
  }

  async function cloudAuth(register) {
    var url = syncUrlInput.value.trim().replace(/\/+$/, "");
    var username = cloudUserInput.value.trim().toLowerCase();
    var password = cloudPassInput.value;
    if (!url) {
      cloudMsg("Primero escribe la URL del servidor (arriba).", true);
      return;
    }
    if (!username || !password) {
      cloudMsg("Escribe usuario y contraseña.", true);
      return;
    }
    syncConfig.url = url;
    saveSyncConfig();
    try {
      var res = await fetch(url + (register ? "/auth/register" : "/auth/login"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username, password: password })
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.token) {
        throw new Error(data.error || ("Servidor: HTTP " + res.status));
      }
      syncConfig.key = data.token;
      syncConfig.cloudUser = data.username || username;
      saveSyncConfig();
      syncKeyInput.value = data.token;
      cloudLogoutBtn.hidden = false;
      cloudPassInput.value = "";
      cloudMsg(register
        ? "Cuenta creada como " + syncConfig.cloudUser + ": sincronizando…"
        : "Sesión iniciada como " + syncConfig.cloudUser + ": sincronizando…");
      syncNow(true);
    } catch (e) {
      cloudMsg("Error: " + (e.message || "no se pudo contactar con el servidor"), true);
    }
  }
  document.getElementById("cloud-login").addEventListener("click", function () {
    cloudAuth(false);
  });
  document.getElementById("cloud-register").addEventListener("click", function () {
    cloudAuth(true);
  });
  cloudLogoutBtn.addEventListener("click", async function () {
    var url = (syncConfig.url || "").trim().replace(/\/+$/, "");
    try {
      if (url && syncConfig.key) {
        await fetch(url + "/auth/logout", {
          method: "POST",
          headers: { "x-indax-key": syncConfig.key }
        });
      }
    } catch (e) { /* la sesión local se limpia igual */ }
    syncConfig.key = "";
    syncConfig.cloudUser = "";
    saveSyncConfig();
    syncKeyInput.value = "";
    cloudLogoutBtn.hidden = true;
    cloudMsg("Sesión en la nube cerrada en este dispositivo.");
  });

  /* ---------------- sidebar ---------------- */
  var sidebar = document.getElementById("sidebar");
  var overlay = document.getElementById("sidebar-overlay");
  var sidebarOpen = false;

  function openSidebar(sectionId) {
    sidebarOpen = true;
    overlay.hidden = false;
    sidebar.classList.add("open");
    if (sectionId) {
      var target = document.getElementById(sectionId);
      if (target) setTimeout(function () { target.scrollIntoView({ block: "start" }); }, 60);
    }
  }
  function closeSidebar() {
    sidebarOpen = false;
    sidebar.classList.remove("open");
    overlay.hidden = true;
  }
  document.getElementById("account-btn").addEventListener("click", function () {
    openSidebar("accounts-section");
  });
  document.getElementById("personalize-btn").addEventListener("click", function () {
    openSidebar("personalize-section");
  });
  document.getElementById("sidebar-close").addEventListener("click", closeSidebar);
  overlay.addEventListener("click", closeSidebar);

  /* ---------------- buscador: motor, recientes y sugerencias ---------------- */
  var form = document.getElementById("search-form");
  var input = document.getElementById("search-input");
  var select = document.getElementById("engine");
  var engineNote = document.getElementById("engine-note");
  var suggBox = document.getElementById("suggestions");
  var suggItems = [];
  var suggActive = -1;
  var suggTimer = null;
  var suggAbort = null;

  Object.keys(ENGINES).forEach(function (key) {
    var opt = document.createElement("option");
    opt.value = key;
    opt.textContent = ENGINES[key].label;
    select.appendChild(opt);
  });
  select.value = settings.engine;
  engineNote.textContent = ENGINES[settings.engine].label;
  select.addEventListener("change", function () {
    settings.engine = select.value;
    saveSettings();
    engineNote.textContent = ENGINES[select.value].label;
    hideSuggestions();
    input.focus();
  });

  function pushRecent(q) {
    var clean = q.trim();
    if (!clean) return;
    recents = recents.filter(function (r) { return r.toLowerCase() !== clean.toLowerCase(); });
    recents.unshift(clean);
    recents = recents.slice(0, 6);
    storeSet(recentsKey(), recents);
    scheduleAutoSync();
  }

  function submitSearch(text) {
    var q = String(text || "").trim();
    if (!q) return;
    hideSuggestions();
    var url = normalizeUrl(q);
    var isDirectUrl = url && !/\s/.test(q) && q.indexOf(".") !== -1;
    if (!isDirectUrl) pushRecent(q);
    var target = isDirectUrl ? url : ENGINES[select.value].url + encodeURIComponent(q);
    window.location.href = target;
  }

  function hideSuggestions() {
    suggBox.hidden = true;
    suggItems = [];
    suggActive = -1;
  }

  function renderSuggestions(items, label) {
    suggItems = items.slice(0, 6);
    suggActive = -1;
    suggBox.innerHTML = "";
    if (!suggItems.length) { hideSuggestions(); return; }
    var labelEl = document.createElement("div");
    labelEl.className = "sugg-label";
    labelEl.textContent = label;
    suggBox.appendChild(labelEl);
    suggItems.forEach(function (text, i) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "suggestion";
      var icon = document.createElement("span");
      icon.className = "sugg-icon";
      icon.innerHTML =
        '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ' +
        'stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>';
      btn.appendChild(icon);
      var span = document.createElement("span");
      span.textContent = text;
      btn.appendChild(span);
      btn.addEventListener("mousedown", function (ev) {
        ev.preventDefault();
        input.value = text;
        submitSearch(text);
      });
      btn.dataset.index = String(i);
      suggBox.appendChild(btn);
    });
    suggBox.hidden = false;
  }

  function markActiveSuggestion() {
    suggBox.querySelectorAll(".suggestion").forEach(function (el, i) {
      el.classList.toggle("active", i === suggActive);
    });
  }

  function fetchSuggestions(q) {
    // DuckDuckGo no envía cabeceras CORS y Brave bloquea con 429
    // (verificado); Google/Bing exigen clave. La OpenSearch de Wikipedia
    // sí sirve Access-Control-Allow-Origin: * y funciona en todos los
    // contextos (extensión, Tauri, WebKitGTK) para cualquier motor.
    if (q.trim().length < 2) return Promise.resolve([]);
    var url = "https://es.wikipedia.org/w/api.php?action=opensearch&search=" +
      encodeURIComponent(q) + "&limit=6&namespace=0&format=json&origin=*";
    // Cancela la petición anterior si llega una nueva (menos red y CPU).
    if (suggAbort) { try { suggAbort.abort(); } catch (e) { /* noop */ } }
    suggAbort = typeof AbortController !== "undefined" ? new AbortController() : null;
    return fetch(url, suggAbort ? { signal: suggAbort.signal } : undefined)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        return Array.isArray(d) && Array.isArray(d[1]) ? d[1].slice(0, 6) : [];
      })
      .catch(function () { return []; });
  }

  input.addEventListener("input", function () {
    clearTimeout(suggTimer);
    var q = input.value;
    suggTimer = setTimeout(function () {
      if (!q.trim()) {
        if (recents.length) renderSuggestions(recents, "Búsquedas recientes");
        else hideSuggestions();
        return;
      }
      fetchSuggestions(q).then(function (items) {
        if (input.value === q) renderSuggestions(items, "Sugerencias");
      });
    }, 180);
  });
  input.addEventListener("focus", function () {
    input.select();
    if (!input.value.trim() && recents.length) renderSuggestions(recents, "Búsquedas recientes");
  });
  input.addEventListener("blur", function () {
    setTimeout(hideSuggestions, 160);
  });
  input.addEventListener("keydown", function (ev) {
    if (!suggBox.hidden && suggItems.length) {
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        suggActive = (suggActive + 1) % suggItems.length;
        markActiveSuggestion();
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        suggActive = (suggActive - 1 + suggItems.length) % suggItems.length;
        markActiveSuggestion();
      } else if (ev.key === "Enter" && suggActive >= 0) {
        ev.preventDefault();
        var chosen = suggItems[suggActive];
        input.value = chosen;
        submitSearch(chosen);
      } else if (ev.key === "Escape") {
        hideSuggestions();
      }
    }
  });

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    submitSearch(input.value);
  });

  document.addEventListener("keydown", function (ev) {
    var tag = document.activeElement && document.activeElement.tagName;
    if (ev.key === "Escape" && historyOverlayEl && !historyOverlayEl.hidden) {
      closeHistory();
      return;
    }
    if (ev.key === "Escape" && sidebarOpen) {
      closeSidebar();
      return;
    }
    if (ev.key === "/" && document.activeElement !== input &&
        !/INPUT|SELECT|TEXTAREA/.test(tag || "")) {
      ev.preventDefault();
      input.focus();
    }
  });

  /* ---------------- accesos directos ---------------- */
  var container = document.getElementById("shortcuts");
  var addForm = document.getElementById("add-form");

  function faviconHTML(tile) {
    var host = hostOf(tile.url);
    return '<span class="fav"><img alt="" loading="lazy" referrerpolicy="no-referrer" ' +
      'src="https://www.google.com/s2/favicons?domain=' + encodeURIComponent(host) +
      '&sz=64"><span class="letter" hidden>' + tile.name.charAt(0).toUpperCase() + "</span></span>";
  }

  function renderTiles() {
    container.innerHTML = "";
    tiles.forEach(function (tile, i) {
      var a = document.createElement("a");
      a.className = "tile";
      a.href = tile.url;
      a.title = tile.url;
      a.innerHTML = faviconHTML(tile) + '<span class="tile-name"></span>';
      a.querySelector(".tile-name").textContent = tile.name;

      var img = a.querySelector("img");
      if (img) {
        img.addEventListener("error", function () {
          var letter = a.querySelector(".letter");
          if (letter) letter.hidden = false;
          img.remove();
        }, { once: true });
      }

      var remove = document.createElement("button");
      remove.className = "remove";
      remove.textContent = "×";
      remove.title = "Quitar acceso";
      remove.setAttribute("aria-label", "Quitar " + tile.name);
      remove.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        tiles.splice(i, 1);
        storeSet(tilesKey(), tiles);
        scheduleAutoSync();
        renderTiles();
      });
      a.appendChild(remove);
      container.appendChild(a);
    });

    var add = document.createElement("a");
    add.className = "tile add";
    add.href = "#";
    add.innerHTML = '<span class="plus">+</span><span>Añadir</span>';
    add.addEventListener("click", function (ev) {
      ev.preventDefault();
      addForm.hidden = !addForm.hidden;
      if (!addForm.hidden) document.getElementById("add-name").focus();
    });
    container.appendChild(add);
  }

  addForm.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var name = document.getElementById("add-name").value.trim();
    var url = normalizeUrl(document.getElementById("add-url").value);
    if (!name || !url) return;
    tiles.push({ name: name.slice(0, 24), url: url });
    storeSet(tilesKey(), tiles);
    scheduleAutoSync();
    addForm.reset();
    addForm.hidden = true;
    renderTiles();
  });
  document.getElementById("add-cancel").addEventListener("click", function () {
    addForm.reset();
    addForm.hidden = true;
  });

  /* ---------------- calendario ---------------- */
  var calGrid = document.getElementById("cal-grid");
  var calTitle = document.getElementById("cal-title");
  var calSelectedEl = document.getElementById("cal-selected");
  var today = new Date();
  today.setHours(0, 0, 0, 0);
  var calCursor = new Date(today.getFullYear(), today.getMonth(), 1);
  var calSelected = new Date(today);

  function dateKey(d) {
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }
  function renderCalendar() {
    calTitle.textContent = capitalize(calCursor.toLocaleDateString("es-ES",
      { month: "long", year: "numeric" }));
    calGrid.innerHTML = "";
    ["L", "M", "X", "J", "V", "S", "D"].forEach(function (d) {
      var dow = document.createElement("div");
      dow.className = "cal-dow";
      dow.textContent = d;
      calGrid.appendChild(dow);
    });
    var year = calCursor.getFullYear();
    var month = calCursor.getMonth();
    var first = new Date(year, month, 1);
    var blanks = (first.getDay() + 6) % 7; // lunes = primera columna
    var daysInMonth = new Date(year, month + 1, 0).getDate();
    var i;
    for (i = 0; i < blanks; i++) {
      var empty = document.createElement("span");
      empty.className = "cal-empty";
      calGrid.appendChild(empty);
    }
    var todayKey = dateKey(today);
    var selKey = dateKey(calSelected);
    for (var day = 1; day <= daysInMonth; day++) {
      (function (dnum) {
        var date = new Date(year, month, dnum);
        var key = dateKey(date);
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cal-day" +
          (key === todayKey ? " today" : "") +
          (key === selKey ? " selected" : "");
        btn.textContent = String(dnum);
        btn.setAttribute("aria-label", capitalize(date.toLocaleDateString("es-ES",
          { weekday: "long", day: "numeric", month: "long" })));
        btn.addEventListener("click", function () {
          calSelected = new Date(year, month, dnum);
          renderCalendar();
        });
        calGrid.appendChild(btn);
      })(day);
    }
    calSelectedEl.textContent = capitalize(calSelected.toLocaleDateString("es-ES",
      { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
  }
  document.getElementById("cal-prev").addEventListener("click", function () {
    calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() - 1, 1);
    renderCalendar();
  });
  document.getElementById("cal-next").addEventListener("click", function () {
    calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + 1, 1);
    renderCalendar();
  });
  document.getElementById("cal-today").addEventListener("click", function () {
    var now = new Date();
    calCursor = new Date(now.getFullYear(), now.getMonth(), 1);
    calSelected = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    renderCalendar();
  });

  /* ---------------- tiempo (Open-Meteo, sin clave) ---------------- */
  var weatherTempEl = document.getElementById("weather-temp");
  var weatherDescEl = document.getElementById("weather-desc");
  var weatherCityEl = document.getElementById("weather-city");
  var weatherIconEl = document.getElementById("weather-icon");
  var weatherMinMaxEl = document.getElementById("weather-minmax");
  var weatherUpdatedEl = document.getElementById("weather-updated");
  var weatherErrorEl = document.getElementById("weather-error");

  var WMO_DESC = {
    0: "Despejado", 1: "Mayormente despejado", 2: "Parcialmente nublado",
    3: "Nublado", 45: "Niebla", 48: "Niebla helada",
    51: "Llovizna ligera", 53: "Llovizna", 55: "Llovizna intensa",
    56: "Llovizna helada", 57: "Llovizna helada",
    61: "Lluvia ligera", 63: "Lluvia", 65: "Lluvia intensa",
    66: "Lluvia helada", 67: "Lluvia helada",
    71: "Nieve ligera", 73: "Nieve", 75: "Nevada intensa", 77: "Granos de nieve",
    80: "Chubascos ligeros", 81: "Chubascos", 82: "Chubascos violentos",
    85: "Chubascos de nieve", 86: "Chubascos de nieve",
    95: "Tormenta", 96: "Tormenta con granizo", 99: "Tormenta con granizo"
  };

  function weatherCategory(code) {
    if (code === 0 || code === 1) return "sun";
    if (code === 2 || code === 3) return "cloud";
    if (code === 45 || code === 48) return "fog";
    if (code >= 51 && code <= 67 || code >= 80 && code <= 82) return "rain";
    if (code >= 71 && code <= 77 || code === 85 || code === 86) return "snow";
    if (code >= 95) return "storm";
    return "cloud";
  }

  var WEATHER_ICONS = {
    sun: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="24" cy="24" r="8"/><path d="M24 6v5M24 37v5M6 24h5M37 24h5M11 11l3.5 3.5M33.5 33.5 37 37M37 11l-3.5 3.5M14.5 33.5 11 37"/></svg>',
    cloud: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M13 36h22a8 8 0 0 0 1.6-15.8A12 12 0 0 0 13.7 23 7.5 7.5 0 0 0 13 36Z"/></svg>',
    fog: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M14 27h20a7 7 0 0 0 1.4-13.8A11 11 0 0 0 15 15.5 6.8 6.8 0 0 0 14 27Z"/><path d="M13 34h22M17 40h14"/></svg>',
    rain: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M13 30h22a8 8 0 0 0 1.6-15.8A12 12 0 0 0 13.7 17 7.5 7.5 0 0 0 13 30Z"/><path d="M17 36l-2 6M25 36l-2 6M33 36l-2 6"/></svg>',
    snow: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M13 30h22a8 8 0 0 0 1.6-15.8A12 12 0 0 0 13.7 17 7.5 7.5 0 0 0 13 30Z"/><path d="M17 38h.01M24 41h.01M31 38h.01" stroke-width="4"/></svg>',
    storm: '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M13 28h22a8 8 0 0 0 1.6-15.8A12 12 0 0 0 13.7 15 7.5 7.5 0 0 0 13 28Z"/><path d="M26 30 20 40h7l-3 8" fill="currentColor" stroke="none"/></svg>'
  };

  function weatherCacheGet() {
    var raw = lsGet("indax.weatherCache");
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  function renderWeather(data) {
    weatherIconEl.innerHTML = WEATHER_ICONS[weatherCategory(data.code)] || WEATHER_ICONS.cloud;
    weatherTempEl.textContent = Math.round(data.temp) + "°";
    weatherDescEl.textContent = WMO_DESC[data.code] || "—";
    weatherCityEl.textContent = data.name || settings.city;
    weatherMinMaxEl.textContent =
      "Mín " + Math.round(data.min) + "° · Máx " + Math.round(data.max) + "°";
    var d = new Date(data.ts);
    weatherUpdatedEl.textContent = "Actualizado a las " + pad(d.getHours()) + ":" + pad(d.getMinutes());
    weatherErrorEl.hidden = true;
  }

  function loadWeather(force) {
    if (document.hidden) return; // sin red con la pestaña oculta
    var city = settings.city || "Madrid";
    var cache = weatherCacheGet();
    if (!force && cache && cache.city === city &&
        Date.now() - cache.ts < 30 * 60 * 1000) {
      renderWeather(cache.data);
      return;
    }
    if (!force) {
      // No bloquear el primer pintado: el tiempo llega tras el arranque.
      setTimeout(function () { loadWeather(true); }, 700);
      return;
    }
    var geoUrl = "https://geocoding-api.open-meteo.com/v1/search?name=" +
      encodeURIComponent(city) + "&count=1&language=es&format=json";
    fetch(geoUrl)
      .then(function (r) { return r.json(); })
      .then(function (geo) {
        var place = geo && geo.results && geo.results[0];
        if (!place) throw new Error("sin resultados");
        var wxUrl = "https://api.open-meteo.com/v1/forecast?latitude=" + place.latitude +
          "&longitude=" + place.longitude +
          "&current=temperature_2m,weather_code" +
          "&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1";
        return fetch(wxUrl).then(function (r) { return r.json(); }).then(function (wx) {
          return {
            name: place.name + (place.country ? ", " + place.country : ""),
            temp: wx.current.temperature_2m,
            code: wx.current.weather_code,
            min: wx.daily.temperature_2m_min[0],
            max: wx.daily.temperature_2m_max[0],
            ts: Date.now()
          };
        });
      })
      .then(function (data) {
        lsSet("indax.weatherCache", JSON.stringify({ city: city, ts: Date.now(), data: data }));
        renderWeather(data);
      })
      .catch(function () {
        if (cache && cache.city === city) {
          renderWeather(cache.data);
          weatherErrorEl.hidden = false;
          weatherErrorEl.textContent = "Tiempo guardado (sin conexión ahora).";
        } else {
          weatherErrorEl.hidden = false;
          weatherErrorEl.textContent =
            'Tiempo no disponible para "' + city + '". Revisa el nombre o tu conexión.';
          weatherDescEl.textContent = "Sin datos";
        }
      });
  }

  /* ---------------- datos por cuenta ---------------- */
  function mergeSettings(saved) {
    var s = Object.assign({}, DEFAULT_SETTINGS, saved || {});
    // Saneamiento: un ajuste corrupto/legado no debe romper el arranque
    // (p. ej. ENGINES[engine] inexistente reventaba afterSettings()).
    if (!ENGINES[s.engine]) s.engine = DEFAULT_SETTINGS.engine;
    if (!/^(carbon|midnight|forest|image)$/.test(s.bg || "")) s.bg = DEFAULT_SETTINGS.bg;
    var b = parseInt(s.blur, 10);
    s.blur = isNaN(b) ? DEFAULT_SETTINGS.blur : Math.max(0, Math.min(40, b));
    if (typeof s.adblock === "undefined") s.adblock = true;
    return s;
  }

  /* Carga ajustes/accesos/recientes de una cuenta y los aplica.
     Migración: la cuenta guest hereda las claves globales históricas
     (indax.settings / indax.tiles / indax.recents / indax.engine);
     las cuentas nuevas parten de los valores por defecto. */
  function loadAccountData(sid, done) {
    var finished = false;
    function finish() {
      if (!finished) { finished = true; if (done) done(); }
    }
    storeGet(settingsKey(sid), null, function (saved) {
      if (saved && typeof saved === "object") {
        settings = mergeSettings(saved);
        afterSettings();
      } else if (sid === "guest") {
        storeGet("indax.settings", null, function (legacy) {
          if (legacy && typeof legacy === "object") {
            settings = mergeSettings(legacy);
            afterSettings();
          } else {
            storeGet("indax.engine", null, function (oldEngine) {
              settings = Object.assign({}, DEFAULT_SETTINGS);
              if (oldEngine && ENGINES[oldEngine]) settings.engine = oldEngine;
              afterSettings();
            });
          }
        });
      } else {
        settings = Object.assign({}, DEFAULT_SETTINGS);
        afterSettings();
      }

      function afterSettings() {
        select.value = settings.engine;
        engineNote.textContent = ENGINES[settings.engine].label;
        applySettings();
        syncSettingsUI();
        loadWeather(false);
        loadTiles();
      }

      function loadTiles() {
        storeGet(tilesKey(sid), null, function (savedTiles) {
          if (Array.isArray(savedTiles) && savedTiles.length) {
            tiles = savedTiles;
            afterTiles();
          } else if (sid === "guest") {
            storeGet("indax.tiles", null, function (legacyTiles) {
              tiles = (Array.isArray(legacyTiles) && legacyTiles.length)
                ? legacyTiles
                : DEFAULT_TILES.slice(); // sin legado: defaults, no los de otra cuenta
              afterTiles();
            });
          } else {
            tiles = DEFAULT_TILES.slice();
            afterTiles();
          }
        });
      }

      function afterTiles() {
        renderTiles();
        storeGet(recentsKey(sid), null, function (savedRecents) {
          if (Array.isArray(savedRecents)) {
            recents = savedRecents.slice(0, 6);
            finish();
          } else if (sid === "guest") {
            storeGet("indax.recents", [], function (legacyRecents) {
              recents = Array.isArray(legacyRecents) ? legacyRecents.slice(0, 6) : [];
              finish();
            });
          } else {
            recents = [];
            finish();
          }
        });
      }
    });
  }

  function switchToAccount(id) {
    activeAccountId = id;
    saveAccounts();
    renderAccounts();
    tick();
    loadAccountData(id, null);
  }

  /* El backend (rail de la UI) cambia la cuenta con un clic aquí. Recibe
     {id,name,color}: si esta NTP aún no la conoce (almacenamiento nuevo),
     la crea con ajustes por defecto y cambia a ella. Si el arranque aún
     no cargó las cuentas guardadas, se guarda para aplicarla al cargar. */
  var pendingAccount = null;
  var accountsLoaded = false;
  function applyAccountObject(obj) {
    var found = null;
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i].id === obj.id) { found = accounts[i]; break; }
    }
    if (!found && obj.name) {
      found = {
        id: obj.id, name: obj.name,
        email: obj.email || "", color: obj.color || "#34D399"
      };
      accounts.push(found);
    }
    if (found && found.id !== activeAccountId) switchToAccount(found.id);
  }
  window.__indaxApplyAccount = function (acc) {
    if (!acc) return;
    var obj = typeof acc === "string" ? { id: acc } : acc;
    if (!obj.id) return;
    if (!accountsLoaded) { pendingAccount = obj; return; }
    applyAccountObject(obj);
  };

  /* Lista de cuentas authoritative del backend (rail): se aplica tal
     cual (persiste localmente sin re-reportar para no entrar en bucle).
     Si llega antes de cargar el almacenamiento, queda pendiente. */
  var pendingSync = null;
  function syncAccountsNow(payload) {
    if (!payload || !Array.isArray(payload.accounts) || !payload.accounts.length) return;
    accounts = payload.accounts.map(function (a) {
      return {
        id: a.id, name: a.name || "Invitado",
        email: a.email || "", color: a.color || "#34D399"
      };
    });
    var hasActive = accounts.some(function (a) { return a.id === payload.active; });
    activeAccountId = hasActive ? payload.active : accounts[0].id;
    storeSet("indax.accounts", accounts);
    storeSet("indax.activeAccountId", activeAccountId);
    renderAccounts();
    tick();
    loadAccountData(activeAccountId, null);
  }
  window.__indaxSyncAccounts = function (payload) {
    if (!accountsLoaded) { pendingSync = payload; return; }
    syncAccountsNow(payload);
  };

  /* Botón de ajustes de la toolbar: abre la sidebar en Personalizar. */
  window.__indaxOpenSettings = function () {
    openSidebar("personalize-section");
  };

  /* Historial (botón 🕘 de la toolbar): overlay con la lista del backend. */
  var historyOverlayEl = document.getElementById("history-overlay");
  var historyListEl = document.getElementById("history-list");
  function closeHistory() {
    if (historyOverlayEl) historyOverlayEl.hidden = true;
  }
  window.__indaxShowHistory = function (entries, incognitoFlag) {
    if (!historyOverlayEl || !historyListEl) return;
    historyListEl.innerHTML = "";
    if (!Array.isArray(entries) || !entries.length) {
      var empty = document.createElement("li");
      empty.className = "history-empty";
      empty.textContent = "Sin visitas todavía.";
      historyListEl.appendChild(empty);
    } else {
      entries.forEach(function (e) {
        var li = document.createElement("li");
        li.className = "history-item";
        var t = document.createElement("span");
        t.className = "h-title";
        t.textContent = e.title || e.url;
        li.appendChild(t);
        var u = document.createElement("span");
        u.className = "h-url";
        u.textContent = e.url;
        li.appendChild(u);
        var time = document.createElement("time");
        try {
          time.textContent = new Date((e.ts || 0) * 1000).toLocaleString("es-ES",
            { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
        } catch (err) { time.textContent = ""; }
        li.appendChild(time);
        li.addEventListener("click", function () {
          closeHistory();
          window.location.href = e.url;
        });
        historyListEl.appendChild(li);
      });
    }
    var chip = document.getElementById("incognito-chip");
    if (chip) chip.hidden = !(incognitoFlag === true || window.__INDAXA_INCOGNITO__);
    historyOverlayEl.hidden = false;
  };
  var historyCloseBtn = document.getElementById("history-close");
  if (historyCloseBtn) historyCloseBtn.addEventListener("click", closeHistory);
  if (historyOverlayEl) {
    historyOverlayEl.addEventListener("click", function (ev) {
      if (ev.target === historyOverlayEl) closeHistory();
    });
  }

  var adblockToggleEl = document.getElementById("adblock-toggle");
  if (adblockToggleEl) {
    adblockToggleEl.addEventListener("change", function () {
      settings.adblock = adblockToggleEl.checked;
      saveSettings();
      reportAdblockToRust();
    });
  }

  /* ---------------- arranque ---------------- */
  buildAccentSwatches();
  buildAvatarSwatches();

  storeGet("indax.accounts", null, function (savedAccounts) {
    if (Array.isArray(savedAccounts) && savedAccounts.length) {
      accounts = savedAccounts;
    }
    storeGet("indax.activeAccountId", null, function (savedId) {
      if (savedId && accounts.some(function (a) { return a.id === savedId; })) {
        activeAccountId = savedId;
      } else {
        activeAccountId = accounts[0].id;
      }
      renderAccounts();
      tick();
      loadAccountData(activeAccountId, null);
      accountsLoaded = true;
      if (pendingSync) {
        var ps = pendingSync;
        pendingSync = null;
        syncAccountsNow(ps);
      }
      if (pendingAccount) {
        var p = pendingAccount;
        pendingAccount = null;
        applyAccountObject(p);
      }
      reportAccountsToRust();
      reportAdblockToRust();
      storeGet("indax.syncConfig", null, function (savedCfg) {
        if (savedCfg && typeof savedCfg === "object") {
          syncConfig = Object.assign(
            { url: "", key: "", lastRev: null, lastHash: "", cloudUser: "" }, savedCfg);
        }
        syncUrlInput.value = syncConfig.url || "";
        syncKeyInput.value = syncConfig.key || "";
        cloudUserInput.value = syncConfig.cloudUser || "";
        cloudLogoutBtn.hidden = !syncConfig.cloudUser;
        if (syncConfig.url && syncConfig.key) {
          // Al abrir: bajar cambios del servidor si no hay nada local
          // pendiente; si quedó algo sin subir de la sesión anterior, subirlo.
          syncNow(false).then(function () {
            return buildProfilePayload().then(function (p) {
              if (syncConfig.lastHash && hashPayload(p) !== syncConfig.lastHash) {
                scheduleAutoSync();
              }
            });
          }).catch(function () { /* syncNow ya avisa por UI */ });
        }
      });
    });
  });

  renderCalendar();
  loadWeather(false);

  // Para pruebas/capturas: ?sidebar=1 abre el panel lateral al cargar.
  if (/[?&](sidebar|panel)=/.test(window.location.search)) {
    var target = /panel=personalizar/.test(window.location.search)
      ? "personalize-section" : "accounts-section";
    openSidebar(target);
  }

  input.focus();
})();
