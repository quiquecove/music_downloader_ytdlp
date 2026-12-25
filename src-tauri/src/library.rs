//! Biblioteca y reproductor: lee las canciones descargadas (etiquetas y duración con lofty),
//! sirve sus portadas incrustadas con el protocolo `cover://` y, si el WebView no sabe
//! reproducir un archivo (p. ej. ALAC en Windows u Opus en un macOS antiguo), lo convierte a AAC
//! con el ffmpeg de la app en la caché.
//!
//! Lo leído de cada carpeta se guarda en la caché de la app: al volver a ella solo se abren los
//! archivos nuevos o cambiados (por fecha y tamaño) y se olvidan los que ya no están.
//!
//! El audio se reproduce en el WebView (`<audio>`) a través del protocolo `asset` de Tauri,
//! que solo deja leer lo que se añade aquí a su ámbito: la carpeta de la biblioteca, los
//! archivos que se piden reproducir y la caché de conversiones.

use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use lofty::config::ParseOptions;
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::probe::Probe;
use serde::{Deserialize, Serialize};
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Manager, Runtime, UriSchemeContext, UriSchemeResponder};
use tauri_plugin_shell::ShellExt;

use crate::download::sidecar_path;

/// Extensiones de audio que se muestran en la biblioteca.
pub const AUDIO_EXTENSIONS: &[&str] = &["mp3", "m4a", "aac", "flac", "opus", "ogg", "oga", "wav"];
/// Para no quedarse colgado con una carpeta enorme (p. ej. si se elige el disco entero).
const MAX_TRACKS: usize = 50_000;
const MAX_DEPTH: usize = 10;
/// Súbelo si cambia `Track` o lo que lee `read_track`: las cachés de otra versión se descartan.
const SCAN_CACHE_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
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

/// Lo que identifica una versión de un archivo: si no cambia, no hace falta volver a abrirlo.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
struct Stamp {
    size: u64,
    /// Nanosegundos desde 1970 (lo que dé el disco: en FAT son 2 s, por eso también el tamaño).
    modified: u64,
}

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = std::fs::metadata(path).ok()?;
    let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    Some(Stamp {
        size: meta.len(),
        modified: modified.as_nanos() as u64,
    })
}

#[derive(Serialize, Deserialize)]
struct CachedTrack {
    stamp: Stamp,
    track: Track,
}

#[derive(Serialize, Deserialize)]
struct ScanCache {
    version: u32,
    root: String,
    tracks: Vec<CachedTrack>,
}

/// Lo guardado de esa carpeta. Vacío si no hay nada, está estropeado o es de otra versión.
fn load_scan(file: &Path, root: &Path) -> Vec<CachedTrack> {
    std::fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<ScanCache>(&bytes).ok())
        .filter(|c| c.version == SCAN_CACHE_VERSION && c.root == root.to_string_lossy())
        .map(|c| c.tracks)
        .unwrap_or_default()
}

fn save_scan(file: &Path, root: &Path, tracks: Vec<CachedTrack>) -> Result<(), String> {
    let cache = ScanCache {
        version: SCAN_CACHE_VERSION,
        root: root.to_string_lossy().into_owned(),
        tracks,
    };
    let bytes = serde_json::to_vec(&cache).map_err(|e| e.to_string())?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Con un temporal: si la app se cierra a medias, no queda una caché cortada.
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, file).map_err(|e| e.to_string())
}

/// Canciones de la carpeta, abriendo solo las que no están en la caché o han cambiado (todas,
/// con `force`). Devuelve también cuántas ha abierto.
fn scan(root: &Path, cache: Option<&Path>, force: bool) -> (Vec<Track>, usize) {
    let saved = cache.map(|f| load_scan(f, root)).unwrap_or_default();
    let saved_count = saved.len();
    let mut known: HashMap<String, CachedTrack> = saved
        .into_iter()
        .map(|c| (c.track.path.clone(), c))
        .collect();
    let mut read = 0;
    let mut tracks = Vec::new();
    let mut entries = Vec::new();
    for path in walk(root) {
        // Antes de leer: si el archivo cambia mientras tanto, la próxima vez se vuelve a leer.
        let now = stamp(&path);
        let hit = known
            .remove(path.to_string_lossy().as_ref())
            .filter(|c| !force && Some(c.stamp) == now);
        let track = match hit {
            Some(c) => c.track,
            None => {
                read += 1;
                read_track(&path, Some(root))
            }
        };
        // Sin duración no se pudo leer (a medio copiar, sin permiso…): se reintenta otro día.
        if let (Some(stamp), Some(_)) = (now, track.duration) {
            entries.push(CachedTrack {
                stamp,
                track: track.clone(),
            });
        }
        tracks.push(track);
    }
    if let Some(file) = cache {
        if read > 0 || entries.len() != saved_count {
            // Sin caché todo funciona igual, solo que más despacio.
            let _ = save_scan(file, root, entries);
        }
    }
    (tracks, read)
}

/// Archivo de caché de una carpeta (uno por carpeta, para no perderlo al cambiar de una a otra).
fn scan_cache_file(app: &AppHandle, root: &Path) -> Option<PathBuf> {
    let mut h = DefaultHasher::new();
    root.hash(&mut h);
    let dir = app.path().app_cache_dir().ok()?;
    let name = format!("{:016x}.json", h.finish());
    Some(dir.join("library").join(name))
}

/// Comprueba la carpeta de la biblioteca y deja que el WebView lea sus canciones y portadas.
fn open_library(app: &AppHandle, dir: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(dir);
    if !root.is_dir() {
        return Err(format!("No existe la carpeta {dir}"));
    }
    app.asset_protocol_scope()
        .allow_directory(&root, true)
        .map_err(|e| e.to_string())?;
    Ok(root)
}

/// Lo que se vio la última vez en la carpeta, sin mirar el disco, para enseñarlo al momento
/// mientras `library_scan` busca cambios.
#[tauri::command]
pub async fn library_cached(app: AppHandle, dir: String) -> Result<Vec<Track>, String> {
    let root = open_library(&app, &dir)?;
    let cache = scan_cache_file(&app, &root);
    tauri::async_runtime::spawn_blocking(move || {
        cache
            .map(|f| load_scan(&f, &root))
            .unwrap_or_default()
            .into_iter()
            .map(|c| c.track)
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Todas las canciones de la carpeta de la biblioteca, al día. `force` vuelve a abrirlas todas.
#[tauri::command]
pub async fn library_scan(
    app: AppHandle,
    dir: String,
    force: Option<bool>,
) -> Result<Vec<Track>, String> {
    /// De una en una: así dos lecturas seguidas no abren lo mismo ni se pisan la caché.
    static SCANNING: Mutex<()> = Mutex::new(());

    let root = open_library(&app, &dir)?;
    let cache = scan_cache_file(&app, &root);
    tauri::async_runtime::spawn_blocking(move || {
        let _one = SCANNING.lock().unwrap_or_else(|e| e.into_inner());
        scan(&root, cache.as_deref(), force.unwrap_or(false)).0
    })
    .await
    .map_err(|e| e.to_string())
}

/// De estas rutas, las que siguen en el disco, ya listas para reproducirse. No las abre: la cola
/// guardada del reproductor puede ser la biblioteca entera.
#[tauri::command]
pub async fn library_existing(app: AppHandle, paths: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .filter(|p| {
                let path = Path::new(p);
                let exists = is_audio(path) && path.is_file();
                if exists {
                    allow_file(&app, path);
                }
                exists
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Canciones sueltas (las del historial o la cola de descargas).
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

    /// Biblioteca de prueba en una carpeta temporal propia: (raíz, archivo de caché).
    fn temp_library(name: &str, songs: &[&str]) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("md-scan-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let root = base.join("music");
        std::fs::create_dir_all(root.join("Playlist")).unwrap();
        for song in songs {
            std::fs::copy(fixtures().join("audio.m4a"), root.join(song)).unwrap();
        }
        (root, base.join("cache/scan.json"))
    }

    #[test]
    fn second_scan_opens_nothing() {
        let (root, cache) = temp_library("same", &["A - Uno.m4a", "Playlist/B - Dos.m4a"]);
        let (first, read) = scan(&root, Some(&cache), false);
        assert_eq!((first.len(), read), (2, 2));
        let (second, read) = scan(&root, Some(&cache), false);
        assert_eq!(read, 0);
        assert_eq!(second, first);
        let saved: Vec<Track> = load_scan(&cache, &root)
            .into_iter()
            .map(|c| c.track)
            .collect();
        assert_eq!(saved, first);
        // El botón de recargar sí las abre todas.
        assert_eq!(scan(&root, Some(&cache), true).1, 2);
    }

    #[test]
    fn rescan_opens_only_new_and_changed_and_forgets_deleted() {
        let (root, cache) = temp_library("diff", &["Uno.m4a", "Dos.m4a", "Tres.m4a"]);
        scan(&root, Some(&cache), false);
        std::fs::copy(fixtures().join("audio.m4a"), root.join("Nueva.m4a")).unwrap();
        std::fs::remove_file(root.join("Uno.m4a")).unwrap();
        // Mismo tamaño y otra fecha: como al editar las etiquetas en el hueco que ya había.
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(5);
        std::fs::File::options()
            .write(true)
            .open(root.join("Dos.m4a"))
            .unwrap()
            .set_modified(later)
            .unwrap();
        let (tracks, read) = scan(&root, Some(&cache), false);
        assert_eq!(read, 2);
        let names: Vec<_> = tracks
            .iter()
            .map(|t| Path::new(&t.path).file_name().unwrap().to_str().unwrap())
            .collect();
        assert_eq!(names, ["Dos.m4a", "Nueva.m4a", "Tres.m4a"]);
        assert_eq!(scan(&root, Some(&cache), false).1, 0);
        // Solo borrar también actualiza lo guardado.
        std::fs::remove_file(root.join("Tres.m4a")).unwrap();
        assert_eq!(scan(&root, Some(&cache), false).1, 0);
        assert_eq!(load_scan(&cache, &root).len(), 2);
    }

    #[test]
    fn broken_cache_or_file_is_read_again() {
        let (root, cache) = temp_library("broken", &["Uno.m4a"]);
        std::fs::write(root.join("Rota.m4a"), b"a medio copiar").unwrap();
        assert_eq!(scan(&root, Some(&cache), false).0.len(), 2);
        // La que no se pudo leer sale en la lista, pero se reintenta.
        assert_eq!(scan(&root, Some(&cache), false).1, 1);
        std::fs::write(&cache, b"{\"version\":").unwrap();
        assert_eq!(scan(&root, Some(&cache), false).1, 2);
        // Otra carpeta no aprovecha una caché que no es suya.
        assert!(load_scan(&cache, Path::new("/otra")).is_empty());
    }
}
