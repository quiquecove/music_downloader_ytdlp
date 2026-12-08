import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";

const SUPPORTED_SITES = "https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md";

/** Calidad real que da cada web. Ver README: lo que no se puede mejorar convirtiendo. */
const SOURCES: { site: string; quality: string; notes: string }[] = [
  {
    site: "YouTube",
    quality: "Opus ~130–160 kbps o AAC 128 kbps",
    notes:
      "Canciones, playlists y canales. Los vídeos «Official Video» suelen traer intros: la app te ofrece la versión de YouTube Music.",
  },
  {
    site: "YouTube Music",
    quality: "Opus ~130–160 kbps · AAC 256 kbps con Premium",
    notes:
      "Para los 256 kbps elige tu navegador en «Cookies del navegador» con la sesión de Premium iniciada. Los álbumes se guardan numerados con su nombre.",
  },
  {
    site: "SoundCloud",
    quality: "AAC 96–160 kbps · 256 kbps con Go+",
    notes:
      "Canciones, sets y perfiles de artista. Si el artista permite descargar, se baja el archivo original (a veces WAV o FLAC de verdad). Las canciones solo para Go+ necesitan tu sesión; sin ella, solo 30 s.",
  },
  {
    site: "Bandcamp",
    quality: "MP3 128 kbps",
    notes: "Es la versión de escucha. Lo que compras en FLAC se descarga desde la propia web de Bandcamp.",
  },
  {
    site: "Mixcloud, Vimeo, Twitch…",
    quality: "Según la web",
    notes: "Cualquier web compatible con yt-dlp funciona igual: pega el enlace.",
  },
];

export function InfoView({ ytdlpVersion }: { ytdlpVersion: string | null }) {
  const [appVersion, setAppVersion] = useState<string | null>(null);
  useEffect(() => {
    getVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion(null));
  }, []);
  const link = (url: string, text: string) => (
    <button type="button" className="link inline-link" onClick={() => openUrl(url)}>
      {text}
    </button>
  );

  return (
    <section className="list info">
      <article className="card">
        <h2>Webs compatibles</h2>
        <p>
          La app usa yt-dlp, así que acepta enlaces de más de mil webs, no solo YouTube. Puedes ver la lista completa en{" "}
          {link(SUPPORTED_SITES, "webs compatibles con yt-dlp")}. Tidal, Spotify, Apple Music y Amazon Music no se
          pueden descargar porque protegen el audio con DRM.
        </p>
        <table className="info-table">
          <thead>
            <tr>
              <th>Web</th>
              <th>Calidad real</th>
              <th>Detalles</th>
            </tr>
          </thead>
          <tbody>
            {SOURCES.map((s) => (
              <tr key={s.site}>
                <td>
                  <strong>{s.site}</strong>
                </td>
                <td className="nowrap">{s.quality}</td>
                <td>{s.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>

      <article className="card">
        <h2>Calidad y formatos</h2>
        <ul>
          <li>
            <strong>Convertir no añade calidad.</strong> Casi todas las webs dan audio con pérdida (Opus, AAC o MP3).
            Pasarlo a FLAC, ALAC o WAV ocupa unas 5 veces más y suena exactamente igual. La vista previa muestra el
            códec y los kbps del original y te avisa.
          </li>
          <li>
            <strong>«Máxima calidad · original»</strong> guarda el audio tal cual, sin recodificar. Es la mejor opción
            si tu reproductor lo abre.
          </li>
          <li>
            <strong>ALAC</strong> es la mejor opción para Apple Music, el Finder y el iPhone: sin pérdida y con la
            portada visible.
          </li>
          <li>
            <strong>FLAC</strong> lleva portada, pero el Finder, la Vista rápida y Apple Music no la muestran. VLC,
            IINA, Swinsian o foobar2000 sí.
          </li>
          <li>
            <strong>WAV</strong> no admite portada ni metadatos fiables.
          </li>
          <li>
            <strong>MP3</strong> va en VBR de máxima calidad y funciona en cualquier sitio, también en las radios de
            coche.
          </li>
          <li>
            <strong>Vídeo MP4</strong> (hasta 1080p) se ve en cualquier dispositivo. <strong>Vídeo 4K · MKV</strong> da
            la máxima resolución, pero QuickTime no lo abre: usa VLC o IINA.
          </li>
        </ul>
      </article>

      <article className="card">
        <h2>Consejos</h2>
        <ul>
          <li>
            <strong>Contenido de pago o de suscriptores</strong> (YouTube Music Premium, SoundCloud Go+, vídeos con
            edad): elige tu navegador en «Cookies del navegador» con la sesión iniciada. En Mac, Safari pide «Acceso
            total al disco» y Chrome, Edge o Brave piden permiso del llavero la primera vez.
          </li>
          <li>
            <strong>Varios enlaces:</strong> pégalos uno por línea (Mayús+Intro salta de línea) o arrástralos desde el
            navegador. Si copias un enlace, la app te lo ofrece al volver a ella.
          </li>
          <li>
            <strong>Playlists:</strong> la vista previa te deja elegir canciones. Las que ya tienes descargadas aparecen
            desmarcadas.
          </li>
          <li>
            <strong>Metadatos:</strong> título, artista, portada cuadrada y número de pista se guardan en el archivo.
            Con MusicBrainz activado también se guardan el álbum y la fecha, pero solo si la coincidencia es clara.
          </li>
          <li>
            <strong>Si algo deja de funcionar</strong> con YouTube, pulsa «Buscar actualizaciones» abajo. Las webs cambian
            a menudo y yt-dlp se actualiza casi cada semana.
          </li>
        </ul>
      </article>

      <p className="meta">
        Music Downloader {appVersion ?? ""} · yt-dlp {ytdlpVersion ?? "…"} · Usa yt-dlp, ffmpeg y la base de datos libre
        MusicBrainz.
      </p>
    </section>
  );
}
