/* Puente seguro toolbar <-> main (contextIsolation, sin Node en la toolbar). */
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("indax", {
  navigate: (url) => ipcRenderer.invoke("indax:navigate", url),
  newTab: (url) => ipcRenderer.invoke("indax:new-tab", url),
  closeTab: (id) => ipcRenderer.invoke("indax:close-tab", id),
  switchTab: (id) => ipcRenderer.invoke("indax:switch-tab", id),
  back: () => ipcRenderer.invoke("indax:back"),
  forward: () => ipcRenderer.invoke("indax:forward"),
  reload: () => ipcRenderer.invoke("indax:reload"),
  onTabs: (cb) => {
    const fn = (_e, tabs) => cb(tabs);
    ipcRenderer.on("indax:tabs", fn);
    return () => ipcRenderer.removeListener("indax:tabs", fn);
  },
  onNav: (cb) => {
    const fn = (_e, state) => cb(state);
    ipcRenderer.on("indax:nav-state", fn);
    return () => ipcRenderer.removeListener("indax:nav-state", fn);
  },
  onFocusOmnibox: (cb) => {
    const fn = () => cb();
    ipcRenderer.on("indax:focus-omnibox", fn);
    return () => ipcRenderer.removeListener("indax:focus-omnibox", fn);
  },
});
