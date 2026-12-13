#!/usr/bin/env node
/* Indax Sync — mini-backend de sincronización (sin dependencias).
 *
 * Guarda perfiles de Indax (cuentas + ajustes + accesos, formato
 * "indax-profile" el mismo que exportar/importar) y los sincroniza entre
 * dispositivos. Dos formas de acceso conviven:
 *
 *   A) Clave de perfil (LAN): cada clave de INDAX_PROFILES / profiles.json
 *      (o la histórica INDAX_SYNC_KEY) es un espacio aislado — "default"
 *      y demás nombres de perfil.
 *   B) Cuenta en la nube: registro/login con usuario+contraseña; la
 *      sesión devuelve un token que actúa como credencial (header
 *      x-indax-key) y su espacio es "user:<nombre>". Pensado para
 *      exponerlo con HTTPS delante (proxy Caddy/Nginx o TLS propio).
 *
 * Uso:
 *   node sync-server/server.mjs
 *   node sync-server/server.mjs add-profile <nombre>
 *   node sync-server/server.mjs list-profiles
 *
 * Variables:
 *   PORT              puerto (defecto 8787)
 *   HOST              interfaz (defecto 0.0.0.0)
 *   INDAX_SYNC_KEY    clave del perfil "default" (compat)
 *   INDAX_PROFILES    lista nombre:clave separada por comas
 *   INDAX_SYNC_DATA   ruta base del almacén "default"
 *                     (defecto ./data/profile-store.json); el resto de
 *                     perfiles: ./data/profiles/<nombre>.json y las
 *                     cuentas: ./data/users/<usuario>.json (+ cloud.json)
 *   INDAX_SYNC_TLS_CERT / INDAX_SYNC_TLS_KEY
 *                     Si se dan AMBAS rutas, HTTPS con ese certificado.
 *
 * Endpoints:
 *   GET  /health                    -> { ok, service, version, profiles[], auth }
 *   POST /auth/register {username,password} -> { token, namespace, username } (201)
 *   POST /auth/login    {username,password} -> { token, namespace, username }
 *   POST /auth/logout   header x-indax-key: <token> -> invalida la sesión
 *   GET  /profile  header x-indax-key (clave legacy o token) -> { rev, updatedAt, profile, namespace }
 *   PUT  /profile  headers x-indax-key, x-indax-base-rev -> { rev, updatedAt, namespace }
 *                  (409 si base-rev no coincide con la rev del espacio)
 *
 * Seguridad: contraseñas con scrypt+salt (nunca en claro), tokens de
 * sesión guardados como SHA-256, límite de intentos en login/registro.
 * En HTTP plano solo en tu LAN; para Internet usa HTTPS (TLS propio o
 * proxy delante). Ver README.md.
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
const CLOUD_FILE = path.join(DATA_DIR, "cloud.json");
const MAX_BODY = 2 * 1024 * 1024; // 2 MB
const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
const USERNAME_RE = /^[a-z0-9_-]{3,32}$/;

fs.mkdirSync(DATA_DIR, { recursive: true });

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
function writeJsonAtomic(file, obj, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
function profileFileFor(name) {
  return name === "default"
    ? DATA_FILE
    : path.join(DATA_DIR, "profiles", `${name}.json`);
}
function storeFileFor(namespace) {
  if (namespace.startsWith("user:")) {
    return path.join(DATA_DIR, "users", `${namespace.slice(5)}.json`);
  }
  return profileFileFor(namespace);
}

/* --- subcomandos de gestión de perfiles legacy --- */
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
  writeJsonAtomic(PROFILES_FILE, { profiles: list }, 0o600);
  console.log(`Perfil "${name}" creado.`);
  console.log(`Clave de emparejamiento: ${key}`);
  console.log("Reinicia el servidor para activarlo y pega URL+clave en Indax de ese dispositivo.");
}
function cmdListProfiles() {
  const data = readJson(PROFILES_FILE, { profiles: [] });
  const list = Array.isArray(data.profiles) ? data.profiles : [];
  if (!list.length) {
    console.log("(sin perfiles en el fichero: se usa el perfil único por INDAX_SYNC_KEY o data/key.txt; las cuentas de nube se crean desde la app)");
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

/* --- definiciones de perfiles legacy: nombre -> { key, file } --- */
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

/* --- cuentas en la nube: usuarios + sesiones (cloud.json) --- */
const cloud = readJson(CLOUD_FILE, { users: {}, sessions: {} });
if (!cloud.users || typeof cloud.users !== "object") cloud.users = {};
if (!cloud.sessions || typeof cloud.sessions !== "object") cloud.sessions = {};

function saveCloud() {
  writeJsonAtomic(CLOUD_FILE, cloud, 0o600);
}
function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}
function createSession(username) {
  const token = crypto.randomBytes(24).toString("hex");
  cloud.sessions[hashToken(token)] = { user: username, createdAt: new Date().toISOString() };
  saveCloud();
  return token;
}
function verifyPassword(user, password) {
  const expected = Buffer.from(user.hash, "hex");
  const actual = crypto.scryptSync(String(password || ""), user.salt, 64);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/* Límite básico anti fuerza bruta en login/registro (en memoria). */
const authAttempts = new Map(); // clave ip+usuario -> {count, until}
function authRateLimited(id) {
  const rec = authAttempts.get(id);
  return !!rec && rec.until > Date.now();
}
function authRecordFail(id) {
  const rec = authAttempts.get(id) || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= 5) {
    rec.until = Date.now() + 60_000;
    rec.count = 0;
  }
  authAttempts.set(id, rec);
}

/* --- almacenes por espacio (perfil legacy o user:<nombre>) --- */
const stores = new Map(); // namespace -> { rev, updatedAt, profile }
function getStore(namespace) {
  if (stores.has(namespace)) return stores.get(namespace);
  const file = storeFileFor(namespace);
  let store = { rev: 0, updatedAt: null, profile: null };
  if (fs.existsSync(file)) {
    const loaded = readJson(file, null);
    if (loaded && typeof loaded.rev === "number") store = loaded;
    else console.error(`[indax-sync] ${file} corrupto; espacio "${namespace}" empieza vacío`);
  }
  stores.set(namespace, store);
  return store;
}
function saveStore(namespace) {
  writeJsonAtomic(storeFileFor(namespace), stores.get(namespace));
}
function identifyNamespace(provided) {
  if (typeof provided !== "string" || !provided) return null;
  // 1) Token de sesión (cuenta en la nube)
  const sess = cloud.sessions[hashToken(provided)];
  if (sess && cloud.users[sess.user]) return `user:${sess.user}`;
  // 2) Clave de perfil legacy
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
    "access-control-allow-methods": "GET, PUT, POST, OPTIONS",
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
function readJsonBody(req, res, cb) {
  const chunks = [];
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) {
      sendJson(res, 413, { error: "cuerpo demasiado grande (máx 2 MB)" });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => {
    try {
      cb(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
      sendJson(res, 400, { error: "JSON no válido" });
    }
  });
}

/* --- servidor (HTTP, o HTTPS si hay certificado+clave) --- */
const TLS_CERT = process.env.INDAX_SYNC_TLS_CERT || "";
const TLS_KEY = process.env.INDAX_SYNC_TLS_KEY || "";
if (Boolean(TLS_CERT) !== Boolean(TLS_KEY)) {
  console.error("[indax-sync] INDAX_SYNC_TLS_CERT e INDAX_SYNC_TLS_KEY deben ir juntos");
  process.exit(2);
}
const USE_TLS = Boolean(TLS_CERT && TLS_KEY);

function handleAuth(req, res, url) {
  const ip = req.socket.remoteAddress || "?";
  if (req.method !== "POST") {
    return sendJson(res, 404, { error: "método no soportado en auth" });
  }
  if (url.pathname === "/auth/logout") {
    const token = req.headers["x-indax-key"] || "";
    const th = hashToken(token);
    if (!cloud.sessions[th]) {
      return sendJson(res, 401, { error: "sesión no válida" });
    }
    delete cloud.sessions[th];
    saveCloud();
    return sendJson(res, 200, { ok: true });
  }
  readJsonBody(req, res, (body) => {
    const username = String(body.username || "").trim().toLowerCase();
    const password = String(body.password || "");
    const attemptId = `${ip}|${username}`;
    if (authRateLimited(attemptId)) {
      return sendJson(res, 429, { error: "demasiados intentos; inténtalo en un minuto" });
    }
    if (!USERNAME_RE.test(username)) {
      return sendJson(res, 400, { error: "usuario no válido (3-32 caracteres: letras, números, - y _)" });
    }
    if (url.pathname === "/auth/register") {
      if (password.length < 8) {
        return sendJson(res, 400, { error: "contraseña demasiado corta (mínimo 8 caracteres)" });
      }
      if (cloud.users[username]) {
        authRecordFail(attemptId);
        return sendJson(res, 409, { error: "ese usuario ya existe" });
      }
      const salt = crypto.randomBytes(16).toString("hex");
      cloud.users[username] = {
        salt,
        hash: crypto.scryptSync(password, salt, 64).toString("hex"),
        createdAt: new Date().toISOString(),
      };
      const token = createSession(username);
      return sendJson(res, 201, {
        ok: true, username, namespace: `user:${username}`, token,
      });
    }
    // /auth/login
    const user = cloud.users[username];
    if (!user || !verifyPassword(user, password)) {
      authRecordFail(attemptId);
      return sendJson(res, 401, { error: "usuario o contraseña no válidos" });
    }
    const token = createSession(username);
    return sendJson(res, 200, {
      ok: true, username, namespace: `user:${username}`, token,
    });
  });
}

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
      auth: true,
      profiles: [...DEFS.keys()],
      users: Object.keys(cloud.users).length,
    });
  }

  if (url.pathname.startsWith("/auth/")) {
    return handleAuth(req, res, url);
  }

  if (url.pathname === "/profile" && (req.method === "GET" || req.method === "PUT")) {
    const namespace = identifyNamespace(req.headers["x-indax-key"]);
    if (!namespace) {
      return sendJson(res, 401, { error: "clave o sesión no válidas" });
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

    // PUT: control de concurrencia por base-rev (de este espacio)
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

    return readJsonBody(req, res, (profile) => {
      if (!isValidProfile(profile)) {
        return sendJson(res, 400, { error: "no es un perfil de Indax válido" });
      }
      const updated = {
        rev: store.rev + 1,
        updatedAt: new Date().toISOString(),
        profile,
      };
      stores.set(namespace, updated);
      saveStore(namespace);
      res.setHeader("x-indax-rev", String(updated.rev));
      return sendJson(res, 200, {
        ok: true, rev: updated.rev, updatedAt: updated.updatedAt, namespace,
      });
    });
  }

  return sendJson(res, 404, { error: "ruta no encontrada (usa /health, /auth/* o /profile)" });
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
  const userNames = Object.keys(cloud.users);
  if (userNames.length) {
    console.log(`  Cuentas en la nube: ${userNames.join(", ")}`);
  }
  if (generatedDefaultKey) {
    console.log(`  Clave del perfil por defecto: ${DEFS.get("default").key} (guardada en data/key.txt)`);
  }
  console.log("  Pega URL+clave (o entra con tu cuenta) en Indax → cuenta → Sincronización.");
});
