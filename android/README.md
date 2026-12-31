# Music Downloader para Android

App nativa (Kotlin + Jetpack Compose) para buscar, descargar y escuchar música en el móvil.
Android 10 o superior.

## Qué hace

- **Buscar** por nombre en YouTube Music (canciones o vídeos), o pegar uno o varios enlaces de
  [las webs que entiende yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md).
  También sale en el menú «Compartir» de YouTube, SoundCloud o el navegador.
- **Playlists y discos**: se eligen las canciones y se guardan numeradas en su carpeta.
- **Descargas en segundo plano**, de dos en dos, con aviso, reintentos y la cola guardada. De serie,
  solo por Wi‑Fi. Android 15 limita el segundo plano a 6 horas al día; al abrir la app, sigue.
- **Formatos**: original en AAC (de serie), original en la mejor calidad (en YouTube, Opus) o MP3.
  Con portada cuadrada, artista y título limpios, igual que en el escritorio.
- **Biblioteca** por canciones, discos y carpetas. Las canciones van a `Música/Music Downloader`, así
  que se ven desde cualquier otro reproductor y no se pierden al desinstalar la app.
- **Reproductor** en segundo plano, con cola, aleatorio, repetir y controles en la pantalla de bloqueo.
- **yt-dlp se actualiza solo** antes del primer uso y luego cada tres días.

Aún no están, y en el escritorio sí: las listas de Spotify, Tidal y Qobuz, sincronizar playlists,
letras, playlists propias y editar etiquetas.

## Compilar

Con Android Studio, abre la carpeta `android/`. O desde la terminal, con JDK 17 o superior y el SDK:

```bash
./gradlew installDebug              # instala en el móvil conectado
./gradlew testDebugUnitTest         # tests sin móvil
./gradlew connectedDebugAndroidTest # descargas de verdad, en un móvil o emulador
```

Sale un APK por arquitectura; en casi cualquier móvil actual, el bueno es `arm64-v8a`.

## Firma

Android solo instala una versión encima de otra si las dos tienen la misma firma. La clave no está en
el repositorio. Se crea una vez y se guarda en los secretos de GitHub `ANDROID_KEYSTORE_BASE64` y
`ANDROID_KEYSTORE_PASSWORD`:

```bash
keytool -genkeypair -keystore android.jks -alias music-downloader -keyalg RSA -keysize 4096 -validity 10000
base64 -i android.jks   # el valor de ANDROID_KEYSTORE_BASE64
```

Sin esos secretos, el APK de GitHub sale con una firma de depuración distinta cada vez.

## Añadir otra fuente de descarga

1. Implementa `DownloadSource` (`source/DownloadSource.kt`): qué enlaces entiende, cómo se leen y cómo
   se bajan.
2. Añádela en `App.sources`, antes de `YtDlpSource`, que acepta cualquier enlace.

La cola, la biblioteca y las pantallas no cambian.

## yt-dlp dentro de Android

La librería [youtubedl-android](https://github.com/JunkFood02/youtubedl-android) lleva Python, ffmpeg
y QuickJS (que yt-dlp necesita para YouTube). Se ejecutan como procesos, y Android solo lo permite
desde la carpeta de librerías nativas: por eso `useLegacyPackaging = true`.
