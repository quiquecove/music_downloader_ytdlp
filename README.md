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

## Formatos de audio

- **Original (máxima calidad)**: guarda el mejor audio que ofrece la web sin recodificar.
  En YouTube suele ser Opus (~160 kbps) o AAC.
- **FLAC / WAV**: conversión sin pérdida *respecto al original*. Útil por compatibilidad,
  pero no mejora el sonido si la fuente es con pérdida.
- **MP3**: VBR de máxima calidad, para reproductores antiguos.

## Estructura

```
src/                   Frontend React
  App.tsx              Interfaz
  downloads.ts         Tipos, llamadas al backend y reducer de eventos
src-tauri/src/
  download.rs          Lanza yt-dlp, parsea su progreso y lo envía por un Channel
  resolve.rs           Detecta si una URL es canción o playlist (yt-dlp --flat-playlist -J)
scripts/
  fetch-sidecars.mjs   Descarga los binarios por plataforma
```

## Hoja de ruta

1. ✅ Prototipo: una URL, barra de progreso real, cancelar
2. ✅ Cola de descargas (paralelo configurable, reintentar, cancelar) y playlists numeradas en su carpeta
3. Presets (MP3 simple, CD), carátula incrustada, cookies de navegador
4. Instaladores para macOS, Windows y Linux con GitHub Actions y actualización automática de yt-dlp
5. (Opcional) Vídeo: MP4 y 4K con subtítulos

Úsala solo con contenido que tengas derecho a descargar.
