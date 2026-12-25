//! Limpiar la biblioteca: corrige título, artista, disco y portada de los archivos, busca los que
//! no tienen portada y manda a la papelera los repetidos.
//!
//! El audio no se toca: se cambian las etiquetas (lofty) en una copia al lado del original y solo
//! si la copia se lee bien ocupa su sitio. La fecha de modificación cambia, que es lo que mira
//! quien guarde datos de la biblioteca para saber que tiene que volver a leer el archivo.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use lofty::config::WriteOptions;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::prelude::*;
use lofty::tag::{Tag, TagType};
use serde::Deserialize;
use tauri::{AppHandle, Manager};

use crate::cover;
use crate::download::sidecar_path;
use crate::library::{Track, is_audio, read_track};
use crate::transfer::ffmpeg_command;

/// Lado máximo de las portadas que se incrustan.
const COVER_SIZE: u32 = 1000;
/// Las portadas preparadas que no se han llegado a usar se borran pasado este tiempo.
const COVER_TTL: Duration = Duration::from_secs(60 * 60);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    pub title: String,
    pub artist: String,
    pub album: String,
    /// Imagen que ha devuelto `cover_prepare`. Sin ella, la portada se queda como está.
    pub cover: Option<String>,
}

fn set(tag: &mut Tag, key: ItemKey, value: &str) {
    if value.is_empty() {
        tag.remove_key(key);
    } else {
        tag.insert_text(key, value.to_string());
    }
}

fn apply(tag: &mut Tag, edit: &Edit) {
    let old_artist = tag.artist().map(|a| a.trim().to_string());
    let artist = edit.artist.trim();
    if old_artist.as_deref().unwrap_or_default() != artist {
        // Si el artista del disco era el mismo, se corrige con él: la biblioteca agrupa los
        // discos por ese campo. La lista de artistas por separado ya no valdría.
        if old_artist.is_some()
            && tag.get_string(ItemKey::AlbumArtist).map(str::trim) == old_artist.as_deref()
        {
            set(tag, ItemKey::AlbumArtist, artist);
        }
        tag.remove_key(ItemKey::TrackArtists);
        set(tag, ItemKey::TrackArtist, artist);
    }
    set(tag, ItemKey::TrackTitle, edit.title.trim());
    set(tag, ItemKey::AlbumTitle, edit.album.trim());
}

/// Cambia las etiquetas de `path` sin modificar el audio.
pub fn write(path: &Path, edit: &Edit, cover: Option<Vec<u8>>) -> Result<(), String> {
    if edit.title.trim().is_empty() {
        return Err("El título no puede estar vacío".into());
    }
    let mut file = lofty::read_from_path(path).map_err(|e| format!("No se puede leer: {e}"))?;
    let duration = file.properties().duration();
    let kind = file.primary_tag_type();
    if file.primary_tag().is_none() {
        let tag = match file.first_tag() {
            Some(other) => {
                let mut tag = other.clone();
                tag.re_map(kind);
                tag
            }
            None => Tag::new(kind),
        };
        file.insert_tag(tag);
    }
    // Un MP3 puede llevar además etiquetas antiguas (ID3v1, APE): todas dicen lo mismo.
    let kinds: Vec<TagType> = file.tag_types().collect();
    for k in kinds {
        let Some(tag) = file.tag_mut(k) else { continue };
        apply(tag, edit);
        if cover.is_some() {
            while !tag.pictures().is_empty() {
                tag.remove_picture(0);
            }
        }
    }
    if let (Some(data), Some(tag)) = (cover, file.primary_tag_mut()) {
        tag.push_picture(
            Picture::unchecked(data)
                .pic_type(PictureType::CoverFront)
                .mime_type(MimeType::Jpeg)
                .build(),
        );
    }

    // Empieza por punto para que la biblioteca no lo vea, y conserva la extensión para lofty.
    let name = path.file_name().ok_or("Ruta no válida")?.to_string_lossy();
    let mut hash = DefaultHasher::new();
    name.hash(&mut hash);
    let ext = path.extension().unwrap_or_default().to_string_lossy();
    let tmp = path.with_file_name(format!(".md-{:016x}.{ext}", hash.finish()));
    let result = (|| {
        std::fs::copy(path, &tmp).map_err(|e| e.to_string())?;
        // ID3v2.3 es lo que entienden todos los coches y reproductores.
        file.save_to_path(&tmp, WriteOptions::default().use_id3v23(true))
            .map_err(|e| e.to_string())?;
        let check = lofty::read_from_path(&tmp).map_err(|e| e.to_string())?;
        if check.properties().duration().abs_diff(duration) > Duration::from_secs(1) {
            return Err("el archivo no ha quedado bien".into());
        }
        std::fs::File::options()
            .write(true)
            .open(&tmp)
            .and_then(|f| f.sync_all())
            .map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
        .map_err(|e: String| format!("No se ha podido guardar: {e}. El archivo sigue como estaba."))
}

/// Portada cuadrada en JPEG. Si cambian estas opciones, hay que cambiarlas también en
/// tests/smoke_ffmpeg.py. Sin giro automático: el ffmpeg de la app no lleva ese filtro.
pub fn cover_args(input: &Path) -> Vec<String> {
    let mut args: Vec<String> = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-noautorotate",
        "-i",
    ]
    .map(String::from)
    .to_vec();
    args.push(input.to_string_lossy().into_owned());
    args.push("-vf".into());
    args.push(format!(
        "crop=min(iw\\,ih):min(iw\\,ih),scale=min({COVER_SIZE}\\,iw):-2"
    ));
    args.extend(
        [
            "-frames:v",
            "1",
            "-pix_fmt",
            "yuvj420p",
            "-c:v",
            "mjpeg",
            "-q:v",
            "3",
            "-f",
            "image2pipe",
            "pipe:1",
        ]
        .map(String::from),
    );
    args
}

/// Las miniaturas de los resultados de YouTube son pequeñas: se prueba antes la versión grande.
pub fn larger(url: &str) -> Vec<String> {
    let mut urls = Vec::new();
    if url.contains("googleusercontent.com/") || url.contains("ggpht.com/") {
        if let Some((base, _)) = url.rsplit_once("=w") {
            urls.push(format!("{base}=w{COVER_SIZE}-h{COVER_SIZE}-l90-rj"));
        }
    } else if let Some((_, rest)) = url.split_once("ytimg.com/vi/")
        && let Some((id, _)) = rest.split_once('/')
    {
        urls.push(format!("https://i.ytimg.com/vi/{id}/maxresdefault.jpg"));
        urls.push(format!("https://i.ytimg.com/vi/{id}/hq720.jpg"));
    }
    urls.push(url.to_string());
    urls
}

fn covers_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("covers-edit"))
}

fn remove_old(dir: &Path) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| t.elapsed().is_ok_and(|age| age > COVER_TTL));
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn convert(ffmpeg: &Path, input: &Path) -> Result<Vec<u8>, String> {
    let mut cmd: Command = ffmpeg_command(ffmpeg);
    let out = cmd
        .args(cover_args(input))
        .output()
        .map_err(|e| e.to_string())?;
    if out.stdout.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Ok(out.stdout)
    } else {
        Err("No se puede leer la imagen. Prueba con una en JPG, PNG o WebP.".into())
    }
}

/// Deja lista una imagen (archivo o enlace https) para verla y usarla como portada, y devuelve
/// su ruta en la caché.
#[tauri::command]
pub async fn cover_prepare(app: AppHandle, source: String) -> Result<String, String> {
    let dir = covers_dir(&app)?;
    let ffmpeg = sidecar_path("ffmpeg")?;
    let out = tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        remove_old(&dir);
        let data = if source.starts_with("https://") {
            let bytes = larger(&source)
                .iter()
                .find_map(|url| cover::fetch(url).ok())
                .ok_or("No se ha podido descargar la portada")?;
            let mut hash = DefaultHasher::new();
            source.hash(&mut hash);
            let tmp = dir.join(format!("{:016x}.img", hash.finish()));
            std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
            let data = convert(&ffmpeg, &tmp);
            let _ = std::fs::remove_file(&tmp);
            data?
        } else {
            convert(&ffmpeg, Path::new(&source))?
        };
        let mut hash = DefaultHasher::new();
        data.hash(&mut hash);
        let out = dir.join(format!("{:016x}.jpg", hash.finish()));
        std::fs::write(&out, data).map_err(|e| e.to_string())?;
        Ok::<_, String>(out)
    })
    .await
    .map_err(|e| e.to_string())??;
    app.asset_protocol_scope()
        .allow_file(&out)
        .map_err(|e| e.to_string())?;
    Ok(out.to_string_lossy().into_owned())
}

/// Solo canciones que la app ya puede leer (las de la biblioteca o la cola).
fn check(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    if !is_audio(&path) || !app.asset_protocol_scope().is_allowed(&path) {
        return Err("Esa canción no es de la biblioteca".into());
    }
    if !path.is_file() {
        return Err("No encuentro el archivo. Puede que lo hayas movido o borrado.".into());
    }
    Ok(path)
}

/// Guarda los cambios y devuelve la canción leída de nuevo (con `folder` vacío).
#[tauri::command]
pub async fn track_edit(app: AppHandle, path: String, edit: Edit) -> Result<Track, String> {
    let path = check(&app, &path)?;
    let covers = covers_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let cover = match &edit.cover {
            Some(file) if Path::new(file).parent() == Some(covers.as_path()) => {
                Some(std::fs::read(file).map_err(|_| "Vuelve a elegir la portada")?)
            }
            Some(_) => return Err("Portada no válida".into()),
            None => None,
        };
        write(&path, &edit, cover)?;
        Ok(read_track(&path, path.parent()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// None si el archivo no se puede leer: no se sabe si le falta la portada.
fn has_cover(path: &Path) -> Option<bool> {
    let file = lofty::read_from_path(path).ok()?;
    Some(file.tags().iter().any(|t| !t.pictures().is_empty()))
}

/// De `paths`, las canciones sin portada incrustada.
#[tauri::command]
pub async fn missing_covers(paths: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .filter(|p| is_audio(Path::new(p)) && has_cover(Path::new(p)) == Some(false))
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// A la papelera del sistema, para poder recuperarla. Si no hay (algunas unidades de red o USB),
/// da error y no se borra nada.
#[tauri::command]
pub async fn track_trash(app: AppHandle, path: String) -> Result<(), String> {
    let path = check(&app, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        #[allow(unused_mut)]
        let mut trash = trash::TrashContext::default();
        #[cfg(target_os = "macos")]
        {
            use trash::macos::{DeleteMethod, TrashContextExtMacos};
            // Por defecto se lo pide al Finder, y macOS pregunta si la app puede controlarlo.
            trash.set_delete_method(DeleteMethod::NsFileManager);
        }
        trash
            .delete(&path)
            .map_err(|e| format!("No se ha podido enviar a la papelera: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ffmpeg() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!(
            "binaries/ffmpeg-{}{}",
            env!("TAURI_ENV_TARGET_TRIPLE"),
            std::env::consts::EXE_SUFFIX
        ))
    }

    fn fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures")
            .join(name)
    }

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("md-tags-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        /// Canción de prueba hecha con ffmpeg, como las que deja yt-dlp.
        fn song(&self, ext: &str, codec: &str, tags: &[&str]) -> PathBuf {
            let source = fixture(if ext == "opus" {
                "audio.webm"
            } else {
                "audio.m4a"
            });
            let out = self.0.join(format!("Mal - Escrito.{ext}"));
            let mut cmd = ffmpeg_command(&ffmpeg());
            cmd.args(["-loglevel", "error", "-y", "-i"])
                .arg(source)
                .args(["-map", "0:a:0", "-c:a", codec]);
            for tag in tags {
                cmd.args(["-metadata", tag]);
            }
            assert!(cmd.arg(&out).status().unwrap().success());
            out
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn edit(title: &str, artist: &str, album: &str) -> Edit {
        Edit {
            title: title.into(),
            artist: artist.into(),
            album: album.into(),
            cover: None,
        }
    }

    /// Huella del audio decodificado, para comprobar que no cambia.
    fn audio(path: &Path) -> Vec<u8> {
        let out = ffmpeg_command(&ffmpeg())
            .args(["-loglevel", "error", "-i"])
            .arg(path)
            .args(["-map", "0:a:0", "-c:a", "pcm_s16le", "-f", "wav", "pipe:1"])
            .output()
            .unwrap();
        assert!(out.stdout.len() > 1000);
        // Sin la cabecera, que lleva las etiquetas.
        let at = out.stdout.windows(4).position(|w| w == b"data").unwrap();
        out.stdout[at..].to_vec()
    }

    #[test]
    fn edits_every_format_without_touching_the_audio() {
        let cover = convert(&ffmpeg(), &fixture("cover.jpg")).unwrap();
        for (ext, codec) in [
            ("mp3", "libmp3lame"),
            ("m4a", "copy"),
            ("flac", "flac"),
            ("opus", "copy"),
            ("wav", "pcm_s16le"),
            ("aac", "copy"),
        ] {
            let t = Temp::new(ext);
            let path = t.song(
                ext,
                codec,
                &["title=Mal", "artist=Escrito", "track=7", "date=2020"],
            );
            let before = audio(&path);
            assert_eq!(has_cover(&path), Some(false), "{ext}");

            write(
                &path,
                &edit(" Canción ", "Rosalía", "Motomami"),
                Some(cover.clone()),
            )
            .unwrap_or_else(|e| panic!("{ext}: {e}"));
            let track = read_track(&path, None);
            assert_eq!(track.title, "Canción", "{ext}");
            assert_eq!(track.artist.as_deref(), Some("Rosalía"), "{ext}");
            assert_eq!(track.album.as_deref(), Some("Motomami"), "{ext}");
            if ext != "aac" {
                // ffmpeg no escribe etiquetas en AAC suelto: ahí no había número ni año.
                assert_eq!(track.track, Some(7), "{ext}");
                assert_eq!(track.year, Some(2020), "{ext}");
            }
            assert_eq!(has_cover(&path), Some(true), "{ext}");

            // Sin portada nueva se queda la que hay, y vaciar el disco lo quita.
            write(&path, &edit("Otra", "Rosalía", ""), None).unwrap();
            let track = read_track(&path, None);
            assert_eq!((track.title.as_str(), track.album), ("Otra", None), "{ext}");
            assert_eq!(has_cover(&path), Some(true), "{ext}");

            assert!(audio(&path) == before, "{ext}: el audio ha cambiado");
            // No quedan temporales.
            assert_eq!(std::fs::read_dir(&t.0).unwrap().count(), 1, "{ext}");
        }
    }

    #[test]
    fn album_artist_follows_only_if_it_was_the_same() {
        let t = Temp::new("album-artist");
        let path = t.song(
            "flac",
            "flac",
            &["title=A", "artist=Rosalia", "album_artist=Rosalia"],
        );
        write(&path, &edit("A", "Rosalía", "B"), None).unwrap();
        assert_eq!(
            read_track(&path, None).album_artist.as_deref(),
            Some("Rosalía")
        );

        let path = t.song(
            "flac",
            "flac",
            &["title=A", "artist=X", "album_artist=Varios"],
        );
        write(&path, &edit("A", "Y", "B"), None).unwrap();
        assert_eq!(
            read_track(&path, None).album_artist.as_deref(),
            Some("Varios")
        );
    }

    #[test]
    fn a_failed_edit_leaves_the_file_alone() {
        let t = Temp::new("failed");
        let path = t.0.join("Rota.mp3");
        std::fs::write(&path, "esto no es música").unwrap();
        assert!(write(&path, &edit("A", "B", "C"), None).is_err());
        assert_eq!(
            std::fs::read(&path).unwrap(),
            "esto no es música".as_bytes()
        );
        assert_eq!(std::fs::read_dir(&t.0).unwrap().count(), 1);

        let path = t.song("m4a", "copy", &[]);
        let before = std::fs::read(&path).unwrap();
        assert!(write(&path, &edit("  ", "B", "C"), None).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), before);
    }

    #[test]
    fn covers_are_square_jpegs() {
        let t = Temp::new("cover");
        for source in ["cover.jpg", "cover.webp"] {
            let data = convert(&ffmpeg(), &fixture(source)).unwrap();
            let out = t.0.join("cover.jpg");
            std::fs::write(&out, &data).unwrap();
            // Tamaño en la cabecera SOF0 del JPEG.
            let at = data.windows(2).position(|w| w == [0xFF, 0xC0]).unwrap();
            let size = |i: usize| u16::from_be_bytes([data[at + i], data[at + i + 1]]);
            assert_eq!(size(5), size(7), "{source}");
            assert!(u32::from(size(5)) <= COVER_SIZE);
        }
        assert!(convert(&ffmpeg(), &fixture("audio.m4a")).is_err());
    }

    #[test]
    fn asks_for_the_large_version_of_youtube_covers() {
        assert_eq!(
            larger("https://lh3.googleusercontent.com/abc=w120-h120-l90-rj"),
            [
                "https://lh3.googleusercontent.com/abc=w1000-h1000-l90-rj",
                "https://lh3.googleusercontent.com/abc=w120-h120-l90-rj"
            ]
        );
        let video = larger("https://i.ytimg.com/vi/p38WgakuYDo/sddefault.jpg?x=1");
        assert_eq!(video.len(), 3);
        assert_eq!(
            video[0],
            "https://i.ytimg.com/vi/p38WgakuYDo/maxresdefault.jpg"
        );
        assert_eq!(larger("https://otra.web/a.jpg"), ["https://otra.web/a.jpg"]);
    }
}
