/* Indax Electron — lógica de la barra (pestañas + omnibox). Sin Node: solo window.indax. */
"use strict";

var tabsEl = document.getElementById("tabs");
var omnibox = document.getElementById("omnibox");
var backBtn = document.getElementById("nav-back");
var forwardBtn = document.getElementById("nav-forward");
var reloadBtn = document.getElementById("nav-reload");

function isNtpUrl(url) {
  return !url || url.indexOf("newtab.html") !== -1 || url === "about:blank";
}
function prettyUrl(url) {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

function renderTabs(tabs) {
  tabsEl.innerHTML = "";
  tabs.forEach(function (tab) {
    var el = document.createElement("div");
    el.className = "tab" + (tab.active ? " active" : "");
    el.setAttribute("role", "tab");
    el.setAttribute("aria-selected", tab.active ? "true" : "false");
    el.title = tab.title || tab.url || "";

    var fav = document.createElement("span");
    if (tab.loading) {
      fav.className = "spinner";
    } else if (tab.favicon) {
      var img = document.createElement("img");
      img.className = "favicon";
      img.alt = "";
      img.src = tab.favicon;
      img.addEventListener("error", function () {
        fav.innerHTML = "";
        fav.className = "favicon-letter";
        fav.textContent = (tab.title || "I").charAt(0).toUpperCase();
      });
      fav.appendChild(img);
    } else {
      fav.className = "favicon-letter";
      fav.textContent = (tab.title || "I").charAt(0).toUpperCase();
    }
    el.appendChild(fav);

    var title = document.createElement("span");
    title.className = "tab-title";
    title.textContent = tab.title || "Nueva pestaña";
    el.appendChild(title);

    var close = document.createElement("button");
    close.className = "tab-close";
    close.textContent = "×";
    close.title = "Cerrar pestaña (Ctrl+W)";
    close.setAttribute("aria-label", "Cerrar " + (tab.title || "pestaña"));
    close.addEventListener("click", function (ev) {
      ev.stopPropagation();
      window.indax.closeTab(tab.id);
    });
    el.appendChild(close);

    el.addEventListener("click", function () {
      window.indax.switchTab(tab.id);
    });
    el.addEventListener("auxclick", function (ev) {
      if (ev.button === 1) window.indax.closeTab(tab.id);
    });
    tabsEl.appendChild(el);
  });
}

function renderNav(state) {
  backBtn.disabled = !state.canGoBack;
  forwardBtn.disabled = !state.canGoForward;
  reloadBtn.textContent = state.loading ? "×" : "⟳";
  reloadBtn.title = state.loading ? "Detener (Esc)" : "Recargar (Ctrl+R)";
  if (document.activeElement !== omnibox) {
    omnibox.value = isNtpUrl(state.url) ? "" : prettyUrl(state.url || "");
  }
}

document.getElementById("new-tab").addEventListener("click", function () {
  window.indax.newTab();
});
backBtn.addEventListener("click", function () { window.indax.back(); });
forwardBtn.addEventListener("click", function () { window.indax.forward(); });
reloadBtn.addEventListener("click", function () {
  if (reloadBtn.textContent === "×") {
    /* Detener: recargar sobre una navegación detenida equivale a parar en este MVP. */
    window.indax.reload();
  } else {
    window.indax.reload();
  }
});

document.getElementById("omnibox-form").addEventListener("submit", function (ev) {
  ev.preventDefault();
  var value = omnibox.value.trim();
  if (value) window.indax.navigate(value);
  omnibox.select();
});
omnibox.addEventListener("focus", function () { omnibox.select(); });

if (window.indax) {
  window.indax.onTabs(renderTabs);
  window.indax.onNav(renderNav);
  window.indax.onFocusOmnibox(function () {
    omnibox.focus();
    omnibox.select();
  });
}
