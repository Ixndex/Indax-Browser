#!/usr/bin/env node
/* Genera latest.json para el auto-updater de Tauri a partir de los
 * artefactos firmados (.sig) producidos por `tauri build`.
 *
 * Uso:
 *   node scripts/make-latest-json.mjs --tag v0.1.2 \
 *     --bundle-dir src-tauri/target/release/bundle --out latest.json
 *
 * Mapeo a plataformas del updater:
 *   *.AppImage (+.sig)                 -> linux-x86_64
 *   *aarch64*.dmg / *aarch64*.tar.gz   -> darwin-aarch64
 *   *x86_64*.dmg / *x86_64*.tar.gz en ruta macos/darwin -> darwin-x86_64
 *   *-setup.exe / *.exe                -> windows-x86_64
 * (Los .deb/.rpm firmados se ignoran: en Linux el updater usa la AppImage;
 *  los paquetes se actualizan con el gestor de paquetes.)
 *
 * Las URLs se construyen como
 *   https://github.com/Ixndex/Indax-Browser/releases/download/<tag>/<fichero>
 * El repo es público, así que el updater descarga las releases sin
 * autenticación (antes se espejaban en el repo Indax-Releases).
 * (sobreescribible con INDAX_RELEASE_BASE_URL).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)); // app-tauri/scripts
const APP = path.join(HERE, "..");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const pkg = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8"));
const VERSION = pkg.version;
const TAG = arg("--tag", `v${VERSION}`);
const BUNDLE_DIR = path.resolve(arg("--bundle-dir", path.join(APP, "src-tauri/target/release/bundle")));
const OUT = path.resolve(arg("--out", path.join(BUNDLE_DIR, "latest.json")));
const BASE_URL = (process.env.INDAX_RELEASE_BASE_URL ||
  `https://github.com/Ixndex/Indax-Browser/releases/download/${TAG}`).replace(/\/+$/, "");

function platformFor(file, relPath) {
  const name = path.basename(file);
  const lower = (relPath + "/" + name).toLowerCase();
  if (name.endsWith(".AppImage")) return "linux-x86_64";
  if (name.endsWith(".exe") || name.includes("-setup")) return "windows-x86_64";
  if (name.endsWith(".dmg") || name.endsWith(".tar.gz")) {
    if (lower.includes("aarch64") || lower.includes("arm64")) return "darwin-aarch64";
    // Nombres nuevos con etiqueta: *_MACOS-x64.dmg (sin "x86_64" literal).
    if (lower.includes("x86_64") || lower.includes("macos-x64")) return "darwin-x86_64";
  }
  return null;
}

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.name.endsWith(".sig")) acc.push(full);
  }
  return acc;
}

const platforms = {};
for (const sigPath of walk(BUNDLE_DIR)) {
  const artifact = sigPath.slice(0, -".sig".length);
  // Solo artefactos de ESTA versión (bundle/ puede arrastrar .sig viejos
  // de builds anteriores; firmar la plataforma con uno ajeno rompería
  // la verificación en el cliente).
  if (!path.basename(artifact).includes(VERSION)) continue;
  if (!fs.existsSync(artifact)) continue;
  const rel = path.relative(BUNDLE_DIR, artifact);
  const platform = platformFor(artifact, rel);
  if (!platform) continue;
  platforms[platform] = {
    signature: fs.readFileSync(sigPath, "utf8").trim(),
    url: `${BASE_URL}/${path.basename(artifact)}`,
  };
  console.log(`latest.json: ${platform} <- ${path.basename(artifact)}`);
}

// Notas: primera sección del CHANGELOG para esta versión (recortada).
let notes = `Indax v${VERSION}`;
try {
  const changelog = fs.readFileSync(path.join(APP, "..", "CHANGELOG.md"), "utf8");
  const start = changelog.indexOf(`## [${VERSION}]`);
  if (start >= 0) {
    const rest = changelog.slice(start);
    const next = rest.indexOf("\n## [", 1);
    notes = rest.slice(0, next > 0 ? next : undefined).trim().slice(0, 1200);
  }
} catch { /* notas por defecto */ }

const latest = {
  version: VERSION,
  notes,
  pub_date: new Date().toISOString(),
  platforms,
};
fs.writeFileSync(OUT, JSON.stringify(latest, null, 2) + "\n");
const found = Object.keys(platforms);
if (!found.length) {
  console.warn("[make-latest-json] AVISO: no se encontraron artefactos firmados; platforms vacío");
} else {
  console.log(`latest.json escrito en ${OUT} (plataformas: ${found.join(", ")})`);
}
