//! Lanza yt-dlp como sidecar y traduce su salida a eventos que entiende el frontend.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_shell::ShellExt;
use tauri_plugin_shell::process::{Command, CommandChild, CommandEvent};

use crate::cover;
use crate::musicbrainz::{self, Tags};

/// Prefijos que inyectamos en las plantillas de yt-dlp para reconocer nuestras líneas.
const PROGRESS: &str = "MDL_PROGRESS|";
const POSTPROCESS: &str = "MDL_POST|";
const TITLE: &str = "MDL_TITLE|";
const DONE: &str = "MDL_DONE|";

/// Descargas en curso, por id asignado en el frontend. Sirve para poder cancelarlas.
#[derive(Default)]
pub struct Downloads {
    children: Mutex<HashMap<u32, CommandChild>>,
    /// Descargas que aún buscan metadatos (todavía sin proceso de yt-dlp).
    pending: Mutex<HashSet<u32>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioFormat {
    /// El mejor audio disponible, sin recodificar (normalmente Opus o AAC).
    Best,
    /// Como `Best`, pero sin Opus, que muchos reproductores MP3 no leen: el mejor audio en otro
    /// códec (en YouTube, AAC) y, si la web solo da Opus, convertido a MP3.
    Compatible,
    Mp3,
    Flac,
    /// Apple Lossless (.m4a): sin pérdida y con portada visible en Apple Music, Finder e iPhone.
    Alac,
    Wav,
    /// Vídeo H.264 + AAC hasta 1080p en MP4: se ve en cualquier sitio (QuickTime, iPhone, TV).
    Mp4,
    /// La máxima resolución (4K, VP9/AV1) en MKV, con subtítulos.
    #[serde(rename = "video4k")]
    Video4k,
}

impl AudioFormat {
    fn as_arg(self) -> &'static str {
        match self {
            AudioFormat::Best => "best",
            // Reglas por extensión: YouTube da el Opus en .webm.
            AudioFormat::Compatible => "webm>mp3/opus>mp3/best",
            AudioFormat::Mp3 => "mp3",
            AudioFormat::Flac => "flac",
            AudioFormat::Alac => "alac",
            AudioFormat::Wav => "wav",
            AudioFormat::Mp4 => "mp4",
            AudioFormat::Video4k => "mkv",
        }
    }

    fn is_video(self) -> bool {
        matches!(self, AudioFormat::Mp4 | AudioFormat::Video4k)
    }

    /// Selector de formatos de yt-dlp.
    fn selector(self) -> &'static str {
        match self {
            // H.264 + AAC si existe; si no, lo mejor hasta 1080p (ffmpeg lo mete en MP4 igualmente).
            AudioFormat::Mp4 => {
                "bv*[height<=1080][vcodec^=avc1]+ba[acodec^=mp4a]/bv*[height<=1080]+ba/b[height<=1080]/b"
            }
            AudioFormat::Video4k => "bv*+ba/b",
            // Tampoco Dolby, que se lee en menos sitios aún. "?" = vale si no se sabe el códec.
            AudioFormat::Compatible => {
                "bestaudio[acodec!*=?opus][acodec!^=?ec-3][acodec!^=?ac-3]/bestaudio/best"
            }
            _ => "bestaudio/best",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum DownloadEvent {
    #[serde(rename_all = "camelCase")]
    Title {
        title: String,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        percent: Option<f64>,
        downloaded_bytes: Option<f64>,
        total_bytes: Option<f64>,
        speed: Option<f64>,
        eta: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    Processing {
        step: String,
    },
    #[serde(rename_all = "camelCase")]
    Finished {
        path: String,
    },
    #[serde(rename_all = "camelCase")]
    Failed {
        message: String,
    },
    Cancelled,
}

/// Carpeta en la que Tauri deja los sidecars (junto al ejecutable, sin el sufijo del target).
fn sidecar_dir() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    exe.parent()
        .map(PathBuf::from)
        .ok_or_else(|| "No se pudo localizar la carpeta del ejecutable".into())
}

pub(crate) fn sidecar_path(name: &str) -> Result<PathBuf, String> {
    let file = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    Ok(sidecar_dir()?.join(file))
}

/// yt-dlp actualizado por el usuario desde la app (ver `updater.rs`). Vive en la carpeta de
/// datos de la app porque la del ejecutable puede no ser escribible.
pub fn updated_ytdlp_path(app: &AppHandle) -> Result<PathBuf, String> {
    let file = if cfg!(windows) {
        "yt-dlp.exe"
    } else {
        "yt-dlp"
    };
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("bin")
        .join(file))
}

/// Comando para lanzar yt-dlp: el actualizado si existe, si no el que viaja con la app.
pub fn ytdlp(app: &AppHandle) -> Result<Command, String> {
    let updated = updated_ytdlp_path(app)?;
    let command = if updated.is_file() {
        app.shell().command(updated)
    } else {
        app.shell().sidecar("yt-dlp").map_err(|e| e.to_string())?
    };
    Ok(command
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1"))
}

/// Navegadores de los que yt-dlp sabe leer cookies.
const BROWSERS: &[&str] = &[
    "brave", "chrome", "chromium", "edge", "firefox", "opera", "safari", "vivaldi", "whale",
];

/// `--cookies-from-browser`, para contenido que pide sesión (p. ej. YouTube Music Premium).
pub fn cookies_args(browser: Option<&str>) -> Result<Vec<String>, String> {
    match browser.map(str::trim).filter(|b| !b.is_empty()) {
        None => Ok(vec![]),
        Some(b) if BROWSERS.contains(&b) => Ok(vec!["--cookies-from-browser".into(), b.into()]),
        Some(b) => Err(format!("Navegador no compatible: {b}")),
    }
}

/// Argumentos para que yt-dlp use el Deno que viaja con la app (necesario para YouTube).
pub fn js_runtime_args() -> Result<Vec<String>, String> {
    let deno = sidecar_path("deno")?;
    Ok(vec![
        "--js-runtimes".into(),
        format!("deno:{}", deno.to_string_lossy()),
    ])
}

/// Quita los caracteres que no valen en nombres de carpeta en Windows, macOS o Linux.
pub fn sanitize_folder(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.').trim();
    if trimmed.is_empty() {
        "Playlist".into()
    } else {
        trimmed.chars().take(120).collect()
    }
}

/// Dónde y con qué nombre guardar. Las canciones de una playlist van numeradas en su carpeta.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub output_dir: String,
    pub subfolder: Option<String>,
    pub index: Option<u32>,
    /// Si la playlist es un álbum, las canciones se nombran solo "NN - Título".
    #[serde(default)]
    pub album: bool,
    /// Ordenar en carpetas "Artista/Álbum/NN - Título" en vez de usar la carpeta de la playlist.
    #[serde(default)]
    pub organize: bool,
}

/// Artista principal para la carpeta: el del álbum o el primero de la lista, no "A, B, C".
const MAIN_ARTIST: &str = "%(album_artist,artists.0,artist,creator,uploader|Desconocido)s";
/// Las canciones sin álbum van juntas en una carpeta, para no dejar archivos sueltos junto a los álbumes.
const NO_ALBUM: &str = "Canciones sueltas";

impl Target {
    fn dir(&self) -> PathBuf {
        let mut dir = PathBuf::from(&self.output_dir);
        if self.organize {
            return dir;
        }
        if let Some(sub) = self.subfolder.as_deref().filter(|s| !s.trim().is_empty()) {
            dir.push(sanitize_folder(sub));
        }
        dir
    }

    fn template(&self) -> String {
        const ARTIST: &str = "%(artist,creator,uploader|Desconocido)s";
        if self.organize {
            return format!(
                "{MAIN_ARTIST}/%(album|{NO_ALBUM})s/%(track_number&{{:0>2}} - |)s%(title)s.%(ext)s"
            );
        }
        match self.index {
            Some(i) if self.album => format!("{i:02} - %(title)s.%(ext)s"),
            Some(i) => format!("{i:02} - {ARTIST} - %(title)s.%(ext)s"),
            None => format!("{ARTIST} - %(title)s.%(ext)s"),
        }
    }
}

/// Coletillas que se quitan del título: "(Official Music Video)", "[Lyrics]", "(Visualizer)"…
pub const TITLE_NOISE: &str = r"(?i)\s*[\(\[](?:official\s+)?(?:music\s+)?(?:video|audio|visuali[sz]er|lyrics?|lyric\s+video|letra|videoclip|video\s+oficial|audio\s+oficial|clip\s+oficial|hd|hq|4k)(?:\s+remaster(?:ed)?)?(?:\s+oficial)?[\)\]]";

/// Marca que se antepone al título cuando ya hay artista, para que no se vuelva a partir.
const HAS_ARTIST: &str = "MDL_HAS_ARTIST";

/// Limpia los metadatos antes de guardarlos y de usarlos en el nombre del archivo.
/// yt-dlp aplica estas acciones en el orden en que se pasan.
fn metadata_cleanup_args() -> Vec<String> {
    vec![
        // Canales automáticos de YouTube Music ("Artista - Topic") y de VEVO.
        "--replace-in-metadata".into(),
        "uploader,channel,artist,creator".into(),
        r"\s*(?:- Topic|VEVO)$".into(),
        String::new(),
        // Coletillas del título.
        "--replace-in-metadata".into(),
        "title,track".into(),
        TITLE_NOISE.into(),
        String::new(),
        // "Artista - Canción" en el título: solo si la web no da el artista por separado
        // (en YouTube Music sí lo da, y un título como "Canción - Remastered" no debe partirse).
        "--parse-metadata".into(),
        format!(
            "%(artist&{HAS_ARTIST}|)s%(title)s:^(?!{HAS_ARTIST})(?P<artist>.+?) - (?P<title>.+)$"
        ),
    ]
}

fn build_args(
    url: &str,
    format: AudioFormat,
    target: &Target,
    cookies_browser: Option<&str>,
    tags: Option<&Tags>,
) -> Result<Vec<String>, String> {
    let ffmpeg_dir = sidecar_dir()?;

    let mut args: Vec<String> = vec![
        // Salida legible línea a línea, aunque --print active el modo silencioso.
        "--newline".into(),
        "--progress".into(),
        "--no-simulate".into(),
        "--no-playlist".into(),
        "--no-mtime".into(),
        // Binarios que viajan con la app.
        "--ffmpeg-location".into(),
        ffmpeg_dir.to_string_lossy().into_owned(),
        "-f".into(),
        format.selector().into(),
        "--embed-metadata".into(),
        // Destino.
        "-P".into(),
        target.dir().to_string_lossy().into_owned(),
        "-o".into(),
        target.template(),
        // Plantillas para que el backend pueda parsear el progreso.
        "--progress-template".into(),
        format!(
            "download:{PROGRESS}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|\
             %(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s"
        ),
        "--progress-template".into(),
        format!("postprocess:{POSTPROCESS}%(progress.postprocessor)s"),
        "--print".into(),
        format!("before_dl:{TITLE}%(title)s"),
        "--print".into(),
        format!("after_move:{DONE}%(filepath)s"),
    ];

    args.extend(js_runtime_args()?);
    args.extend(cookies_args(cookies_browser)?);
    args.extend(metadata_cleanup_args());

    // El texto de la descripción de YouTube (créditos, "Auto-generated by YouTube"…) ensucia
    // el campo comentario de los reproductores: lo dejamos vacío.
    for field in ["meta_comment", "meta_description", "meta_synopsis"] {
        args.extend(["--parse-metadata".into(), format!(":(?P<{field}>)")]);
    }

    // Número de pista dentro del archivo, para que los reproductores ordenen bien los álbumes.
    // Al organizar una playlist que no es un álbum, la posición no es el número de pista.
    if let Some(i) = target.index.filter(|_| target.album || !target.organize) {
        args.extend([
            "--parse-metadata".into(),
            format!("%(mdl_track|{i})s:%(track_number)s"),
        ]);
    }

    // Metadatos de MusicBrainz: van después de la limpieza para tener la última palabra.
    // En una playlist de álbum mandan el álbum y la numeración de la playlist.
    if let Some(tags) = tags {
        let tags = if target.album && target.index.is_some() {
            Tags {
                album: None,
                track: None,
                ..tags.clone()
            }
        } else {
            tags.clone()
        };
        args.extend(musicbrainz::args(&tags));
    }

    // Al organizar por álbum, una playlist de álbum sin el campo "album" (fuera de YouTube Music)
    // toma el nombre de la playlist. El texto es una plantilla: se neutralizan "%" y ":".
    if target.organize && target.album {
        if let Some(name) = target.subfolder.as_deref().map(sanitize_folder) {
            let literal = name.replace('%', "％").replace(':', "꞉");
            args.extend([
                "--parse-metadata".into(),
                format!("%(album|{literal})s:%(album)s"),
            ]);
        }
    }

    if format.is_video() {
        // Vídeo: se une el mejor vídeo y audio en el contenedor pedido, con subtítulos en español
        // e inglés (los automáticos no, que suelen ser malos), capítulos y miniatura (sin recortar).
        args.extend(
            [
                "--merge-output-format",
                format.as_arg(),
                "--remux-video",
                format.as_arg(),
                "--embed-subs",
                "--sub-langs",
                "es.*,en.*,-live_chat",
                "--embed-chapters",
                "--embed-thumbnail",
                "--convert-thumbnails",
                "jpg",
            ]
            .map(String::from),
        );
    } else {
        // Audio: mejor audio disponible y extracción al formato pedido.
        args.extend(["-x".into(), "--audio-format".into(), format.as_arg().into()]);
    }

    // Portada: la miniatura se recorta en cuadrado (las de YouTube son 16:9) y se incrusta.
    // Se convierte a PNG porque yt-dlp no reprocesa una miniatura que ya está en el formato
    // de destino, y así el recorte se aplica siempre. WAV no admite portada.
    if !format.is_video() && format != AudioFormat::Wav {
        args.extend([
            "--embed-thumbnail".into(),
            "--convert-thumbnails".into(),
            "png".into(),
            "--postprocessor-args".into(),
            r#"ThumbnailsConvertor+FFmpeg_o:-vf "crop=min(iw\,ih):min(iw\,ih)""#.into(),
        ]);
    }

    if format == AudioFormat::Alac {
        // yt-dlp no pasa el códec a ffmpeg y acabaría guardando AAC en el .m4a.
        args.extend([
            "--postprocessor-args".into(),
            "ExtractAudio:-c:a alac".into(),
        ]);
    }

    if matches!(format, AudioFormat::Mp3 | AudioFormat::Compatible) {
        // VBR de máxima calidad. En "best" no se recodifica y en FLAC/WAV no aplica.
        // En "compatible" solo cuenta cuando hay que pasar de Opus a MP3.
        args.extend(["--audio-quality".into(), "0".into()]);
    }

    args.push("--".into());
    args.push(url.into());
    Ok(args)
}

fn num(value: &str) -> Option<f64> {
    value.trim().parse::<f64>().ok()
}

/// Interpreta una línea de stdout de yt-dlp. Devuelve None si no es una de las nuestras.
pub fn parse_line(line: &str) -> Option<DownloadEvent> {
    let line = line.trim_end_matches(['\r', '\n']);
    if let Some(rest) = line.strip_prefix(PROGRESS) {
        let parts: Vec<&str> = rest.split('|').collect();
        if parts.len() < 5 {
            return None;
        }
        let downloaded = num(parts[0]);
        let total = num(parts[1]).or_else(|| num(parts[2]));
        let percent = match (downloaded, total) {
            (Some(d), Some(t)) if t > 0.0 => Some((d / t * 100.0).clamp(0.0, 100.0)),
            _ => None,
        };
        return Some(DownloadEvent::Progress {
            percent,
            downloaded_bytes: downloaded,
            total_bytes: total,
            speed: num(parts[3]),
            eta: num(parts[4]),
        });
    }
    if let Some(step) = line.strip_prefix(POSTPROCESS) {
        return Some(DownloadEvent::Processing {
            step: step.to_string(),
        });
    }
    if let Some(title) = line.strip_prefix(TITLE) {
        return Some(DownloadEvent::Title {
            title: title.to_string(),
        });
    }
    if let Some(path) = line.strip_prefix(DONE) {
        return Some(DownloadEvent::Finished {
            path: path.to_string(),
        });
    }
    None
}

#[tauri::command]
pub fn default_output_dir(app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .audio_dir()
        .or_else(|_| app.path().download_dir())
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn start_download(
    app: AppHandle,
    downloads: State<'_, Downloads>,
    id: u32,
    url: String,
    format: AudioFormat,
    target: Target,
    cookies_browser: Option<String>,
    lookup: Option<musicbrainz::Query>,
    tags: Option<Tags>,
    cover: Option<String>,
    on_event: Channel<DownloadEvent>,
) -> Result<(), String> {
    let url = url.trim().to_string();
    if url.is_empty() {
        return Err("La URL está vacía".into());
    }

    // Metadatos de Spotify/Tidal (si los hay) y, para lo que falte, MusicBrainz.
    let found = match lookup {
        Some(query) => {
            downloads.pending.lock().unwrap().insert(id);
            let _ = on_event.send(DownloadEvent::Processing {
                step: "Buscando en MusicBrainz".into(),
            });
            let tags = tauri::async_runtime::spawn_blocking(move || musicbrainz::lookup(&query))
                .await
                .ok()
                .flatten();
            if !downloads.pending.lock().unwrap().remove(&id) {
                // Se canceló mientras se buscaba.
                let _ = on_event.send(DownloadEvent::Cancelled);
                return Ok(());
            }
            tags
        }
        None => None,
    };
    let tags = match (tags, found) {
        (Some(given), Some(found)) => Some(given.or(found)),
        (given, found) => given.or(found),
    };
    // Carátula del original: solo en formatos de audio a los que ffmpeg sabe ponérsela.
    let cover = cover
        .filter(|c| c.starts_with("https://"))
        .filter(|_| !format.is_video() && format != AudioFormat::Wav);

    let args = build_args(
        &url,
        format,
        &target,
        cookies_browser.as_deref(),
        tags.as_ref(),
    )?;
    let (mut rx, child) = ytdlp(&app)?
        .args(args)
        .spawn()
        .map_err(|e| format!("No se pudo arrancar yt-dlp: {e}"))?;

    downloads.children.lock().unwrap().insert(id, child);

    tauri::async_runtime::spawn(async move {
        let mut last_error: Option<String> = None;
        let mut finished = false;

        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    let text = String::from_utf8_lossy(&bytes);
                    for line in text.lines() {
                        if let Some(ev) = parse_line(line) {
                            if let DownloadEvent::Finished { path } = &ev {
                                finished = true;
                                if let Some(url) = &cover {
                                    let _ = on_event.send(DownloadEvent::Processing {
                                        step: "Poniendo la carátula original".into(),
                                    });
                                    // Si falla, se queda la portada de YouTube.
                                    let _ = cover::replace(&app, path, url).await;
                                }
                            }
                            let _ = on_event.send(ev);
                        }
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    let text = String::from_utf8_lossy(&bytes);
                    for line in text.lines() {
                        if let Some(msg) = line.strip_prefix("ERROR: ") {
                            last_error = Some(msg.to_string());
                        }
                    }
                }
                CommandEvent::Error(err) => last_error = Some(err),
                CommandEvent::Terminated(status) => {
                    let was_tracked = app
                        .state::<Downloads>()
                        .children
                        .lock()
                        .unwrap()
                        .remove(&id)
                        .is_some();
                    let event = if !was_tracked {
                        // cancel_download ya lo sacó del mapa.
                        DownloadEvent::Cancelled
                    } else if status.code == Some(0) && finished {
                        break;
                    } else {
                        DownloadEvent::Failed {
                            message: last_error.take().unwrap_or_else(|| {
                                format!("yt-dlp terminó con código {:?}", status.code)
                            }),
                        }
                    };
                    let _ = on_event.send(event);
                    break;
                }
                _ => {}
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub fn cancel_download(downloads: State<'_, Downloads>, id: u32) -> Result<(), String> {
    if downloads.pending.lock().unwrap().remove(&id) {
        return Ok(()); // start_download lo verá y no arrancará yt-dlp.
    }
    if let Some(child) = downloads.children.lock().unwrap().remove(&id) {
        child.kill().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embeds_square_cover_except_for_wav() {
        let t = Target {
            output_dir: "/m".into(),
            subfolder: None,
            index: Some(4),
            ..Default::default()
        };
        let flac = build_args("u", AudioFormat::Flac, &t, None, None).unwrap();
        assert!(flac.contains(&"--embed-thumbnail".to_string()));
        assert!(flac.contains(
            &r#"ThumbnailsConvertor+FFmpeg_o:-vf "crop=min(iw\,ih):min(iw\,ih)""#.to_string()
        ));
        assert!(flac.contains(&"%(mdl_track|4)s:%(track_number)s".to_string()));
        let wav = build_args("u", AudioFormat::Wav, &t, Some("firefox"), None).unwrap();
        assert!(!wav.contains(&"--embed-thumbnail".to_string()));
        assert!(
            wav.windows(2)
                .any(|w| w == ["--cookies-from-browser", "firefox"])
        );
        assert!(build_args("u", AudioFormat::Wav, &t, Some("netscape"), None).is_err());
        let alac = build_args("u", AudioFormat::Alac, &t, None, None).unwrap();
        assert!(
            alac.windows(2)
                .any(|w| w == ["--postprocessor-args", "ExtractAudio:-c:a alac"])
        );
        // La URL siempre va al final, tras "--".
        assert_eq!(&wav[wav.len() - 2..], ["--", "u"]);
    }

    #[test]
    fn video_merges_with_subtitles_and_keeps_16_9_thumbnail() {
        let t = Target {
            output_dir: "/m".into(),
            ..Default::default()
        };
        let mp4 = build_args("u", AudioFormat::Mp4, &t, None, None).unwrap();
        assert!(
            mp4.windows(2)
                .any(|w| w == ["--merge-output-format", "mp4"])
        );
        assert!(mp4.contains(&"--embed-subs".to_string()));
        assert!(!mp4.contains(&"-x".to_string()));
        assert!(!mp4.iter().any(|a| a.contains("crop=")));
        let mkv = build_args("u", AudioFormat::Video4k, &t, None, None).unwrap();
        assert!(mkv.windows(2).any(|w| w == ["-f", "bv*+ba/b"]));
        assert!(
            mkv.windows(2)
                .any(|w| w == ["--merge-output-format", "mkv"])
        );
        let mp3 = build_args("u", AudioFormat::Mp3, &t, None, None).unwrap();
        assert!(mp3.windows(3).any(|w| w == ["-x", "--audio-format", "mp3"]));
    }

    #[test]
    fn compatible_avoids_opus_and_converts_it_if_there_is_nothing_else() {
        let format: AudioFormat = serde_json::from_str("\"compatible\"").unwrap();
        let args = build_args("u", format, &Target::default(), None, None).unwrap();
        let has = |a: &str, b: &str| args.windows(2).any(|w| w == [a, b]);
        assert!(has(
            "-f",
            "bestaudio[acodec!*=?opus][acodec!^=?ec-3][acodec!^=?ac-3]/bestaudio/best"
        ));
        assert!(has("--audio-format", "webm>mp3/opus>mp3/best"));
        assert!(has("--audio-quality", "0"));
        assert!(args.contains(&"--embed-thumbnail".to_string()));
    }

    #[test]
    fn sanitizes_folder_names() {
        assert_eq!(
            sanitize_folder("AC/DC: Grandes éxitos?"),
            "AC_DC_ Grandes éxitos_"
        );
        assert_eq!(sanitize_folder("  ...  "), "Playlist");
        assert_eq!(sanitize_folder("Lista."), "Lista");
    }

    #[test]
    fn playlist_items_are_numbered_in_their_folder() {
        let t = Target {
            output_dir: "/m".into(),
            subfolder: Some("Mix".into()),
            index: Some(3),
            ..Default::default()
        };
        assert_eq!(t.dir(), PathBuf::from("/m/Mix"));
        assert_eq!(
            t.template(),
            "03 - %(artist,creator,uploader|Desconocido)s - %(title)s.%(ext)s"
        );
        let album = Target { album: true, ..t };
        assert_eq!(album.template(), "03 - %(title)s.%(ext)s");
        let single = Target {
            output_dir: "/m".into(),
            ..Default::default()
        };
        assert_eq!(single.dir(), PathBuf::from("/m"));
        assert_eq!(
            single.template(),
            "%(artist,creator,uploader|Desconocido)s - %(title)s.%(ext)s"
        );
    }

    #[test]
    fn organizes_by_artist_and_album() {
        let t = Target {
            output_dir: "/m".into(),
            subfolder: Some("Mix".into()),
            index: Some(3),
            organize: true,
            ..Default::default()
        };
        assert_eq!(t.dir(), PathBuf::from("/m"));
        assert_eq!(
            t.template(),
            "%(album_artist,artists.0,artist,creator,uploader|Desconocido)s/%(album|Canciones sueltas)s/\
             %(track_number&{:0>2} - |)s%(title)s.%(ext)s"
        );
        // En una playlist cualquiera la posición no es el número de pista ni el nombre, el álbum.
        let mix = build_args("u", AudioFormat::Mp3, &t, None, None).unwrap();
        assert!(
            !mix.iter()
                .any(|a| a.contains("track_number)s") || a.starts_with("%(album|"))
        );
        // En un álbum sí, y su nombre rellena el campo "album" si falta.
        let album = Target {
            subfolder: Some("Un 100%: Vivo".into()),
            album: true,
            ..t
        };
        let args = build_args("u", AudioFormat::Mp3, &album, None, None).unwrap();
        assert!(args.contains(&"%(mdl_track|3)s:%(track_number)s".to_string()));
        assert!(args.contains(&"%(album|Un 100％_ Vivo)s:%(album)s".to_string()));
    }

    #[test]
    fn musicbrainz_tags_go_last_but_respect_album_playlists() {
        let tags = Tags {
            title: "Tusa".into(),
            artist: "KAROL G".into(),
            album: Some("KG0516".into()),
            track: Some(7),
            ..Default::default()
        };
        let single = Target {
            output_dir: "/m".into(),
            ..Default::default()
        };
        let args = build_args("u", AudioFormat::Mp3, &single, None, Some(&tags)).unwrap();
        let pos = |needle: &str| args.iter().position(|a| a == needle).unwrap();
        assert!(pos("§KG0516:^§(?P<album>.+)$") > pos(TITLE_NOISE));
        assert!(args.contains(&"§7:^§(?P<track_number>.+)$".to_string()));
        let album = Target {
            subfolder: Some("Otro".into()),
            index: Some(2),
            album: true,
            ..single
        };
        let args = build_args("u", AudioFormat::Mp3, &album, None, Some(&tags)).unwrap();
        assert!(
            !args
                .iter()
                .any(|a| a == "§KG0516:^§(?P<album>.+)$" || a == "§7:^§(?P<track_number>.+)$")
        );
        assert!(args.contains(&"§Tusa:^§(?P<title>.+)$".to_string()));
    }

    #[test]
    fn parses_progress_with_total() {
        let ev = parse_line("MDL_PROGRESS|500|1000|NA|250.5|2").unwrap();
        match ev {
            DownloadEvent::Progress {
                percent,
                speed,
                eta,
                ..
            } => {
                assert_eq!(percent, Some(50.0));
                assert_eq!(speed, Some(250.5));
                assert_eq!(eta, Some(2.0));
            }
            other => panic!("evento inesperado: {other:?}"),
        }
    }

    #[test]
    fn falls_back_to_estimate_and_handles_na() {
        match parse_line("MDL_PROGRESS|250|NA|1000.0|NA|NA").unwrap() {
            DownloadEvent::Progress {
                percent,
                speed,
                eta,
                ..
            } => {
                assert_eq!(percent, Some(25.0));
                assert_eq!(speed, None);
                assert_eq!(eta, None);
            }
            other => panic!("evento inesperado: {other:?}"),
        }
    }

    #[test]
    fn parses_title_done_and_ignores_noise() {
        assert!(matches!(
            parse_line("MDL_TITLE|Canción | con barra"),
            Some(DownloadEvent::Title { title }) if title == "Canción | con barra"
        ));
        assert!(matches!(
            parse_line("MDL_DONE|/música/a.opus\r"),
            Some(DownloadEvent::Finished { path }) if path == "/música/a.opus"
        ));
        assert!(parse_line("[youtube] Extracting URL").is_none());
    }
}
