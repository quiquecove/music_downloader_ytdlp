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

## App de Android

Está en [`android/`](android/README.md): una app nativa aparte (Kotlin + Jetpack Compose) con el
mismo yt-dlp y las mismas opciones de descarga. No comparte código con la de escritorio.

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
  suele ser Opus (~160 kbps) o AAC. Con «Evitar Opus» (activado de serie) se baja el mejor audio
  en otro formato, porque muchos reproductores MP3 y coches no leen los `.opus`: en YouTube, AAC en
  `.m4a`, sin recodificar. Si la web solo da Opus, se convierte a MP3.
- **Apple Music · ALAC**: sin pérdida en `.m4a`; Apple Music, el Finder y el iPhone lo leen
  con su portada.
- **Álbum para CD · FLAC**: sin pérdida, con portada y número de pista (Apple Music no lee FLAC).
- **Coche y móvil · MP3**: VBR de máxima calidad, compatible con todo.
- **WAV**: sin comprimir y sin portada (el formato no la admite).

Convertir a un formato sin pérdida no mejora el sonido si la fuente es con pérdida.

Todas las descargas llevan portada cuadrada, título limpio (sin "(Official Video)" y
similares) y se nombran "Artista - Título". Las playlists se guardan numeradas en su carpeta.

## Otras funciones

- **Buscar sin enlace**: escribe el nombre de una canción (o varias, una por línea) y descárgala desde los resultados de YouTube Music, con artista, álbum, duración y portada. «Canciones» es el audio oficial de los discos; «Vídeos», los videoclips, directos y versiones. Usa la API interna de YouTube Music, que no está documentada; si deja de responder, busca en YouTube con yt-dlp.
- **Varios enlaces a la vez**: pégalos uno por línea (Mayús+Intro para saltar de línea) o arrástralos desde el navegador a la ventana.
- **Portapapeles**: al volver a la app, si has copiado un enlace de YouTube, SoundCloud, Bandcamp… te ofrece añadirlo, también si vuelves a copiar uno anterior (en Linux, si entre medias has copiado otra cosa). Se desactiva en el pie de la ventana.
- **Vídeo**: «Vídeo MP4 · 1080p» (H.264, se ve en cualquier sitio) y «Vídeo 4K · MKV» (máxima resolución), con subtítulos en español e inglés.
- **Carpetas Artista/Álbum**: opción para guardar como `Artista/Álbum/NN - Canción`.
- **Versión oficial**: al pegar un vídeo de YouTube busca su versión de YouTube Music ("- Topic") y te la ofrece.
- **Playlists de Spotify, Tidal y Qobuz**: pega el enlace de una playlist, álbum o canción. La app lee la lista (título, artistas, álbum, carátula), busca cada canción en YouTube Music comparando título, artista y duración, y te enseña la coincidencia antes de descargar; las no encontradas y las dudosas salen en bloques aparte, arriba de la lista. Las no encontradas se pueden buscar todas juntas entre los vídeos, o una a una con otro texto o un enlace de YouTube. Lo que quede sin resolver pasa a «pistas con error», en Descargas. El archivo lleva los metadatos y la carátula del original (la carátula en MP3, FLAC y ALAC/M4A). El audio es el de YouTube, no el de Spotify, Tidal o Qobuz. Spotify funciona sin claves con listas públicas (hasta 100 canciones, sin álbum); con un client ID/secret propio (Información › Playlists de Spotify, Tidal y Qobuz) lee listas enteras. Tidal necesita un client ID/secret gratuito de developer.tidal.com. Las playlists editoriales de Spotify y las privadas no se pueden leer. Qobuz no necesita claves: la app abre la página pública de la playlist o del álbum en una ventana y copia las canciones que se ven (50 al principio; se pueden cargar más en la página, o cerrar la ventana para seguir con esas). Los álbumes, con el enlace de www.qobuz.com. Las playlists de Qobuz guardadas se sincronizan solo a mano, porque hay que abrir esa ventana.
- **Playlists guardadas**: marca «Guardar la playlist» en la vista previa, o pega el enlace en la pestaña «Playlists». Al sincronizar se bajan solo las canciones añadidas desde la última vez, en la misma carpeta y siguiendo la numeración. Se puede hacer sola al abrir la app (activado al guardarla; se quita en cada playlist). No vuelve a bajar lo que ya tienes, lo que desmarcaste ni lo que has borrado del disco; lo que quites de Descargas sin haber terminado se vuelve a intentar. En Spotify y Tidal se bajan solas las canciones con coincidencia segura y el resto queda en «Revisar».
- **MusicBrainz**: completa álbum, fecha, artista del álbum y número de pista si encuentra la canción con seguridad.
- **Calidad de origen**: la vista previa muestra el códec y el bitrate reales y avisa si conviertes audio con pérdida a FLAC/ALAC/WAV.
- **Enlazar una carpeta ya descargada**: en «Biblioteca» › «Playlists y carpetas», abre la carpeta y pulsa «Enlazar con su playlist»; o, en la vista previa de una playlist, «Ya tengo canciones en una carpeta». La app reconoce lo que ya hay (por el historial, el id de YouTube del nombre del archivo, o el título, el artista y la duración) y deja marcadas solo las canciones que faltan. Lo nuevo va a esa misma carpeta, en su formato (MP3, FLAC o WAV) y siguiendo su numeración, y la playlist queda guardada en «Playlists».
- **Vista previa**: playlists y lotes de enlaces muestran portada, artista y duración con una casilla por canción. Lo que ya tienes descargado aparece desmarcado.
- **Pasar al móvil**: en «Biblioteca», copia playlists o discos a un USB, una tarjeta o una carpeta sincronizada (iCloud Drive, Google Drive, OneDrive, Syncthing). Por defecto se mantiene la calidad original, salvo los `.opus`, que se pasan a MP3 a 256 kbps porque muchos reproductores no los leen (se puede desactivar); para ahorrar espacio se puede convertir a AAC o MP3 a 256, 192 o 128 kbps, con etiquetas y una portada más pequeña, sin tocar la biblioteca. Lo que ya ocupa menos se copia sin convertir y nunca se sube el bitrate por encima de lo que aporta el original. Cada playlist va en su carpeta con una lista `.m3u8` que guarda el orden. La siguiente vez solo se pasa lo nuevo o lo que ha cambiado: el destino lleva un `.music-downloader.json` con lo que puso la app. Si cambias de formato, la copia anterior se sustituye; los archivos que no puso la app no se tocan, y lo que quites de la biblioteca no se borra del móvil.
- **Playlists propias y favoritas**: en «Biblioteca» › «Mis playlists». El corazón de cada canción (también en el reproductor) la guarda en Favoritas, y «Añadir a una playlist» vale para una canción, un disco o una carpeta entera. Se reordenan arrastrando. No copian archivos: si una canción se mueve o se baja en otro formato, se vuelve a encontrar por título y artista. Al pasarlas al móvil, cada canción va una sola vez, en su carpeta de siempre, y la lista `.m3u8` queda en la raíz del destino.
- **Listas para reproductores MP3** (HiFi Walker H2 y similares): el H2 solo lee las `.m3u`/`.m3u8` que están en la raíz de la tarjeta. Con esta opción de «Pasar al móvil», activada de serie, las listas de las playlists descargadas también se dejan ahí, y todas las de la raíz llevan solo rutas relativas con `\`, como las de foobar2000. Sin ella, las de la raíz usan `/` y el formato M3U extendido, mejor para un móvil.
- **Limpiar la biblioteca**: en «Biblioteca», «Limpiar» enseña las canciones repetidas (mismo título y artista, y casi la misma duración; un remix o un directo no cuentan) y las que no tienen portada. Lo que quites va a la papelera del sistema. Las portadas que faltan se pueden buscar todas juntas en YouTube Music: solo se ponen si el resultado es la misma canción. Con el lápiz de cualquier canción se corrigen título, artista, disco y portada, a mano o con los datos de YouTube Music. Cambia el archivo sin tocar el audio ni el nombre.
- **Cookies del navegador**: para contenido que pide sesión, como YouTube Music Premium.
- **Historial**: buscador de lo descargado y aviso si vuelves a bajar algo.
- **Pistas con error**: las que fallan salen aparte, arriba de «Descargas», agrupadas por playlist o álbum y con el motivo. Se reintentan o se quitan una a una o todas juntas. Al reintentar se usan las cookies del navegador elegido en ese momento. Si el enlace ya no sirve (borrado, privado, bloqueado en tu país…), «Buscar otra versión» busca la canción en YouTube Music y la descarga con el mismo número y en la misma carpeta; también puedes pegar otro enlace.
- **Cola persistente**: si cierras la app a medias, la cola se retoma al abrirla.
- **Reproductor**: pestaña «Biblioteca» con la carpeta de música por discos (etiquetas), playlists/carpetas o canciones, con buscador. Reproduce un disco o una playlist, en orden o en aleatorio, o «Aleatorio de todo» con la carpeta entera. Lo leído se guarda en la caché: la biblioteca aparece al momento y solo se abren las canciones nuevas o cambiadas, al entrar, al terminar una descarga o al volver a la ventana (el botón de recargar las relee todas). Cola de reproducción editable («Reproduciendo»): arrastrar para reordenar, quitar, «a continuación» o «al final», repetir una o todas, y se recuerda al cerrar. Mini reproductor: una ventanita sin bordes siempre encima de las demás apps, con portada, controles y progreso; se mueve arrastrándola y recuerda dónde la dejas. Ajustes de reproducción (botón de la barra o «Ajustes» en Reproduciendo): igualar el volumen entre canciones (mide la sonoridad EBU R128 de cada canción con ffmpeg la primera vez y baja las más fuertes hasta -18 LUFS), fundido suave al pausar, aviso con cada canción nueva y qué hacer al acabar la cola (parar o seguir con la biblioteca al azar). Modo pantalla completa (botón de la barra o clic en la portada; Esc para salir) con portada grande, controles y lo siguiente de la cola o la letra. Espacio pausa; las teclas multimedia del teclado y el centro de control del sistema también funcionan. Si el sistema no sabe reproducir un formato (ALAC en Windows, Opus en un macOS antiguo), se convierte a AAC en la caché la primera vez. Las descargas terminadas y el historial tienen botón «Escuchar».
- **Letras sincronizadas**: en pantalla completa, el botón de la letra la muestra siguiendo la canción; un clic en una línea salta a ese momento y, si va descompasada, se adelanta o se retrasa y se recuerda. Usa el `.lrc` que haya junto a la canción o la letra de sus etiquetas; si no, la busca en [LRCLIB](https://lrclib.net) (libre y sin claves) por título y artista, solo con la letra abierta, y la guarda para verla sin conexión.
- **Temporizador de apagado** (la luna de la barra del reproductor y de la pantalla completa): para la música en 15, 30, 45, 60 o 90 minutos, en los que tú pongas o al acabar la canción. Baja el volumen poco a poco en los últimos 15 segundos. No apaga el ordenador y se olvida al cerrar la app.
- **Atajos globales** (en «Ajustes» de Reproduciendo, desactivados de serie): pausar, siguiente, anterior, volumen y mostrar la app desde cualquier otra. De serie, Ctrl+Alt+Mayús con espacio, flechas o M; cada combinación se puede cambiar o quitar, y avisa si la tiene otra app. En Linux solo funcionan con X11, no con Wayland.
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
  search.ts            Buscar canciones por nombre: tipos y llamada al backend
  preview.ts           Modelo de la vista previa con casillas
  downloads.ts         Tipos, presets, llamadas al backend y reducer de eventos
  failures.ts          Motivo legible de los errores y agrupación por playlist
  alternatives.ts      Otra versión en YouTube Music para una pista que ya no existe
  history.ts           Historial y detección de duplicados
  playlists.ts         Playlists guardadas: qué canciones son nuevas y cuáles ya se han visto
  settings.ts          Preferencias que se recuerdan entre sesiones
  streaming.ts         Playlists de Spotify/Tidal: tipos y llamadas al backend
  library.ts           Biblioteca: tipos, agrupar por disco/carpeta y llamadas al backend
  cleanup.ts           Limpiar: qué canciones están repetidas y qué resultado es la misma canción
  transfer.ts          Pasar al móvil: calidad, carpetas de destino y llamadas al backend
  ownPlaylists.ts      Playlists propias y favoritas, sin efectos
  useOwnPlaylists.ts   Hook de las playlists propias: guardarlas y elegir a cuál se añade
  useReorder.ts        Reordenar una lista arrastrando
  useTransfer.ts       Hook de la copia al móvil: progreso, resultado y destino recordado
  player.ts            Cola de reproducción (aleatorio, repetir, reordenar), sin efectos
  lyrics.ts            Letras: leer LRC, línea que suena y ajuste de cada canción
  sleepTimer.ts        Temporizador de apagado: cuentas de tiempo y de volumen
  shortcuts.ts         Atajos globales: combinaciones, textos y ajustes guardados
  useShortcuts.ts      Hook que registra los atajos globales en el sistema
  usePlayer.ts         Hook del reproductor: <audio>, teclado y Media Session
src-tauri/src/
  download.rs          Lanza yt-dlp, parsea su progreso y lo envía por un Channel
  resolve.rs           Detecta si una URL es canción o playlist (yt-dlp --flat-playlist -J)
  search.rs            Busca canciones por nombre en YouTube Music (o en YouTube con yt-dlp si falla)
  streaming.rs         Lee playlists, álbumes y canciones de Spotify (API o página pública) y Tidal (API)
  qobuz.rs             Abre la página de Qobuz en una ventana y copia su lista (qobuz_reader.js)
  matcher.rs           Busca cada canción de Spotify/Tidal en YouTube Music y valora las candidatas
  transfer.rs          Copia o convierte (ffmpeg + lofty) playlists y discos a un USB o carpeta
  cover.rs             Pone la carátula original con ffmpeg, sin recodificar
  tags.rs              Edita etiquetas y portada (lofty), busca las que faltan y manda archivos a la papelera
  updater.rs           Actualiza yt-dlp en la carpeta de datos de la app
  loudness.rs          Mide la sonoridad (EBU R128) para igualar el volumen, con caché
  lyrics.rs            Busca la letra: .lrc, etiquetas o LRCLIB, con caché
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
