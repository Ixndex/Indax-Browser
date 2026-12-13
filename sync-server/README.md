# Indax Sync — mini-backend local

Servidor mínimo (Node.js, **cero dependencias**) que guarda **perfiles de
Indax** (cuentas + ajustes por cuenta + accesos + recientes, mismo formato
`indax-profile` que exportar/importar) y los sincroniza entre tus
dispositivos de la **red local**. Cada perfil tiene **su clave de
emparejamiento y su almacén aislado**: varias personas pueden compartir
servidor sin verse entre ellas. Sin nube, sin cuentas de terceros, sin
telemetría: los perfiles viven en tu casa.

## Arrancar

```bash
cd sync-server
node server.mjs
# o con clave y puerto elegidos:
PORT=8787 INDAX_SYNC_KEY=pon-una-clave-buena node server.mjs
```

Al arrancar imprime la URL en tu LAN (`http://192.168.x.x:8787`) y los
perfiles activos. Si no defines ningún perfil, se crea el `default` con una
clave generada guardada en `data/key.txt` (permisos 600), como siempre. El
almacén del perfil `default` es `data/profile-store.json` (con `rev`,
control de concurrencia por `x-indax-base-rev`); el resto vive en
`data/profiles/<nombre>.json`. La ruta base se puede mover con
`INDAX_SYNC_DATA=/ruta/fichero.json`. El directorio `data/` está ignorado
por git: tus perfiles y claves **no** se suben al repo.

### Varios perfiles (varias personas, un servidor)

```bash
# Crea un perfil nuevo con clave aleatoria (reinicia el servidor después):
node server.mjs add-profile bea
node server.mjs list-profiles

# O defínelos todos por entorno (nombre:clave, separados por comas):
INDAX_PROFILES="alice:claveA,bea:claveB" node server.mjs
```

(Los perfiles de `add-profile` se guardan en `data/profiles.json` con
permisos 600; `INDAX_PROFILES` gana en caso de duplicado, y
`INDAX_SYNC_KEY` sigue siendo la clave del perfil `default`.)

### HTTPS opcional

Con `INDAX_SYNC_TLS_CERT` e `INDAX_SYNC_TLS_KEY` (ambas rutas) el servidor
escucha por **HTTPS** en vez de HTTP:

```bash
openssl req -x509 -newkey rsa:2048 -keyout key.pem -out cert.pem \
  -days 365 -nodes -subj "/CN=indax-sync"
INDAX_SYNC_TLS_CERT=cert.pem INDAX_SYNC_TLS_KEY=key.pem node server.mjs
```

Ojo: un certificado **autofirmado** será rechazado por los clientes
(Chrome/WebKitGTK no confían en él y el `fetch` de sincronización fallará).
Sirve para ensayar el transporte, pero para usarlo de verdad necesitas un
certificado válido: lo habitual es poner el servidor detrás de un proxy
HTTPS (Caddy, Nginx, Tailscale…) con un certificado real y dar esa URL en
la NTP. En modo HTTPS la URL configurada en cada dispositivo debe ser
`https://…`.

### Cuentas en la nube (login)

El mismo servidor acepta **cuentas con usuario+contraseña**, para tener tu
perfil sincronizando entre dispositivos con credenciales propias (y para
puedes exponerlo con HTTPS delante sin compartir una clave de perfil):

| Ruta | Descripción |
|---|---|
| `POST /auth/register` | `{username, password}` → `{token, namespace: "user:<nombre>"}` (201; 409 si existe; 400 si inválido o contraseña < 8) |
| `POST /auth/login` | `{username, password}` → nuevo token (401 si falla; rate-limit básico tras 5 fallos) |
| `POST /auth/logout` | Header `x-indax-key: <token>` → invalida esa sesión |

- Contraseñas con **scrypt + salt** (nunca en claro); sesiones como
  **SHA-256 del token** en `data/cloud.json` (600). Cada login crea un
  token nuevo; logout invalida solo ese token.
- El token se usa como credencial de sync igual que una clave (`x-indax-key`):
  el servidor lo resuelve primero como sesión y si no, como clave legacy.
  Las claves de perfil y las cuentas conviven en el mismo servidor.
- En la NTP: sección **Cuenta en la nube** de la sidebar (usuario,
  contraseña, Entrar / Crear cuenta / Cerrar sesión). Al entrar se guarda
  el token en la config de sync de ese dispositivo y se sincroniza.
- Recuerda: **en HTTP plano esto es solo para tu LAN**. Para Internet,
  HTTPS delante (arriba) y trata el token como una contraseña.

## Despliegue gestionado (Docker)

Imagen y compose listos para producción doméstica (LAN o VPS):

```bash
cd sync-server
docker compose up -d --build      # LAN: http://127.0.0.1:8787 (solo loopback)
# Con dominio público + HTTPS automático (Caddy):
#   1) edita Caddyfile con tu dominio y apunta su DNS a esta máquina
#   2) docker compose --profile tls up -d --build
```

- El servicio `indax-sync` escucha solo en loopback del host; en modo TLS,
  Caddy (perfil `tls`) hace de proxy inverso con certificado Let's Encrypt
  y es lo único expuesto a Internet (80/443).
- Datos en el volumen nombrado `indax_data` (sobrevive a recrear
  contenedores; backup = copiar ese volumen). Dentro del contenedor corre
  como usuario `indax` sin root, con `HEALTHCHECK` a `/health`.
- Actualizar: `git pull && docker compose up -d --build` (añade
  `--profile tls` si lo usas).
- Variables de entorno: ver `.env.example` (no subas tu `.env` real).
- La imagen también sirve suelta:
  `docker build -t indax-sync .` +
  `docker run -p 127.0.0.1:8787:8787 -v indax_data:/app/data indax-sync`.

Verificado: imagen construida y ejercitada (health, registro y PUT de un
perfil dentro del contenedor) y compose validado con y sin perfil TLS.
Queda pendiente de cada despliegue real: tu dominio/DNS y abrir 80/443.

### Probar HTTPS en local (CA interna de Caddy)

Sin dominio público puedes ensayar el despliegue TLS completo en tu LAN
con la CA interna de Caddy (así se verificó esta ruta de código a código):

```bash
docker network create indax-test-net
docker run -d --name indax-sync --network indax-test-net \
  -e INDAX_SYNC_KEY=clave-hosting -v indax_data:/app/data indax-sync:local
# Caddyfile de prueba: sync.local { tls internal; reverse_proxy indax-sync:8787 }
docker run -d --name indax-caddy --network indax-test-net \
  -p 127.0.0.1:8443:443 -p 127.0.0.1:8080:80 \
  -v ./Caddyfile.test:/etc/caddy/Caddyfile:ro caddy:2-alpine
echo "127.0.0.1 sync.local" | sudo tee -a /etc/hosts
docker exec indax-caddy cat /data/caddy/pki/authorities/local/root.crt > /tmp/caddy-root.crt
curl --cacert /tmp/caddy-root.crt https://sync.local:8443/health
```

En la NTP usa `https://sync.local:8443` como URL: los clientes rechazarán
la CA interna salvo que la importes como raíz de confianza (en un
despliegue real esto no pasa: el certificado es público vía Let's Encrypt).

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
| `/health` | GET | `{ ok: true, service: "indax-sync", version: 2, profiles: [...] }` |
| `/profile` | GET | Header `x-indax-key` → `{ rev, updatedAt, profile, namespace }` (401 si clave inválida) |
| `/profile` | PUT | Headers `x-indax-key` + `x-indax-base-rev` → `{ rev, updatedAt, namespace }`; 409 en conflicto, 400 si el JSON no es un perfil Indax válido, 413 si > 2 MB |

Hay CORS abierto (`*`) a propósito: las NTP corren desde `file://`,
`chrome-extension://` o `tauri://`, y el servidor es de tu LAN.

## Seguridad — importante

- Esto es **HTTP en claro dentro de tu red local**. Es seguro para casa,
  pero **nunca lo expongas a Internet** tal cual (cualquiera en tu Wi-Fi
  con la clave podría leer tu perfil). Si lo quieres remoto, ponlo detrás
  de un proxy HTTPS (Caddy, Tailscale, WireGuard…) y usa la URL https.
- La clave viaja en la cabecera `x-indax-key`, nunca en la URL.
- Cada clave da acceso **solo a su perfil** (espacio aislado por clave):
  comparte servidor sin compartir datos, pero trata cada clave como una
  contraseña: quien la tenga, tiene tu perfil de sincronización.
- Copia de seguridad: basta copiar la carpeta `data/` (o el almacén de
  cada perfil en `data/profiles/<nombre>.json`).

## Probarlo en 30 segundos

```bash
node server.mjs &   # anota la clave que imprime
curl -s localhost:8787/health
curl -s -H "x-indax-key: <clave>" localhost:8787/profile
# {"rev":0,"updatedAt":null,"profile":null}  (vacío hasta la primera sync)
```
