# Optimizaciones de Indax

Qué se optimiza, dónde está implementado y qué riesgo tiene. Estados:

- **args.gn** — en `config/gn-args/args.gn` (aplica al compilar Chromium con `scripts/build.sh`)
- **runtime** — en los flags del launcher (`config/flags/*.flags`)
- **parche** — en `patches/apply_indax.py` (aplica sobre el checkout)
- **roadmap** — previsto, requiere parche por versión de Chromium (siguiente fase)

## 1. Compilación (máximo rendimiento real: esto es lo que más se nota)

| Medida | Estado | Por qué |
|---|---|---|
| `is_official_build=true` | args.gn | Optimizaciones de release de Chromium (como el Chrome oficial) |
| `enable_lto=true` + `thin_lto_enable_optimizations=true` | args.gn | ThinLTO: optimización entre unidades al enlazar. Binario más rápido, compilación más lenta |
| PGO en 2 fases (`chrome_pgo_phase`) | args.gn + build.sh | Profile-Guided Optimization: el binario aprende qué rutas se calientan ejecutando páginas reales. Típicamente 5-15% en Speedometer/JetStream |
| `symbol_level=0`, `blink_symbol_level=0`, `v8_symbol_level=0` | args.gn | Sin símbolos: binario bastante más pequeño y rápido de cargar, sin coste de runtime |
| `dcheck_always_on=false`, `enable_iterator_debugging=false`, `v8_enable_debugging_features=false` | args.gn | Quita comprobaciones de debug de cada llamada |
| `is_chrome_branded=false` + API keys vacías | args.gn | Sin marca Google, sin endpoints de informe de marca (privacidad + arranque) |
| `disable_fieldtrial_testing_config=true` | args.gn | Sin experimentos remotos de field trials en release |
| `extra_cxxflags=-march=x86-64-v3 -O3` | args.gn.maxperf | AVX2/BMI2/FMA en todo el binario. **Solo** si todo tu hardware destino es x86-64-v3 (2015+). En CPUs viejas: SIGILL |
| `concurrent_links` bajo | args.gn (comentado) | Limita enlazadores paralelos para no morir por OOM con <32 GB RAM |

## 2. Runtime (flags del launcher, por perfil)

Perfiles en `config/flags/`: `balanced` (defecto), `performance`, `battery`, `privacy`.

| Flag | Perfil | Efecto |
|---|---|---|
| `--enable-gpu-rasterization` | todos | Rasteriza capas en GPU: scroll y animaciones fluidos |
| `--enable-zero-copy` | todos | Las capas van a la GPU sin copia intermedia por CPU |
| `--enable-accelerated-video-decode/encode` | todos | Vídeo por hardware (VaAPI/NVDEC/VideoToolbox): menos CPU, menos batería |
| `CanvasOopRasterization` (feature) | todos | Rasterización fuera del proceso de render: menos jank |
| `ParallelDownloading` (feature) | balanced+ | Descargas paralelas por chunks: descarga más rápida |
| `--disk-cache-size=300MB`, `--media-cache-size=50MB` | balanced | Caché HTTP/memoria acotada: menos disco, revalidación más frecuente |
| `--disable-breakpad`, `--disable-domain-reliability`, `--disable-component-update`, `--disable-background-networking` | todos* | Sin informes de crash/dominio ni updates en segundo plano: arranque más rápido y privado (*la red necesaria la hace la navegación normal) |
| `--disable-features=Translate,MediaRouter` | todos | Sin servicio de traducción ni casting: menos procesos en segundo plano |
| `--ignore-gpu-blocklist` | performance | Fuerza aceleración GPU aunque Chromium la haya bloqueado: **riesgo** de corrupción/inestabilidad en drivers viejos |
| `--aggressive-cache-discard` | performance | Descarta caché de memoria antes bajo presión de RAM |
| `--process-per-site` | performance ⚠️ | **Ahorra mucha RAM** compartiendo proceso por sitio, pero debilita el aislamiento de seguridad entre orígenes. El defecto seguro de Chromium es `--site-per-process` |
| `--renderer-process-limit=4` | battery | Tope de renderers: menos RAM/CPU en segundo plano |
| `--disable-sync`, `--no-pings`, `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` | privacy | Sin sync de Google, sin ping de enlaces, WebRTC no filtra tu IP local |

> Ningún perfil usa `--disable-web-security`, `--no-sandbox` ni flags
> equivalentes: lo rápido no debe comprar inseguro en silencio.

## 3. Parche de branding (base del fork)

| Medida | Estado |
|---|---|
| Nombre de producto `Chromium` → `Indax` en strings y `kChromeAppName` | parche (`patches/apply_indax.py`) |
| Paleta menta/negro registrada como header en el árbol | parche (generado) |
| Perfil por defecto: dark mode (`browser.theme.color_scheme=2`), sin Translate | runtime (plantilla de `Preferences`) |
| Tema + NTP propios cargados por defecto en el prototipo | runtime (extensiones) |

## 4. Roadmap (parches por versión, tras el primer build completo)

En orden de valor/riesgo. Cada uno debe verificarse contra el tag concreto:

1. **Tema nativo en el binario**: registrar la paleta en el `ChromeColorId`
   mixer (`chrome/browser/ui/color/`) para que dark mode sea nativo,
   sin depender de la extensión-tema.
2. **Telemetría fuera por defecto**: UMA/métricas y crash-reporting
   desactivados en el código (hoy se mitiga con flags y `is_chrome_branded=false`).
3. **Servicios Google mínimos**: endpoints/API keys revisados (estrategia
   tipo ungoogled-chromium, con su lista de sustitución revisada por tag).
   Ojo: quitar `Widevine` o `proprietary_codecs` rompería Netflix/Spotify — no se tocan.
4. **NTP nativa**: la página de la extensión empaquetada como componente
   del navegador (arranca sin `--load-extension` y sin avisos de modo desarrollador).
5. **Package**: `.deb`/AppImage firmados + instalador con `chrome_sandbox` correcto.

## 5. Cómo medir si de verdad va más rápido

Benckmarks honestos (mismo hardware, mismo corpus de páginas):

```bash
# Arranque en frío (mediana de 5)
time INDAX_BROWSER_BIN=... launcher/indax.sh --profile=balanced --no-extensions about:blank

# Speedometer 3 / JetStream 2 / MotionMark: abrir la web de prueba
# https://browserbench.org/Speedometer3/  y comparar con el Chromium stock.
```

Objetivo verificable tras el build PGO: Indax ≥ Chromium stock en
Speedometer 3 en la misma máquina, y arranque ≥15% más rápido sin perfil previo.
