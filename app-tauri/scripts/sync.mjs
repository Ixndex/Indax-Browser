#!/usr/bin/env node
/* Sincroniza el frontend compartido del repo a app-tauri/frontend/:
   - extensions/indax-newtab/ -> frontend/newtab/     (NTP de Indax)
   - palette/indax.css        -> frontend/indax.css   (variables de color)
   - app-electron/toolbar.*   -> frontend/toolbar.*   (barra reutilizada;
     solo toolbar.js es propio de Tauri y NO se sobrescribe)
   - assets/icons/indax-512.png -> src-tauri/icons/icon.png */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.join(APP, "..");
const FRONT = path.join(APP, "frontend");

fs.mkdirSync(FRONT, { recursive: true });
fs.cpSync(path.join(ROOT, "extensions/indax-newtab"), path.join(FRONT, "newtab"), { recursive: true, force: true });
console.log("sync: extensions/indax-newtab -> app-tauri/frontend/newtab");

fs.copyFileSync(path.join(ROOT, "palette/indax.css"), path.join(FRONT, "indax.css"));
console.log("sync: palette/indax.css -> app-tauri/frontend/indax.css");

for (const f of ["toolbar.html", "toolbar.css"]) {
  fs.copyFileSync(path.join(ROOT, "app-electron", f), path.join(FRONT, f));
  console.log(`sync: app-electron/${f} -> app-tauri/frontend/${f}`);
}

fs.mkdirSync(path.join(APP, "src-tauri/icons"), { recursive: true });
fs.copyFileSync(path.join(ROOT, "assets/icons/indax-512.png"),
                path.join(APP, "src-tauri/icons/icon.png"));
console.log("sync: assets/icons/indax-512.png -> app-tauri/src-tauri/icons/icon.png");
