# Music Downloader

App de escritorio multiplataforma (Windows, macOS y Linux) para descargar música con
[yt-dlp](https://github.com/yt-dlp/yt-dlp) sin usar la terminal.

Stack: [Tauri 2](https://v2.tauri.app) + React + TypeScript. La app lleva dentro, como
*sidecars*, los binarios que necesita:

| Binario | Para qué |
| --- | --- |
| `yt-dlp` | Descarga desde YouTube, SoundCloud y [cientos de webs más](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) |
| `ffmpeg` / `ffprobe` | Extraer y convertir el audio (FLAC, WAV, MP3), incrustar metadatos |
| `deno` | Runtime de JavaScript que yt-dlp necesita para YouTube |

## Requisitos

- Node.js 22.12 o superior (Vite 8 no funciona con versiones anteriores)
- Rust estable (`rustup`)
- Las [dependencias de sistema de Tauri](https://v2.tauri.app/start/prerequisites/) para tu SO
  (en Windows, WebView2 y las Build Tools de Visual Studio; en macOS, Xcode Command Line Tools)

## Puesta en marcha

```bash
npm install
npm run sidecars      # descarga yt-dlp, ffmpeg, ffprobe y deno a src-tauri/binaries/
npm run tauri dev     # arranca la app en modo desarrollo
```

`npm run sidecars` detecta tu plataforma con `rustc -vV`. Para otra plataforma pásale el
target (`npm run sidecars -- aarch64-apple-darwin`), y para actualizar los binarios usa
`--force`. Si ya tienes ffmpeg instalado, puedes reutilizarlo con
`FFMPEG_DIR=/ruta/a/ffmpeg npm run sidecars`.

Por defecto se descargan builds completas de ffmpeg (~180 MB cada binario). Los
instaladores usan en cambio un ffmpeg mínimo, con solo lo que necesita la app (audio y
portadas), que ocupa unos 5 MB. Para usarlo también en desarrollo:

```bash
scripts/build-ffmpeg.sh <target-triple> ffmpeg-min   # requiere nasm y un compilador de C
FFMPEG_DIR=ffmpeg-min npm run sidecars -- --force
```

Para generar el instalador en tu equipo: `npm run tauri build`.

## Instaladores automáticos

GitHub Actions (`.github/workflows/build.yml`) compila la app en macOS (Apple Silicon e
Intel), Windows y Linux en cada PR y en `main`, y deja los instaladores como artefactos del
run durante 14 días.

Para publicar una versión:

1. Sube la versión en `src-tauri/tauri.conf.json` y `package.json` (p. ej. `0.2.0`).
2. Crea y sube la etiqueta: `git tag v0.2.0 && git push origin v0.2.0`.
3. Cuando termine el workflow, en GitHub › Releases aparece un borrador con el `.dmg`, el
   `.exe`/`.msi`, el `.AppImage` y el `.deb`. Revísalo y pulsa «Publish».

La app no está firmada con un certificado de Apple ni de Microsoft, así que la primera vez:

- **macOS**: clic derecho sobre la app › Abrir (o `xattr -dr com.apple.quarantine "/Applications/Music Downloader.app"`).
- **Windows**: en el aviso de SmartScreen, «Más información» › «Ejecutar de todas formas».

## Presets de formato

- **Máxima calidad · original**: el mejor audio que da la web, sin recodificar. En YouTube
  suele ser Opus (~160 kbps) o AAC.
- **Apple Music · ALAC**: sin pérdida en `.m4a`; Apple Music, el Finder y el iPhone lo leen
  con su portada.
- **Álbum para CD · FLAC**: sin pérdida, con portada y número de pista (Apple Music no lee FLAC).
- **Coche y móvil · MP3**: VBR de máxima calidad, compatible con todo.
- **WAV**: sin comprimir y sin portada (el formato no la admite).

Convertir a un formato sin pérdida no mejora el sonido si la fuente es con pérdida.

Todas las descargas llevan portada cuadrada, título limpio (sin "(Official Video)" y
similares) y se nombran "Artista - Título". Las playlists se guardan numeradas en su carpeta.

## Otras funciones

- **Varios enlaces a la vez**: pégalos uno por línea (Mayús+Intro para saltar de línea) o arrástralos desde el navegador a la ventana.
- **Portapapeles**: al volver a la app, si has copiado un enlace de YouTube, SoundCloud, Bandcamp… te ofrece añadirlo. Se desactiva en el pie de la ventana.
- **Vídeo**: «Vídeo MP4 · 1080p» (H.264, se ve en cualquier sitio) y «Vídeo 4K · MKV» (máxima resolución), con subtítulos en español e inglés.
- **Carpetas Artista/Álbum**: opción para guardar como `Artista/Álbum/NN - Canción`.
- **Versión oficial**: al pegar un vídeo de YouTube busca su versión de YouTube Music ("- Topic") y te la ofrece.
- **Playlists de Spotify y Tidal**: pega el enlace de una playlist, álbum o canción. La app lee la lista (título, artistas, álbum, carátula), busca cada canción en YouTube Music comparando título, artista y duración, y te enseña la coincidencia antes de descargar; las dudosas salen desmarcadas y puedes elegir otra o pegar un enlace de YouTube. El archivo lleva los metadatos y la carátula del original (la carátula en MP3, FLAC y ALAC/M4A). El audio es el de YouTube, no el de Spotify o Tidal. Spotify funciona sin claves con listas públicas (hasta 100 canciones, sin álbum); con un client ID/secret propio (Información › Playlists de Spotify y Tidal) lee listas enteras. Tidal necesita un client ID/secret gratuito de developer.tidal.com. Las playlists editoriales de Spotify y las privadas no se pueden leer.
- **MusicBrainz**: completa álbum, fecha, artista del álbum y número de pista si encuentra la canción con seguridad.
- **Calidad de origen**: la vista previa muestra el códec y el bitrate reales y avisa si conviertes audio con pérdida a FLAC/ALAC/WAV.
- **Vista previa**: playlists y lotes de enlaces muestran portada, artista y duración con una casilla por canción. Lo que ya tienes descargado aparece desmarcado.
- **Pasar al móvil**: en «Biblioteca», copia playlists o discos a un USB, una tarjeta o una carpeta sincronizada (iCloud Drive, Google Drive, OneDrive, Syncthing). Por defecto se mantiene la calidad original; para ahorrar espacio se puede convertir a AAC o MP3 a 256, 192 o 128 kbps, con etiquetas y una portada más pequeña, sin tocar la biblioteca. Lo que ya ocupa menos se copia sin convertir y nunca se sube el bitrate por encima de lo que aporta el original. Cada playlist va en su carpeta con una lista `.m3u8` que guarda el orden. La siguiente vez solo se pasa lo nuevo o lo que ha cambiado: el destino lleva un `.music-downloader.json` con lo que puso la app. Si cambias de formato, la copia anterior se sustituye; los archivos que no puso la app no se tocan, y lo que quites de la biblioteca no se borra del móvil.
- **Cookies del navegador**: para contenido que pide sesión, como YouTube Music Premium.
- **Historial**: buscador de lo descargado y aviso si vuelves a bajar algo.
- **Cola persistente**: si cierras la app a medias, la cola se retoma al abrirla.
- **Reproductor**: pestaña «Biblioteca» con la carpeta de música por discos (etiquetas), playlists/carpetas o canciones, con buscador. Reproduce un disco o una playlist, en orden o en aleatorio, o «Aleatorio de todo» con la carpeta entera. Cola de reproducción editable («Reproduciendo»): arrastrar para reordenar, quitar, «a continuación» o «al final», repetir una o todas, y se recuerda al cerrar. Modo pantalla completa (botón de la barra o clic en la portada; Esc para salir) con portada grande, controles y lo siguiente de la cola. Espacio pausa; las teclas multimedia del teclado y el centro de control del sistema también funcionan. Si el sistema no sabe reproducir un formato (ALAC en Windows, Opus en un macOS antiguo), se convierte a AAC en la caché la primera vez. Las descargas terminadas y el historial tienen botón «Escuchar».
- **Actualizar yt-dlp** desde el pie de la ventana, sin reinstalar la app.

## Actualizaciones automáticas

La app comprueba al abrirse (y con «Buscar actualizaciones») si hay una release nueva en GitHub y ofrece «Actualizar y reiniciar».

Para publicar una versión:

1. Sube la versión en `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json`.
2. Crea y sube una etiqueta: `git tag v0.3.0 && git push origin v0.3.0`.
3. GitHub Actions compila en los tres sistemas, firma los paquetes y publica la release con `latest.json`.

La firma usa la clave de `~/.tauri/music-downloader.key` (en el Mac de Quique). En GitHub › Settings › Secrets and variables › Actions tienen que existir los secretos `TAURI_SIGNING_PRIVATE_KEY` (el contenido de esa clave) y `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (vacío). Si se pierde la clave, las apps instaladas ya no aceptarán actualizaciones.

## Estructura

```
src/                   Frontend React
  App.tsx              Interfaz y lógica de la cola
  components/          Vista previa, cola, historial y miniaturas
  links.ts             Extraer enlaces de texto pegado, arrastrado o copiado
  preview.ts           Modelo de la vista previa con casillas
  downloads.ts         Tipos, presets, llamadas al backend y reducer de eventos
  history.ts           Historial y detección de duplicados
  settings.ts          Preferencias que se recuerdan entre sesiones
  streaming.ts         Playlists de Spotify/Tidal: tipos y llamadas al backend
  library.ts           Biblioteca: tipos, agrupar por disco/carpeta y llamadas al backend
  transfer.ts          Pasar al móvil: calidad, carpetas de destino y llamadas al backend
  useTransfer.ts       Hook de la copia al móvil: progreso, resultado y destino recordado
  player.ts            Cola de reproducción (aleatorio, repetir, reordenar), sin efectos
  usePlayer.ts         Hook del reproductor: <audio>, teclado y Media Session
src-tauri/src/
  download.rs          Lanza yt-dlp, parsea su progreso y lo envía por un Channel
  resolve.rs           Detecta si una URL es canción o playlist (yt-dlp --flat-playlist -J)
  streaming.rs         Lee playlists, álbumes y canciones de Spotify (API o página pública) y Tidal (API)
  matcher.rs           Busca cada canción de Spotify/Tidal en YouTube Music y valora las candidatas
  transfer.rs          Copia o convierte (ffmpeg + lofty) playlists y discos a un USB o carpeta
  cover.rs             Pone la carátula original con ffmpeg, sin recodificar
  updater.rs           Actualiza yt-dlp en la carpeta de datos de la app
  library.rs           Lee la biblioteca (lofty), sirve portadas (cover://) y convierte lo que el WebView no reproduce
scripts/
  fetch-sidecars.mjs   Descarga los binarios por plataforma
```

## Hoja de ruta

1. ✅ Prototipo: una URL, barra de progreso real, cancelar
2. ✅ Cola de descargas (paralelo configurable, reintentar, cancelar) y playlists numeradas en su carpeta
3. ✅ Presets, ALAC, títulos limpios, historial, cookies, notificaciones y actualizar yt-dlp
4. Instaladores para macOS, Windows y Linux con GitHub Actions y actualización automática de yt-dlp
5. (Opcional) Vídeo: MP4 y 4K con subtítulos

Úsala solo con contenido que tengas derecho a descargar.
