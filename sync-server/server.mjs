#!/usr/bin/env node
/* Indax Sync — mini-backend local de sincronización (sin dependencias).
 *
 * Guarda UN perfil de Indax (cuentas + ajustes + accesos, formato
 * "indax-profile" el mismo que exportar/importar) en esta máquina y lo
 * sirve a tus dispositivos de la red local protegidos por una clave.
 *
 * Uso:
 *   node sync-server/server.mjs
 *   PORT=8787 INDAX_SYNC_KEY=mi-clave node sync-server/server.mjs
 *
 * Variables:
 *   PORT              puerto (defecto 8787)
 *   HOST              interfaz (defecto 0.0.0.0 = toda la LAN)
 *   INDAX_SYNC_KEY    clave de emparejamiento (si se omite se genera una
 *                     y se guarda en data/key.txt la primera vez)
 *   INDAX_SYNC_DATA   ruta del almacén (defecto ./data/profile-store.json)
 *
 * Endpoints:
 *   GET  /health                    -> { ok, service, version }
 *   GET  /profile  header x-indax-key -> { rev, updatedAt, profile|null }
 *   PUT  /profile  headers x-indax-key, x-indax-base-rev -> { rev, updatedAt }
 *                  (409 si base-rev no coincide con la rev actual)
 *
 * Seguridad: HTTP en claro pensado SOLO para tu red local. No lo expongas
 * a Internet sin un proxy HTTPS delante. Ver README.md de esta carpeta.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || "8787", 10);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_FILE = process.env.INDAX_SYNC_DATA || path.join(HERE, "data", "profile-store.json");
const KEY_FILE = path.join(path.dirname(DATA_FILE), "key.txt");
const MAX_BODY = 2 * 1024 * 1024; // 2 MB

fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

/* --- clave de emparejamiento --- */
let KEY = process.env.INDAX_SYNC_KEY || "";
let keyGenerated = false;
if (!KEY) {
  if (fs.existsSync(KEY_FILE)) {
    KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
  } else {
    KEY = crypto.randomBytes(18).toString("hex");
    fs.writeFileSync(KEY_FILE, KEY + "\n", { mode: 0o600 });
    keyGenerated = true;
  }
}

/* --- almacén (un perfil, con rev) --- */
let store = { rev: 0, updatedAt: null, profile: null };
if (fs.existsSync(DATA_FILE)) {
  try {
    store = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    console.error(`[indax-sync] ${DATA_FILE} corrupto; empezando con perfil vacío`);
  }
}
function save() {
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

/* --- utilidades --- */
function validKey(provided) {
  if (typeof provided !== "string" || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, PUT, OPTIONS",
    "access-control-allow-headers": "content-type, x-indax-key, x-indax-base-rev",
    "access-control-expose-headers": "x-indax-rev",
  });
  res.end(body);
}
function isValidProfile(p) {
  return !!p && typeof p === "object" && p.app === "indax-profile" &&
    Array.isArray(p.accounts) && p.accounts.length > 0 &&
    typeof p.dataByAccount === "object" && p.dataByAccount !== null;
}

/* --- servidor --- */
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "OPTIONS") {
    return sendJson(res, 204, {});
  }

  if (req.method === "GET" && url.pathname === "/health") {
    return sendJson(res, 200, { ok: true, service: "indax-sync", version: 1 });
  }

  if (url.pathname === "/profile" && (req.method === "GET" || req.method === "PUT")) {
    if (!validKey(req.headers["x-indax-key"])) {
      return sendJson(res, 401, { error: "clave no válida" });
    }

    if (req.method === "GET") {
      res.setHeader("x-indax-rev", String(store.rev));
      return sendJson(res, 200, {
        rev: store.rev,
        updatedAt: store.updatedAt,
        profile: store.profile,
      });
    }

    // PUT: control de concurrencia por base-rev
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
      store = {
        rev: store.rev + 1,
        updatedAt: new Date().toISOString(),
        profile,
      };
      save();
      res.setHeader("x-indax-rev", String(store.rev));
      return sendJson(res, 200, { ok: true, rev: store.rev, updatedAt: store.updatedAt });
    });
    return;
  }

  return sendJson(res, 404, { error: "ruta no encontrada (usa /health o /profile)" });
});

server.listen(PORT, HOST, () => {
  console.log(`Indax Sync escuchando en http://${HOST}:${PORT}`);
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (iface.family === "IPv4" && !iface.internal) {
        console.log(`  LAN: http://${iface.address}:${PORT}`);
      }
    }
  }
  console.log(`  Clave de emparejamiento: ${KEY}${keyGenerated ? " (guardada en data/key.txt)" : ""}`);
  console.log(`  Almacén: ${DATA_FILE} (rev actual: ${store.rev})`);
  console.log("  Pega URL+clave en Indax → cuenta → Sincronización en cada dispositivo.");
});
