#!/usr/bin/env node
/* Indax Sync — mini-backend local de sincronización (sin dependencias).
 *
 * Guarda perfiles de Indax (cuentas + ajustes + accesos, formato
 * "indax-profile" el mismo que exportar/importar) en esta máquina y los
 * sirve a tus dispositivos de la red local, cada perfil protegido por su
 * clave de emparejamiento y con su almacén aislado.
 *
 * Uso:
 *   node sync-server/server.mjs
 *   node sync-server/server.mjs add-profile <nombre>   # crea un perfil nuevo
 *   node sync-server/server.mjs list-profiles          # lista perfiles del fichero
 *   INDAX_PROFILES="alice:claveA,bea:claveB" node sync-server/server.mjs
 *
 * Variables:
 *   PORT              puerto (defecto 8787)
 *   HOST              interfaz (defecto 0.0.0.0 = toda la LAN)
 *   INDAX_SYNC_KEY    clave del perfil "default" (compat: servidor de un
 *                     solo perfil como hasta ahora; su almacén sigue siendo
 *                     data/profile-store.json)
 *   INDAX_PROFILES    lista nombre:clave separada por comas (gana a
 *                     data/profiles.json en caso de duplicado)
 *   INDAX_SYNC_DATA   ruta base del almacén "default"
 *                     (defecto ./data/profile-store.json); los demás
 *                     perfiles viven en ./data/profiles/<nombre>.json
 *   INDAX_SYNC_TLS_CERT / INDAX_SYNC_TLS_KEY
 *                     Si se dan AMBAS rutas, el servidor escucha por
 *                     HTTPS con ese certificado (ej. tras un proxy como
 *                     Caddy, o un certificado autofirmado para tu LAN:
 *                     openssl req -x509 -newkey rsa:2048 -keyout key.pem
 *                     -out cert.pem -days 365 -nodes -subj "/CN=indax-sync")
 *
 * Endpoints:
 *   GET  /health                    -> { ok, service, version, profiles[] }
 *   GET  /profile  header x-indax-key -> { rev, updatedAt, profile|null, namespace }
 *   PUT  /profile  headers x-indax-key, x-indax-base-rev -> { rev, updatedAt, namespace }
 *                  (409 si base-rev no coincide con la rev del perfil)
 *
 * Seguridad: HTTP en claro pensado SOLO para tu red local. No lo expongas
 * a Internet sin un proxy HTTPS delante. Ver README.md de esta carpeta.
 */
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || "8787", 10);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_FILE = process.env.INDAX_SYNC_DATA || path.join(HERE, "data", "profile-store.json");
const DATA_DIR = path.dirname(DATA_FILE);
const KEY_FILE = path.join(DATA_DIR, "key.txt");
const PROFILES_FILE = path.join(DATA_DIR, "profiles.json");
const MAX_BODY = 2 * 1024 * 1024; // 2 MB
const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;

fs.mkdirSync(DATA_DIR, { recursive: true });

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
function profileFileFor(name) {
  return name === "default"
    ? DATA_FILE
    : path.join(DATA_DIR, "profiles", `${name}.json`);
}

/* --- subcomandos de gestión de perfiles --- */
function cmdAddProfile(name) {
  if (!name || !NAME_RE.test(name)) {
    console.error("Uso: node server.mjs add-profile <nombre>  (letras, números, - y _, máx 32)");
    process.exit(2);
  }
  const data = readJson(PROFILES_FILE, { profiles: [] });
  const list = Array.isArray(data.profiles) ? data.profiles : [];
  if (list.some((p) => p.name === name)) {
    console.error(`El perfil "${name}" ya existe en ${PROFILES_FILE}`);
    process.exit(1);
  }
  const key = crypto.randomBytes(18).toString("hex");
  list.push({ name, key });
  fs.writeFileSync(PROFILES_FILE, JSON.stringify({ profiles: list }, null, 2) + "\n", { mode: 0o600 });
  console.log(`Perfil "${name}" creado.`);
  console.log(`Clave de emparejamiento: ${key}`);
  console.log("Reinicia el servidor para activarlo y pega URL+clave en Indax de ese dispositivo.");
}
function cmdListProfiles() {
  const data = readJson(PROFILES_FILE, { profiles: [] });
  const list = Array.isArray(data.profiles) ? data.profiles : [];
  if (!list.length) {
    console.log("(sin perfiles en definitions: se usa el perfil único por INDAX_SYNC_KEY o data/key.txt)");
    return;
  }
  for (const p of list) console.log(`- ${p.name}`);
}

const subcommand = process.argv[2];
if (subcommand === "add-profile") {
  cmdAddProfile(process.argv[3]);
  process.exit(0);
}
if (subcommand === "list-profiles") {
  cmdListProfiles();
  process.exit(0);
}

/* --- definiciones de perfiles: nombre -> { key, file } --- */
const DEFS = new Map();

// 1) Fichero data/profiles.json (gestionado con add-profile)
const fileProfiles = readJson(PROFILES_FILE, null);
if (fileProfiles && Array.isArray(fileProfiles.profiles)) {
  for (const p of fileProfiles.profiles) {
    if (p && NAME_RE.test(p.name || "") && typeof p.key === "string" && p.key) {
      DEFS.set(p.name, { key: p.key, file: profileFileFor(p.name) });
    }
  }
}
// 2) Variable INDAX_PROFILES="alice:claveA,bea:claveB" (gana en duplicados)
if (process.env.INDAX_PROFILES) {
  for (const part of process.env.INDAX_PROFILES.split(",")) {
    const idx = part.indexOf(":");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const key = part.slice(idx + 1).trim();
    if (NAME_RE.test(name) && key) {
      DEFS.set(name, { key, file: profileFileFor(name) });
    }
  }
}
// 3) Compat: INDAX_SYNC_KEY es el perfil "default" (almacén histórico)
if (process.env.INDAX_SYNC_KEY) {
  DEFS.set("default", { key: process.env.INDAX_SYNC_KEY, file: DATA_FILE });
}
// 4) Sin nada definido: clave única persistida en data/key.txt (como antes)
let generatedDefaultKey = false;
if (DEFS.size === 0) {
  let key;
  if (fs.existsSync(KEY_FILE)) {
    key = fs.readFileSync(KEY_FILE, "utf8").trim();
  } else {
    key = crypto.randomBytes(18).toString("hex");
    fs.writeFileSync(KEY_FILE, key + "\n", { mode: 0o600 });
    generatedDefaultKey = true;
  }
  DEFS.set("default", { key, file: DATA_FILE });
}

/* --- almacenes por perfil (carga perezosa + caché) --- */
const stores = new Map(); // nombre -> { rev, updatedAt, profile }
function getStore(name) {
  if (stores.has(name)) return stores.get(name);
  const file = DEFS.get(name).file;
  let store = { rev: 0, updatedAt: null, profile: null };
  if (fs.existsSync(file)) {
    const loaded = readJson(file, null);
    if (loaded && typeof loaded.rev === "number") store = loaded;
    else console.error(`[indax-sync] ${file} corrupto; perfil "${name}" empieza vacío`);
  }
  stores.set(name, store);
  return store;
}
function saveStore(name) {
  const file = DEFS.get(name).file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(stores.get(name), null, 2));
  fs.renameSync(tmp, file);
}
function identifyProfile(provided) {
  if (typeof provided !== "string" || !provided) return null;
  const given = Buffer.from(provided);
  for (const [name, def] of DEFS) {
    const expected = Buffer.from(def.key);
    if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) {
      return name;
    }
  }
  return null;
}
function sendJson(res, status, obj) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, PUT, OPTIONS",
    "access-control-allow-headers": "content-type, x-indax-key, x-indax-base-rev",
    "access-control-expose-headers": "x-indax-rev",
  });
  res.end(JSON.stringify(obj));
}
function isValidProfile(p) {
  return !!p && typeof p === "object" && p.app === "indax-profile" &&
    Array.isArray(p.accounts) && p.accounts.length > 0 &&
    typeof p.dataByAccount === "object" && p.dataByAccount !== null;
}

/* --- servidor (HTTP, o HTTPS si hay certificado+clave) --- */
const TLS_CERT = process.env.INDAX_SYNC_TLS_CERT || "";
const TLS_KEY = process.env.INDAX_SYNC_TLS_KEY || "";
if (Boolean(TLS_CERT) !== Boolean(TLS_KEY)) {
  console.error("[indax-sync] INDAX_SYNC_TLS_CERT e INDAX_SYNC_TLS_KEY deben ir juntos");
  process.exit(2);
}
const USE_TLS = Boolean(TLS_CERT && TLS_KEY);

function requestHandler(req, res) {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "OPTIONS") {
    return sendJson(res, 204, {});
  }

  if (req.method === "GET" && url.pathname === "/health") {
    return sendJson(res, 200, {
      ok: true,
      service: "indax-sync",
      version: 2,
      profiles: [...DEFS.keys()],
    });
  }

  if (url.pathname === "/profile" && (req.method === "GET" || req.method === "PUT")) {
    const namespace = identifyProfile(req.headers["x-indax-key"]);
    if (!namespace) {
      return sendJson(res, 401, { error: "clave no válida" });
    }
    const store = getStore(namespace);

    if (req.method === "GET") {
      res.setHeader("x-indax-rev", String(store.rev));
      return sendJson(res, 200, {
        rev: store.rev,
        updatedAt: store.updatedAt,
        profile: store.profile,
        namespace,
      });
    }

    // PUT: control de concurrencia por base-rev (de este perfil)
    const baseRev = parseInt(req.headers["x-indax-base-rev"] || "0", 10);
    if (Number.isNaN(baseRev)) {
      return sendJson(res, 400, { error: "x-indax-base-rev no válido" });
    }
    if (store.rev > 0 && baseRev !== store.rev) {
      return sendJson(res, 409, {
        error: "conflicto de revisión",
        rev: store.rev,
        updatedAt: store.updatedAt,
        profile: store.profile,
        namespace,
      });
    }

    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        sendJson(res, 413, { error: "perfil demasiado grande (máx 2 MB)" });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      let profile;
      try {
        profile = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return sendJson(res, 400, { error: "JSON no válido" });
      }
      if (!isValidProfile(profile)) {
        return sendJson(res, 400, { error: "no es un perfil de Indax válido" });
      }
      stores.set(namespace, {
        rev: store.rev + 1,
        updatedAt: new Date().toISOString(),
        profile,
      });
      saveStore(namespace);
      res.setHeader("x-indax-rev", String(store.rev + 1));
      return sendJson(res, 200, {
        ok: true,
        rev: store.rev + 1,
        updatedAt: stores.get(namespace).updatedAt,
        namespace,
      });
    });
    return;
  }

  return sendJson(res, 404, { error: "ruta no encontrada (usa /health o /profile)" });
}

const server = USE_TLS
  ? https.createServer(
      { cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) },
      requestHandler)
  : http.createServer(requestHandler);
const SCHEME = USE_TLS ? "https" : "http";

server.listen(PORT, HOST, () => {
  console.log(`Indax Sync escuchando en ${SCHEME}://${HOST}:${PORT}`);
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (iface.family === "IPv4" && !iface.internal) {
        console.log(`  LAN: ${SCHEME}://${iface.address}:${PORT}`);
      }
    }
  }
  for (const name of DEFS.keys()) {
    console.log(`  Perfil "${name}": rev ${getStore(name).rev}`);
  }
  if (generatedDefaultKey) {
    console.log(`  Clave del perfil por defecto: ${DEFS.get("default").key} (guardada en data/key.txt)`);
  }
  console.log("  Pega URL+clave en Indax → cuenta → Sincronización en cada dispositivo.");
});
