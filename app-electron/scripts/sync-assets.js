#!/usr/bin/env node
/* Sincroniza assets del repo a app-electron/ antes de arrancar/empaquetar:
   - extensions/indax-newtab/  -> newtab-resources/   (la NTP de Indax)
   - palette/indax.css         -> indax.css           (variables de color)
   - assets/icons/indax-512.png-> build/icon.png      (icono de la app) */
"use strict";
const fs = require("fs");
const path = require("path");

const APP = path.join(__dirname, "..");
const ROOT = path.join(APP, "..");

function copyDir(src, dest) {
  fs.cpSync(src, dest, { recursive: true, force: true });
  console.log(`sync: ${path.relative(ROOT, src)} -> ${path.relative(ROOT, dest)}`);
}

copyDir(path.join(ROOT, "extensions/indax-newtab"),
        path.join(APP, "newtab-resources"));
fs.copyFileSync(path.join(ROOT, "palette/indax.css"),
                path.join(APP, "indax.css"));
console.log("sync: palette/indax.css -> app-electron/indax.css");

fs.mkdirSync(path.join(APP, "build"), { recursive: true });
fs.copyFileSync(path.join(ROOT, "assets/icons/indax-512.png"),
                path.join(APP, "build/icon.png"));
console.log("sync: assets/icons/indax-512.png -> app-electron/build/icon.png");
