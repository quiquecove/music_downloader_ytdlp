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

Para generar el instalador: `npm run tauri build`.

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

- **Cookies del navegador**: para contenido que pide sesión, como YouTube Music Premium.
- **Historial**: buscador de lo descargado y aviso si vuelves a bajar algo.
- **Cola persistente**: si cierras la app a medias, la cola se retoma al abrirla.
- **Actualizar yt-dlp** desde el pie de la ventana, sin reinstalar la app.

## Estructura

```
src/                   Frontend React
  App.tsx              Interfaz
  downloads.ts         Tipos, presets, llamadas al backend y reducer de eventos
  history.ts           Historial y detección de duplicados
  settings.ts          Preferencias que se recuerdan entre sesiones
src-tauri/src/
  download.rs          Lanza yt-dlp, parsea su progreso y lo envía por un Channel
  resolve.rs           Detecta si una URL es canción o playlist (yt-dlp --flat-playlist -J)
  updater.rs           Actualiza yt-dlp en la carpeta de datos de la app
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
