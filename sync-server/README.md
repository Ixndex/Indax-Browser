# Indax Sync — mini-backend local

Servidor mínimo (Node.js, **cero dependencias**) que guarda **un perfil de
Indax** (cuentas + ajustes por cuenta + accesos + recientes, mismo formato
`indax-profile` que exportar/importar) y lo sincroniza entre tus
dispositivos de la **red local**, protegido por una clave de emparejamiento.
Sin nube, sin cuentas de terceros, sin telemetría: el perfil vive en tu casa.

## Arrancar

```bash
cd sync-server
node server.mjs
# o con clave y puerto elegidos:
PORT=8787 INDAX_SYNC_KEY=pon-una-clave-buena node server.mjs
```

Al arrancar imprime la URL en tu LAN (`http://192.168.x.x:8787`) y la clave.
Si no fijas `INDAX_SYNC_KEY`, se genera una y se guarda en `data/key.txt`
(permisos 600). El almacén es `data/profile-store.json` (con `rev`, control
de concurrencia por `x-indax-base-rev`); se puede mover con
`INDAX_SYNC_DATA=/ruta/fichero.json`. El directorio `data/` está ignorado
por git: tu perfil y tu clave **no** se suben al repo.

## Conectar Indax

En cualquier variante (extensión/Tauri/Electron/WebKitGTK), la NTP → botón
de cuenta → sección **Mini-backend local**:

1. URL del servidor (`http://192.168.x.x:8787`) y Clave.
2. **Sincronizar ahora**:
   - Si el servidor no tiene perfil (rev 0): sube el tuyo.
   - Si el servidor tiene cambios nuevos y tú no has cambiado nada desde
     la última sincronización: los **baja** y los aplica.
   - Si ambos habéis cambiado: el servidor responde `409` y gana la copia
     del servidor (mensaje en la propia UI). Sin pérdidas silenciosas.
3. Al abrir la NTP se comprueba en segundo plano si el servidor tiene una
   revisión más nueva sin cambios locales pendientes y la aplica.
   Además, cualquier cambio local (ajustes, cuentas, accesos, recientes)
   se sube **automáticamente** tras 2,5 s sin cambios (debounce) y al
   ocultar la pestaña; lo recién bajado/importado no se vuelve a subir
   (protección anti-bucle), y nunca hay dos sincronizaciones a la vez.

La configuración de sincronización (URL, clave, última rev, hash) se guarda
**aparte** del perfil: no viaja en la exportación ni se sobrescribe al
importar (no compartas el `.json` exportado con escenarios sensibles si
contiene datos personales en accesos/ciudades).

## Endpoints

| Ruta | Método | Descripción |
|---|---|---|
| `/health` | GET | `{ ok: true, service: "indax-sync", version: 1 }` |
| `/profile` | GET | Header `x-indax-key` → `{ rev, updatedAt, profile }` (401 si clave inválida) |
| `/profile` | PUT | Headers `x-indax-key` + `x-indax-base-rev` → `{ rev, updatedAt }`; 409 en conflicto, 400 si el JSON no es unperfil Indax, 413 si > 2 MB |

Hay CORS abierto (`*`) a propósito: las NTP corren desde `file://`,
`chrome-extension://` o `tauri://`, y el servidor es de tu LAN.

## Seguridad — importante

- Esto es **HTTP en claro dentro de tu red local**. Es seguro para casa,
  pero **nunca lo expongas a Internet** tal cual (cualquiera en tu Wi-Fi
  con la clave podría leer tu perfil). Si lo quieres remoto, ponlo detrás
  de un proxy HTTPS (Caddy, Tailscale, WireGuard…) y usa la URL https.
- La clave viaja en la cabecera `x-indax-key`, nunca en la URL.
- Un solo perfil por servidor: pensado para una persona/hogar. Para varias
  personas haría falta multi-perfil con claves separadas (pendiente).
- Copia de seguridad: basta copiar `data/profile-store.json`.

## Probarlo en 30 segundos

```bash
node server.mjs &   # anota la clave que imprime
curl -s localhost:8787/health
curl -s -H "x-indax-key: <clave>" localhost:8787/profile
# {"rev":0,"updatedAt":null,"profile":null}  (vacío hasta la primera sync)
```
