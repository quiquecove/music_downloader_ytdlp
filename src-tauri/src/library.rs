//! Biblioteca y reproductor: lee las canciones descargadas (etiquetas y duración con lofty),
//! sirve sus portadas incrustadas con el protocolo `cover://` y, si el WebView no sabe
//! reproducir un archivo (p. ej. ALAC en Windows u Opus en un macOS antiguo), lo convierte a AAC
//! con el ffmpeg de la app en la caché.
//!
//! El audio se reproduce en el WebView (`<audio>`) a través del protocolo `asset` de Tauri,
//! que solo deja leer lo que se añade aquí a su ámbito: la carpeta de la biblioteca, los
//! archivos que se piden reproducir y la caché de conversiones.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use lofty::config::ParseOptions;
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::probe::Probe;
use serde::Serialize;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Manager, Runtime, UriSchemeContext, UriSchemeResponder};
use tauri_plugin_shell::ShellExt;

use crate::download::sidecar_path;

/// Extensiones de audio que se muestran en la biblioteca.
pub const AUDIO_EXTENSIONS: &[&str] = &["mp3", "m4a", "aac", "flac", "opus", "ogg", "oga", "wav"];
/// Para no quedarse colgado con una carpeta enorme (p. ej. si se elige el disco entero).
const MAX_TRACKS: usize = 50_000;
const MAX_DEPTH: usize = 10;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub path: String,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub track: Option<u32>,
    pub disc: Option<u32>,
    pub year: Option<u16>,
    /// Segundos.
    pub duration: Option<f64>,
    /// kbps.
    pub bitrate: Option<u32>,
    /// Carpeta relativa a la de la biblioteca ("" = la principal). Las playlists van en la suya.
    pub folder: String,
    /// Fecha de modificación (ms desde 1970), para ordenar por "recientes".
    pub modified: Option<u64>,
}

pub fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| AUDIO_EXTENSIONS.contains(&e.to_lowercase().as_str()))
}

/// Recorre la carpeta (sin entrar en ocultas) y devuelve los archivos de audio ordenados.
pub fn walk(root: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut pending = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            if name.to_string_lossy().starts_with('.') {
                continue;
            }
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                if depth < MAX_DEPTH {
                    pending.push((path, depth + 1));
                }
            } else if is_audio(&path) {
                found.push(path);
                if found.len() >= MAX_TRACKS {
                    found.sort();
                    return found;
                }
            }
        }
    }
    found.sort();
    found
}

/// Título y artista a partir del nombre que pone la app: "NN - Artista - Título",
/// "Artista - Título", "NN - Título" o solo "Título".
pub fn parse_file_name(stem: &str) -> (Option<u32>, Option<String>, String) {
    let mut rest = stem.trim();
    let mut number = None;
    if let Some((head, tail)) = rest.split_once(" - ") {
        if !head.is_empty() && head.len() <= 3 && head.chars().all(|c| c.is_ascii_digit()) {
            number = head.parse().ok();
            rest = tail;
        }
    }
    match rest.split_once(" - ") {
        Some((artist, title)) if !artist.trim().is_empty() && !title.trim().is_empty() => (
            number,
            Some(artist.trim().to_string()),
            title.trim().to_string(),
        ),
        _ => (number, None, rest.to_string()),
    }
}

fn clean(value: Option<std::borrow::Cow<'_, str>>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Lee una canción. Si las etiquetas no se pueden leer, se usa el nombre del archivo.
pub fn read_track(path: &Path, root: Option<&Path>) -> Track {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let (file_number, file_artist, file_title) = parse_file_name(&stem);
    let folder = root
        .and_then(|r| path.parent()?.strip_prefix(r).ok())
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let modified = std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64);

    let mut track = Track {
        path: path.to_string_lossy().into_owned(),
        title: file_title,
        artist: file_artist,
        album: None,
        album_artist: None,
        track: file_number,
        disc: None,
        year: None,
        duration: None,
        bitrate: None,
        folder,
        modified,
    };

    let tagged =
        Probe::open(path).and_then(|p| p.options(ParseOptions::new().read_cover_art(false)).read());
    let Ok(file) = tagged else { return track };
    let seconds = file.properties().duration().as_secs_f64();
    if seconds > 0.0 {
        track.duration = Some(seconds);
    }
    track.bitrate = file
        .properties()
        .audio_bitrate()
        .or_else(|| file.properties().overall_bitrate());
    if let Some(tag) = file.primary_tag().or_else(|| file.first_tag()) {
        if let Some(title) = clean(tag.title()) {
            track.title = title;
        }
        track.artist = clean(tag.artist()).or(track.artist);
        track.album = clean(tag.album());
        track.album_artist = tag
            .get_string(ItemKey::AlbumArtist)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        track.track = tag.track().or(track.track);
        track.disc = tag.disk();
        track.year = tag.date().map(|d| d.year).filter(|y| *y > 0);
    }
    track
}

/// Añade al ámbito del protocolo `asset` (para que `<audio>` pueda leerlo).
fn allow_file<R: Runtime>(app: &AppHandle<R>, path: &Path) {
    let _ = app.asset_protocol_scope().allow_file(path);
}

/// Todas las canciones de la carpeta de la biblioteca.
#[tauri::command]
pub async fn library_scan(app: AppHandle, dir: String) -> Result<Vec<Track>, String> {
    let root = PathBuf::from(&dir);
    if !root.is_dir() {
        return Err(format!("No existe la carpeta {dir}"));
    }
    app.asset_protocol_scope()
        .allow_directory(&root, true)
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        walk(&root)
            .iter()
            .map(|p| read_track(p, Some(&root)))
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Canciones sueltas (las del historial, la cola de descargas o la cola guardada del reproductor).
#[tauri::command]
pub async fn library_tracks(app: AppHandle, paths: Vec<String>) -> Result<Vec<Track>, String> {
    let files: Vec<PathBuf> = paths
        .into_iter()
        .map(PathBuf::from)
        .filter(|p| is_audio(p) && p.is_file())
        .collect();
    for f in &files {
        allow_file(&app, f);
    }
    tauri::async_runtime::spawn_blocking(move || {
        files
            .iter()
            .map(|p| {
                let mut t = read_track(p, p.parent());
                t.folder = p
                    .parent()
                    .and_then(|d| d.file_name())
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                t
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Nombre del archivo convertido en la caché: cambia si el original cambia.
fn cache_name(path: &Path) -> String {
    let mut h = DefaultHasher::new();
    path.hash(&mut h);
    if let Ok(m) = std::fs::metadata(path) {
        m.len().hash(&mut h);
        if let Ok(t) = m.modified() {
            t.hash(&mut h);
        }
    }
    format!("{:016x}.m4a", h.finish())
}

pub fn transcode_args(input: &Path, output: &Path) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i"]
        .map(String::from)
        .to_vec();
    args.push(input.to_string_lossy().into_owned());
    args.extend(
        [
            "-map",
            "0:a:0",
            "-vn",
            "-c:a",
            "aac",
            "-b:a",
            "256k",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
        ]
        .map(String::from),
    );
    args.push(output.to_string_lossy().into_owned());
    args
}

/// Copia en AAC (.m4a) de una canción que el WebView no sabe reproducir. Se guarda en la
/// caché para no repetir la conversión.
#[tauri::command]
pub async fn player_fallback(app: AppHandle, path: String) -> Result<String, String> {
    let input = PathBuf::from(&path);
    if !is_audio(&input) || !input.is_file() {
        return Err("No encuentro el archivo".into());
    }
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("player");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let out = dir.join(cache_name(&input));
    if !out.is_file() {
        let tmp = out.with_extension("tmp");
        let output = app
            .shell()
            .command(sidecar_path("ffmpeg")?)
            .args(transcode_args(&input, &tmp))
            .output()
            .await
            .map_err(|e| e.to_string())?;
        if !output.status.success() {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!(
                "No se pudo convertir para reproducir: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        std::fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
    }
    allow_file(&app, &out);
    Ok(out.to_string_lossy().into_owned())
}

/// Ruta pedida en `cover://localhost/<ruta codificada>` (o `http://cover.localhost/...` en Windows).
pub fn path_from_uri(uri_path: &str) -> PathBuf {
    let raw = uri_path.strip_prefix('/').unwrap_or(uri_path);
    PathBuf::from(
        percent_encoding::percent_decode_str(raw)
            .decode_utf8_lossy()
            .into_owned(),
    )
}

fn read_cover(path: &Path) -> Option<(Vec<u8>, String)> {
    let file = Probe::open(path).ok()?.read().ok()?;
    let pictures: Vec<_> = file.tags().iter().flat_map(|t| t.pictures()).collect();
    let pic = pictures
        .iter()
        .find(|p| p.pic_type() == PictureType::CoverFront)
        .or_else(|| pictures.first())?;
    let mime = pic
        .mime_type()
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| "image/jpeg".into());
    Some((pic.data().to_vec(), mime))
}

/// Protocolo `cover://`: la portada incrustada de una canción (solo de las que se pueden reproducir).
pub fn cover_protocol<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = ctx.app_handle().clone();
    let path = path_from_uri(request.uri().path());
    std::thread::spawn(move || {
        let allowed = is_audio(&path) && app.asset_protocol_scope().is_allowed(&path);
        let cover = if allowed { read_cover(&path) } else { None };
        let response = match cover {
            Some((bytes, mime)) => Response::builder()
                .header(header::CONTENT_TYPE, mime)
                .header(header::CACHE_CONTROL, "max-age=600")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(bytes),
            None => Response::builder()
                .status(StatusCode::NOT_FOUND)
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Vec::new()),
        };
        responder.respond(response.unwrap_or_default());
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_extensions() {
        assert!(is_audio(Path::new("/m/a.OPUS")));
        assert!(is_audio(Path::new("/m/a.m4a")));
        assert!(!is_audio(Path::new("/m/a.mp4")));
        assert!(!is_audio(Path::new("/m/a.jpg")));
        assert!(!is_audio(Path::new("/m/flac")));
    }

    #[test]
    fn file_names_written_by_the_app() {
        assert_eq!(
            parse_file_name("03 - Queen - Bohemian Rhapsody"),
            (Some(3), Some("Queen".into()), "Bohemian Rhapsody".into())
        );
        assert_eq!(
            parse_file_name("Queen - Bohemian Rhapsody"),
            (None, Some("Queen".into()), "Bohemian Rhapsody".into())
        );
        assert_eq!(
            parse_file_name("07 - Intro"),
            (Some(7), None, "Intro".into())
        );
        assert_eq!(parse_file_name("Intro"), (None, None, "Intro".into()));
        // Un año no es número de pista.
        assert_eq!(
            parse_file_name("1999 - Prince"),
            (None, Some("1999".into()), "Prince".into())
        );
    }

    #[test]
    fn decodes_cover_uri() {
        assert_eq!(
            path_from_uri("/%2FUsers%2Fq%2FM%C3%BAsica%2Fa%20b.mp3"),
            PathBuf::from("/Users/q/Música/a b.mp3")
        );
        assert_eq!(
            path_from_uri("/C%3A%5CUsers%5Cq%5Ca.flac"),
            PathBuf::from("C:\\Users\\q\\a.flac")
        );
    }

    #[test]
    fn transcodes_only_the_audio() {
        let args = transcode_args(Path::new("in.opus"), Path::new("out.tmp"));
        assert!(args.windows(2).any(|w| w == ["-map", "0:a:0"]));
        assert!(args.windows(2).any(|w| w == ["-c:a", "aac"]));
        assert_eq!(&args[args.len() - 3..], ["-f", "mp4", "out.tmp"]);
    }

    fn fixtures() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures")
    }

    #[test]
    fn walks_only_audio() {
        let found = walk(&fixtures());
        assert!(found.iter().all(|p| is_audio(p)));
        assert!(found.iter().any(|p| p.ends_with("audio.m4a")));
    }

    #[test]
    fn reads_duration_and_falls_back_to_file_name() {
        let t = read_track(&fixtures().join("audio.m4a"), Some(&fixtures()));
        assert_eq!(t.folder, "");
        assert!(t.duration.unwrap_or(0.0) > 0.0);
        assert!(!t.title.is_empty());
        let missing = read_track(Path::new("/no/existe/05 - Artista - Canción.mp3"), None);
        assert_eq!(missing.title, "Canción");
        assert_eq!(missing.artist.as_deref(), Some("Artista"));
        assert_eq!(missing.track, Some(5));
    }
}
