//! "Pasar al móvil": copia playlists y discos de la biblioteca a un USB, una tarjeta o una
//! carpeta sincronizada.
//!
//! Por defecto los archivos se copian tal cual (calidad original), salvo los Opus, que muchos
//! reproductores MP3 y coches no leen y se pasan a MP3 (se puede desactivar). Si se pide ahorrar espacio,
//! ffmpeg convierte a AAC o MP3 solo lo que ocupa más que la calidad elegida, y lofty pasa las
//! etiquetas y una portada reducida.
//!
//! En el destino se deja `.music-downloader.json` con lo que ha copiado la app: así la siguiente
//! vez solo se pasa lo nuevo, y un archivo que no puso la app no se toca nunca.
//!
//! Las playlists propias juntan canciones de varias carpetas: cada una va en la suya, sin
//! duplicarla, y la lista queda en la raíz del destino. Es también donde las buscan reproductores
//! como el HiFi Walker H2, que no leen las que están junto a las canciones.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::File;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use lofty::config::WriteOptions;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::prelude::*;
use lofty::tag::Tag;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::download::{sanitize_folder, sidecar_path};
use crate::library::is_audio;

const MANIFEST: &str = ".music-downloader.json";
/// Cada cuántas canciones se guarda el manifiesto (escribir en un USB es lento).
const SAVE_EVERY: usize = 20;
/// Bitrates a los que se convierte, de menor a mayor.
const BITRATES: &[u32] = &[96, 128, 160, 192, 256, 320];
/// Por encima de esto, un .m4a es ALAC (sin pérdida) y no AAC.
const LOSSY_MAX_KBPS: u32 = 400;
/// Lado máximo de la portada en los archivos convertidos.
const COVER_SIZE: u32 = 600;
const COVER_BYTES: u64 = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Codec {
    Aac,
    Mp3,
}

/// Conversión para ahorrar espacio. Sin ella, se mantiene la calidad original.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct Shrink {
    pub codec: Codec,
    pub kbps: u32,
}

/// Cómo se pasa la música.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Quality {
    pub shrink: Option<Shrink>,
    /// Con calidad original, pasar a MP3 lo que esté en Opus.
    pub convert_opus: bool,
}

/// Sobrado para que no se note el paso de Opus (~130-160 kbps) a MP3.
const FROM_OPUS: Shrink = Shrink {
    codec: Codec::Mp3,
    kbps: 256,
};

#[derive(Debug, Clone, Deserialize)]
pub struct Song {
    pub path: String,
    pub title: String,
    pub artist: Option<String>,
    pub duration: Option<f64>,
    /// kbps.
    pub bitrate: Option<u32>,
    /// Carpeta de esta canción, si no va en la del grupo (playlists propias).
    #[serde(default)]
    pub folder: Option<String>,
}

/// Una playlist o un disco: va en su carpeta.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    /// Identifica al grupo aunque cambie de nombre.
    pub id: String,
    /// Carpeta dentro del destino, con "/" si lleva subcarpetas.
    pub folder: String,
    /// Dejar una lista .m3u8 junto a las canciones, con su orden.
    pub playlist: bool,
    /// Dejar una lista .m3u8 en la raíz del destino.
    pub root_list: bool,
    pub songs: Vec<Song>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Copy,
    Convert(Shrink),
}

impl Action {
    /// Cómo queda el archivo en el destino, para saber si ya está como se pide.
    fn label(self) -> String {
        match self {
            Action::Copy => "original".into(),
            Action::Convert(s) => match s.codec {
                Codec::Aac => format!("aac-{}", s.kbps),
                Codec::Mp3 => format!("mp3-{}", s.kbps),
            },
        }
    }
}

/// Qué hacer con una canción. Lo que ya está en el formato pedido y no lo supera se copia sin
/// recodificar, y nunca se usa un bitrate por encima de lo que aporta el original.
pub fn decide(ext: &str, bitrate: Option<u32>, quality: Quality) -> Action {
    let Some(want) = quality.shrink else {
        return if quality.convert_opus && ext == "opus" {
            Action::Convert(FROM_OPUS)
        } else {
            Action::Copy
        };
    };
    let lossless = matches!(ext, "flac" | "wav") || bitrate.is_some_and(|b| b > LOSSY_MAX_KBPS);
    if lossless {
        return Action::Convert(want);
    }
    let Some(b) = bitrate.filter(|b| *b > 0) else {
        return Action::Convert(want);
    };
    let same = match want.codec {
        Codec::Aac => matches!(ext, "m4a" | "aac"),
        Codec::Mp3 => ext == "mp3",
    };
    if same && b * 100 <= want.kbps * 105 {
        return Action::Copy;
    }
    let enough = BITRATES.iter().copied().find(|r| *r >= b);
    Action::Convert(Shrink {
        codec: want.codec,
        kbps: enough.map_or(want.kbps, |e| e.min(want.kbps)),
    })
}

/// Lo que la app sabe de un archivo que dejó en el destino.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Entry {
    /// Nombre del archivo, con extensión.
    file: String,
    size: u64,
    quality: String,
    source_size: u64,
    source_modified: u64,
    /// Nombre del original (las copias hechas con versiones anteriores no lo llevan).
    #[serde(default)]
    source: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Manifest {
    /// Por "carpeta/nombre" sin extensión.
    songs: BTreeMap<String, Entry>,
    /// Listas .m3u8 escritas por la app junto a las canciones.
    playlists: BTreeSet<String>,
    /// Listas de la raíz: nombre sin extensión → id de su grupo.
    root_lists: BTreeMap<String, String>,
}

impl Manifest {
    fn load(dest: &Path) -> Self {
        std::fs::read(dest.join(MANIFEST))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    /// Se escribe aparte y se renombra: si se quita el USB a medias, queda el anterior.
    fn save(&self, dest: &Path) -> io::Result<()> {
        let tmp = dest.join(format!("{MANIFEST}.tmp"));
        let mut f = File::create(&tmp)?;
        f.write_all(&serde_json::to_vec(self)?)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, dest.join(MANIFEST))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Status {
    Pending,
    /// Ya está como se pide, o hay un archivo con ese nombre que no puso la app.
    Present,
    /// Otro grupo de esta misma copia ya se encarga de ella.
    Repeated,
}

#[derive(Debug, Clone)]
struct Job {
    source: PathBuf,
    title: String,
    /// Carpeta dentro del destino.
    dir: PathBuf,
    /// Clave en el manifiesto.
    key: String,
    file: String,
    action: Action,
    status: Status,
    duration: Option<f64>,
    source_size: u64,
    source_modified: u64,
    /// Lo que ocupará (al convertir, estimado).
    bytes: u64,
    /// Copia anterior en otro formato, que se quita al terminar la nueva.
    replaces: Option<String>,
}

fn folder_parts(folder: &str) -> Vec<String> {
    folder
        .split(['/', '\\'])
        .filter(|p| !p.trim().is_empty())
        .map(sanitize_folder)
        .collect()
}

fn modified_ms(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

fn file_size(path: &Path) -> Option<u64> {
    std::fs::metadata(path)
        .ok()
        .filter(|m| m.is_file())
        .map(|m| m.len())
}

/// Dónde está una canción que ya pasó la app.
fn entry_path(dest: &Path, key: &str, entry: &Entry) -> PathBuf {
    let mut path: PathBuf = dest.join(key.split('/').collect::<PathBuf>());
    path.set_file_name(&entry.file);
    path
}

/// Decide qué se copia, qué se convierte y qué ya está. Un trabajo por canción, por grupos.
fn plan(dest: &Path, groups: &[Group], quality: Quality, manifest: &Manifest) -> Vec<Vec<Job>> {
    // Los USB suelen ir en FAT/exFAT, que no distingue mayúsculas.
    let mut taken: HashSet<String> = HashSet::new();
    // Las playlists propias pueden compartir canciones.
    let mut placed: HashMap<PathBuf, Job> = HashMap::new();
    groups
        .iter()
        .map(|g| {
            let group_parts = folder_parts(&g.folder);
            g.songs
                .iter()
                .filter_map(|song| {
                    let source = PathBuf::from(&song.path);
                    if !is_audio(&source) {
                        return None;
                    }
                    let ext = source.extension()?.to_string_lossy().to_lowercase();
                    if let Some(job) = placed.get(&source).filter(|_| song.folder.is_some()) {
                        return Some(Job {
                            status: Status::Repeated,
                            ..job.clone()
                        });
                    }
                    let action = decide(&ext, song.bitrate, quality);
                    let meta = std::fs::metadata(&source).ok();
                    let source_size = meta.as_ref().map_or(0, |m| m.len());
                    let source_modified = meta.as_ref().map_or(0, modified_ms);
                    let source_name = source.file_name()?.to_string_lossy().into_owned();
                    let base = sanitize_folder(&source.file_stem()?.to_string_lossy());
                    let wanted = song.folder.as_deref().map(folder_parts);
                    let mut parts = wanted.as_ref().unwrap_or(&group_parts).clone();

                    // Si ya se pasó dentro de otra carpeta (p. ej. con su disco), vale esa copia.
                    let elsewhere = wanted.as_ref().and_then(|_| {
                        manifest.songs.iter().find(|(key, e)| {
                            e.source_size == source_size
                                && e.source_modified == source_modified
                                && e.source.as_ref() == Some(&source_name)
                                && e.quality == action.label()
                                && !taken.contains(&key.to_lowercase())
                                && file_size(&entry_path(dest, key, e)) == Some(e.size)
                        })
                    });
                    let mut stem = base.clone();
                    let key = if let Some((key, _)) = elsewhere {
                        parts = key.split('/').map(String::from).collect();
                        stem = parts.pop()?;
                        taken.insert(key.to_lowercase());
                        key.clone()
                    } else {
                        let mut n = 2;
                        loop {
                            let key = [parts.as_slice(), &[stem.clone()]].concat().join("/");
                            // "Uno.flac" y "Uno.mp3" son dos canciones, aunque hoy solo se pase una.
                            let other = manifest
                                .songs
                                .get(&key)
                                .and_then(|e| e.source.as_ref())
                                .is_some_and(|s| {
                                    *s != source_name && source.with_file_name(s).is_file()
                                });
                            if !other && taken.insert(key.to_lowercase()) {
                                break key;
                            }
                            stem = format!("{base} ({n})");
                            n += 1;
                        }
                    };
                    let dir: PathBuf = parts.iter().collect();

                    let file = match action {
                        Action::Copy => format!("{stem}.{ext}"),
                        Action::Convert(s) => match s.codec {
                            Codec::Aac => format!("{stem}.m4a"),
                            Codec::Mp3 => format!("{stem}.mp3"),
                        },
                    };
                    let bytes = match (action, song.duration) {
                        (Action::Convert(s), Some(d)) => {
                            (d * f64::from(s.kbps) * 125.0) as u64 + COVER_BYTES
                        }
                        _ => source_size,
                    };

                    let folder = dest.join(&dir);
                    // Solo es "nuestro" si sigue como lo dejó la app.
                    let ours = manifest
                        .songs
                        .get(&key)
                        .filter(|e| file_size(&folder.join(&e.file)) == Some(e.size));
                    let same_file = ours.is_some_and(|e| e.file == file);
                    let up_to_date = ours.is_some_and(|e| {
                        e.file == file
                            && e.quality == action.label()
                            && e.source_size == source_size
                            && e.source_modified == source_modified
                    });
                    let foreign = !same_file && folder.join(&file).exists();
                    let job = Job {
                        source: source.clone(),
                        title: match &song.artist {
                            Some(a) => format!("{a} - {}", song.title),
                            None => song.title.clone(),
                        },
                        dir,
                        key,
                        status: if up_to_date || foreign {
                            Status::Present
                        } else {
                            Status::Pending
                        },
                        replaces: ours.filter(|_| !same_file).map(|e| e.file.clone()),
                        file,
                        action,
                        duration: song.duration,
                        source_size,
                        source_modified,
                        bytes,
                    };
                    placed.insert(source, job.clone());
                    Some(job)
                })
                .collect()
        })
        .collect()
}

#[derive(Debug)]
enum Failure {
    /// Falla esta canción; se sigue con las demás.
    Song(String),
    /// Falla el destino: no tiene sentido seguir.
    Fatal(String),
    Cancelled,
}

const DEST_GONE: &str = "No encuentro la carpeta de destino. ¿Se ha desconectado el USB?";

fn dest_error(dest: &Path, err: io::Error) -> Failure {
    if !dest.is_dir() {
        return Failure::Fatal(DEST_GONE.into());
    }
    match err.kind() {
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => {
            Failure::Fatal("No queda espacio en el destino".into())
        }
        io::ErrorKind::ReadOnlyFilesystem | io::ErrorKind::PermissionDenied => Failure::Fatal(
            "No se puede escribir en el destino: es de solo lectura o no tienes permiso".into(),
        ),
        _ => Failure::Song(format!("No se pudo escribir: {err}")),
    }
}

/// Copia el contenido y espera a que esté escrito de verdad (para poder quitar el USB). No usa
/// `fs::copy`, que en macOS arrastra atributos y llena los USB de archivos "._".
fn copy_file(dest: &Path, from: &Path, to: &Path, cancel: &AtomicBool) -> Result<u64, Failure> {
    let read_error = |e: io::Error| Failure::Song(format!("No se pudo leer: {e}"));
    let mut input = File::open(from).map_err(read_error)?;
    let mut output = File::create(to).map_err(|e| dest_error(dest, e))?;
    let mut buf = vec![0u8; 1024 * 1024];
    let mut total = 0;
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(Failure::Cancelled);
        }
        let n = input.read(&mut buf).map_err(read_error)?;
        if n == 0 {
            break;
        }
        output
            .write_all(&buf[..n])
            .map_err(|e| dest_error(dest, e))?;
        total += n as u64;
    }
    output.sync_all().map_err(|e| dest_error(dest, e))?;
    Ok(total)
}

pub fn ffmpeg_command(ffmpeg: &Path) -> Command {
    let mut cmd = Command::new(ffmpeg);
    cmd.stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Sin ventana de consola.
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

/// Solo el audio: las etiquetas y la portada las pone lofty (ffmpeg no las pasa bien desde Opus).
/// Si cambian estas opciones, hay que cambiarlas también en tests/smoke_ffmpeg.py.
pub fn convert_args(input: &Path, output: &Path, to: Shrink) -> Vec<String> {
    let (codec, muxer) = match to.codec {
        Codec::Aac => ("aac", "mp4"),
        Codec::Mp3 => ("libmp3lame", "mp3"),
    };
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i"]
        .map(String::from)
        .to_vec();
    args.push(input.to_string_lossy().into_owned());
    args.extend(
        [
            "-map",
            "0:a:0",
            "-vn",
            "-map_metadata",
            "-1",
            "-c:a",
            codec,
            "-b:a",
        ]
        .map(String::from),
    );
    args.push(format!("{}k", to.kbps));
    if to.codec == Codec::Aac {
        args.extend(["-movflags".into(), "+faststart".into()]);
    }
    args.extend(["-f".into(), muxer.into()]);
    args.push(output.to_string_lossy().into_owned());
    args
}

/// Portada en JPEG y más pequeña: las que incrusta yt-dlp son PNG de cerca de 1 MB.
pub fn cover_args(input: &Path) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-nostdin", "-i"]
        .map(String::from)
        .to_vec();
    args.push(input.to_string_lossy().into_owned());
    args.push("-vf".into());
    args.push(format!("scale=min({COVER_SIZE}\\,iw):-2"));
    args.extend(
        [
            "-frames:v",
            "1",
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

fn shrink_cover(ffmpeg: &Path, cover: &Picture, tmp: &Path) -> Option<Picture> {
    std::fs::write(tmp, cover.data()).ok()?;
    let out = ffmpeg_command(ffmpeg).args(cover_args(tmp)).output();
    let _ = std::fs::remove_file(tmp);
    let data = out.ok()?.stdout;
    let is_jpeg = data.starts_with(&[0xFF, 0xD8, 0xFF]);
    (is_jpeg && data.len() < cover.data().len()).then(|| {
        Picture::unchecked(data)
            .pic_type(PictureType::CoverFront)
            .mime_type(MimeType::Jpeg)
            .build()
    })
}

/// Pasa las etiquetas del original al archivo convertido.
fn copy_tags(ffmpeg: &Path, from: &Path, to: &Path, tmp: &Path) -> Result<(), String> {
    let source = lofty::read_from_path(from).map_err(|e| e.to_string())?;
    let Some(tag) = source.primary_tag().or_else(|| source.first_tag()) else {
        return Ok(());
    };
    let mut tag: Tag = tag.clone();
    let kind = lofty::read_from_path(to)
        .map_err(|e| e.to_string())?
        .primary_tag_type();
    tag.re_map(kind);
    let cover = tag
        .pictures()
        .iter()
        .find(|p| p.pic_type() == PictureType::CoverFront)
        .or_else(|| tag.pictures().first())
        .cloned();
    while !tag.pictures().is_empty() {
        tag.remove_picture(0);
    }
    if let Some(cover) = cover {
        let small = shrink_cover(ffmpeg, &cover, tmp);
        // Los móviles no muestran portadas WebP: si no se ha podido pasar a JPEG, mejor sin ella.
        let usable = matches!(cover.mime_type(), Some(MimeType::Jpeg | MimeType::Png));
        if let Some(p) = small.or(usable.then_some(cover)) {
            tag.push_picture(p);
        }
    }
    // ID3v2.3 es lo que entienden todos los coches y reproductores.
    tag.save_to_path(to, WriteOptions::default().use_id3v23(true))
        .map_err(|e| e.to_string())
}

fn convert(ffmpeg: &Path, from: &Path, to: &Path, shrink: Shrink) -> Result<(), Failure> {
    let out = ffmpeg_command(ffmpeg)
        .args(convert_args(from, to, shrink))
        .output()
        .map_err(|e| Failure::Song(format!("No se pudo convertir: {e}")))?;
    if !out.status.success() {
        let text = String::from_utf8_lossy(&out.stderr);
        let line = text.trim().lines().last().unwrap_or("error de ffmpeg");
        return Err(Failure::Song(format!("No se pudo convertir: {line}")));
    }
    copy_tags(ffmpeg, from, to, &to.with_extension("cover"))
        .map_err(|e| Failure::Song(format!("No se pudieron copiar las etiquetas: {e}")))
}

#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    done: usize,
    total: usize,
    /// Última canción terminada.
    title: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Failed {
    title: String,
    message: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Summary {
    /// Pasadas ahora.
    copied: usize,
    /// De esas, las que se han convertido.
    converted: usize,
    /// Ya estaban.
    present: usize,
    /// Listas .m3u8 escritas o actualizadas.
    lists: usize,
    failed: Vec<Failed>,
    cancelled: bool,
    /// Por qué se ha parado antes de acabar.
    stopped: Option<String>,
}

struct Context<'a> {
    dest: &'a Path,
    ffmpeg: &'a Path,
    /// Carpeta de este equipo para convertir antes de copiar al destino.
    tmp: &'a Path,
    cancel: &'a AtomicBool,
}

/// Copia o convierte una canción. Los USB van mal con varias escrituras a la vez, así que se
/// escribe de una en una (`manifest` hace de turno) aunque se convierta en paralelo.
fn run_job(cx: &Context, job: &Job, id: usize, manifest: &Mutex<Manifest>) -> Result<(), Failure> {
    let converted = match job.action {
        Action::Copy => None,
        Action::Convert(s) => {
            // Con su extensión, que es como lofty reconoce el formato.
            let ext = Path::new(&job.file).extension().unwrap_or_default();
            let out = cx.tmp.join(id.to_string()).with_extension(ext);
            let result = convert(cx.ffmpeg, &job.source, &out, s);
            if result.is_err() {
                let _ = std::fs::remove_file(&out);
            }
            result?;
            Some(out)
        }
    };

    let mut manifest = manifest.lock().unwrap_or_else(|e| e.into_inner());
    let result = (|| {
        if !cx.dest.is_dir() {
            // Sin esto, con el USB quitado se crearía la carpeta en el disco del equipo.
            return Err(Failure::Fatal(DEST_GONE.into()));
        }
        let folder = cx.dest.join(&job.dir);
        std::fs::create_dir_all(&folder).map_err(|e| dest_error(cx.dest, e))?;
        // Con nombre provisional: si se corta a medias no queda una canción rota.
        let part = folder.join(".mdl.part");
        let target = folder.join(&job.file);
        let from = converted.as_deref().unwrap_or(&job.source);
        let size = copy_file(cx.dest, from, &part, cx.cancel)
            .and_then(|size| {
                std::fs::rename(&part, &target).map_err(|e| dest_error(cx.dest, e))?;
                Ok(size)
            })
            .inspect_err(|_| {
                let _ = std::fs::remove_file(&part);
            })?;
        if let Some(old) = &job.replaces {
            let _ = std::fs::remove_file(folder.join(old));
        }
        manifest.songs.insert(
            job.key.clone(),
            Entry {
                file: job.file.clone(),
                size,
                quality: job.action.label(),
                source_size: job.source_size,
                source_modified: job.source_modified,
                source: job
                    .source
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned()),
            },
        );
        Ok(())
    })();
    if let Some(out) = converted {
        let _ = std::fs::remove_file(out);
    }
    result
}

/// Una lista .m3u8 que hay que dejar en el destino.
#[derive(Debug)]
struct List {
    kind: ListKind,
    path: PathBuf,
    text: String,
}

#[derive(Debug)]
enum ListKind {
    /// Junto a las canciones, con su clave en el manifiesto.
    Folder(String),
    /// En la raíz: nombre, id del grupo y nombre anterior si ha cambiado.
    Root {
        name: String,
        id: String,
        old: Option<String>,
    },
}

/// Texto de una lista. Con `simple`, solo las rutas y con "\\", como las hace foobar2000 (lo que
/// recomienda el fabricante del HiFi Walker H2): hay reproductores que se lían con lo demás.
fn list_text(jobs: &[&Job], from_root: bool, simple: bool) -> String {
    let mut text = String::from(if simple { "" } else { "#EXTM3U\n" });
    for job in jobs {
        let mut parts: Vec<String> = Vec::new();
        if from_root {
            parts.extend(job.dir.iter().map(|p| p.to_string_lossy().into_owned()));
        }
        parts.push(job.file.clone());
        if simple {
            text.push_str(&format!("{}\r\n", parts.join("\\")));
        } else {
            let seconds = job.duration.map_or(-1, |d| d.round() as i64);
            let title = job.title.replace(['\n', '\r'], " ");
            text.push_str(&format!("#EXTINF:{seconds},{title}\n{}\n", parts.join("/")));
        }
    }
    text
}

/// Nombre de la lista de un grupo en la raíz. No pisa la de otro grupo ni un archivo del usuario.
fn root_list_name(
    dest: &Path,
    wanted: &str,
    id: &str,
    manifest: &Manifest,
    used: &HashSet<String>,
) -> String {
    let mut name = wanted.to_string();
    let mut n = 2;
    loop {
        // Los USB no distinguen mayúsculas.
        let owner = manifest
            .root_lists
            .iter()
            .find(|(k, _)| k.to_lowercase() == name.to_lowercase())
            .map(|(_, id)| id.as_str());
        let free = match owner {
            Some(owner) => owner == id,
            None => !dest.join(format!("{name}.m3u8")).exists(),
        };
        if free && !used.contains(&name.to_lowercase()) {
            return name;
        }
        name = format!("{wanted} ({n})");
        n += 1;
    }
}

/// Listas de cada grupo que faltan o han cambiado. `there` dice qué canciones cuentan.
fn changed_lists(
    dest: &Path,
    groups: &[Group],
    planned: &[Vec<Job>],
    manifest: &Manifest,
    simple: bool,
    there: impl Fn(&Job) -> bool,
) -> Vec<List> {
    let mut lists = Vec::new();
    let mut used = HashSet::new();
    for (group, jobs) in groups.iter().zip(planned) {
        let jobs: Vec<&Job> = jobs.iter().filter(|j| there(j)).collect();
        let parts = folder_parts(&group.folder);
        let Some(name) = parts.last().filter(|_| !jobs.is_empty()) else {
            continue;
        };
        if group.playlist {
            let key = format!("{}/{name}.m3u8", parts.join("/"));
            let path = dest
                .join(parts.iter().collect::<PathBuf>())
                .join(format!("{name}.m3u8"));
            if manifest.playlists.contains(&key) || !path.exists() {
                lists.push(List {
                    kind: ListKind::Folder(key),
                    path,
                    text: list_text(&jobs, false, false),
                });
            }
        }
        if group.root_list {
            let name = root_list_name(dest, &parts.join(" - "), &group.id, manifest, &used);
            used.insert(name.to_lowercase());
            let old = manifest
                .root_lists
                .iter()
                .find(|(k, id)| **id == group.id && **k != name)
                .map(|(k, _)| k.clone());
            lists.push(List {
                path: dest.join(format!("{name}.m3u8")),
                text: list_text(&jobs, true, simple),
                kind: ListKind::Root {
                    name,
                    id: group.id.clone(),
                    old,
                },
            });
        }
    }
    lists.retain(|l| {
        matches!(l.kind, ListKind::Root { old: Some(_), .. })
            || std::fs::read(&l.path).ok().as_deref() != Some(l.text.as_bytes())
    });
    lists
}

fn write_list(dest: &Path, list: List, manifest: &mut Manifest) -> io::Result<()> {
    if let ListKind::Root { old: Some(old), .. } = &list.kind {
        // Primero se quita la anterior: si solo cambian las mayúsculas, en un USB es el mismo archivo.
        let _ = std::fs::remove_file(dest.join(format!("{old}.m3u8")));
        manifest.root_lists.remove(old);
    }
    let mut f = File::create(&list.path)?;
    f.write_all(list.text.as_bytes())?;
    f.sync_all()?;
    match list.kind {
        ListKind::Folder(key) => {
            manifest.playlists.insert(key);
        }
        ListKind::Root { name, id, .. } => {
            manifest.root_lists.insert(name, id);
        }
    }
    Ok(())
}

fn count(planned: &[Vec<Job>], status: Status) -> usize {
    planned
        .iter()
        .flatten()
        .filter(|j| j.status == status)
        .count()
}

fn run(
    cx: &Context,
    groups: &[Group],
    quality: Quality,
    simple_lists: bool,
    on_progress: &(dyn Fn(Progress) + Sync),
) -> Summary {
    let manifest = Manifest::load(cx.dest);
    let planned = plan(cx.dest, groups, quality, &manifest);
    let pending: Vec<&Job> = planned
        .iter()
        .flatten()
        .filter(|j| j.status == Status::Pending)
        .collect();
    let total = pending.len();
    let summary = Mutex::new(Summary {
        present: count(&planned, Status::Present),
        ..Default::default()
    });
    let manifest = Mutex::new(manifest);
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let stop = AtomicBool::new(false);
    let converts = pending.iter().any(|j| j.action != Action::Copy);
    let workers = if converts {
        std::thread::available_parallelism().map_or(2, |n| n.get().clamp(1, 4))
    } else {
        1
    };

    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                while !stop.load(Ordering::Relaxed) && !cx.cancel.load(Ordering::Relaxed) {
                    let id = next.fetch_add(1, Ordering::Relaxed);
                    let Some(job) = pending.get(id) else { break };
                    let result = run_job(cx, job, id, &manifest);
                    {
                        let mut s = summary.lock().unwrap_or_else(|e| e.into_inner());
                        match result {
                            Ok(()) => {
                                s.copied += 1;
                                s.converted += usize::from(job.action != Action::Copy);
                            }
                            Err(Failure::Song(message)) => s.failed.push(Failed {
                                title: job.title.clone(),
                                message,
                            }),
                            Err(Failure::Fatal(message)) => {
                                s.stopped = Some(message);
                                stop.store(true, Ordering::Relaxed);
                                break;
                            }
                            Err(Failure::Cancelled) => break,
                        }
                    }
                    let n = done.fetch_add(1, Ordering::Relaxed) + 1;
                    on_progress(Progress {
                        done: n,
                        total,
                        title: job.title.clone(),
                    });
                    if n % SAVE_EVERY == 0 {
                        let m = manifest.lock().unwrap_or_else(|e| e.into_inner());
                        let _ = m.save(cx.dest);
                    }
                }
            });
        }
    });

    let mut summary = summary.into_inner().unwrap_or_else(|e| e.into_inner());
    let mut manifest = manifest.into_inner().unwrap_or_else(|e| e.into_inner());
    summary.cancelled = cx.cancel.load(Ordering::Relaxed) && done.load(Ordering::Relaxed) < total;
    if cx.dest.is_dir() {
        let mut result = Ok(());
        let lists = changed_lists(cx.dest, groups, &planned, &manifest, simple_lists, |j| {
            cx.dest.join(&j.dir).join(&j.file).is_file()
        });
        for list in lists {
            let written = write_list(cx.dest, list, &mut manifest);
            summary.lists += usize::from(written.is_ok());
            result = result.and(written);
        }
        // Primero el manifiesto: sin él, la próxima vez no se sabría qué ha puesto la app.
        if let Err(e) = manifest.save(cx.dest).and(result) {
            summary.stopped.get_or_insert(match dest_error(cx.dest, e) {
                Failure::Fatal(m) | Failure::Song(m) => m,
                Failure::Cancelled => String::new(),
            });
        }
    }
    summary
}

/// El destino tiene que existir y estar fuera de la biblioteca (si no, saldría todo repetido).
fn check_dest(dest: &str, library: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(dest);
    if !path.is_dir() {
        return Err(DEST_GONE.into());
    }
    if let (Ok(d), Ok(l)) = (path.canonicalize(), Path::new(library).canonicalize()) {
        if d.starts_with(&l) {
            return Err("Elige una carpeta que no esté dentro de tu biblioteca".into());
        }
    }
    Ok(path)
}

#[derive(Debug, Serialize)]
pub struct Plan {
    /// Canciones por pasar.
    pending: usize,
    /// De esas, las que se convertirán.
    converted: usize,
    present: usize,
    /// Listas .m3u8 que faltan o han cambiado.
    lists: usize,
    /// Lo que ocuparán (aproximado si se convierten).
    bytes: u64,
    /// Espacio libre en el destino, si se sabe.
    free: Option<u64>,
}

/// Qué pasaría con lo elegido, sin tocar nada.
#[tauri::command]
pub async fn transfer_plan(
    dest: String,
    library: String,
    groups: Vec<Group>,
    quality: Quality,
    simple_lists: bool,
) -> Result<Plan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dest = check_dest(&dest, &library)?;
        let manifest = Manifest::load(&dest);
        let planned = plan(&dest, &groups, quality, &manifest);
        let lists = changed_lists(&dest, &groups, &planned, &manifest, simple_lists, |j| {
            j.source_size > 0
        });
        let pending: Vec<&Job> = planned
            .iter()
            .flatten()
            .filter(|j| j.status == Status::Pending)
            .collect();
        Ok(Plan {
            pending: pending.len(),
            converted: pending.iter().filter(|j| j.action != Action::Copy).count(),
            present: count(&planned, Status::Present),
            lists: lists.len(),
            bytes: pending.iter().map(|j| j.bytes).sum(),
            free: fs4::available_space(&dest).ok(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// La copia en curso (solo una a la vez) y cómo cancelarla.
#[derive(Default)]
pub struct Transfer(Mutex<Option<Arc<AtomicBool>>>);

#[tauri::command]
pub async fn transfer_start(
    app: AppHandle,
    state: State<'_, Transfer>,
    dest: String,
    library: String,
    groups: Vec<Group>,
    quality: Quality,
    simple_lists: bool,
    on_progress: Channel<Progress>,
) -> Result<Summary, String> {
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut current = state.0.lock().unwrap_or_else(|e| e.into_inner());
        if current.is_some() {
            return Err("Ya se está pasando música".into());
        }
        *current = Some(cancel.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        let dest = check_dest(&dest, &library)?;
        let tmp = app
            .path()
            .app_cache_dir()
            .map_err(|e| e.to_string())?
            .join("transfer");
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let cx = Context {
            dest: &dest,
            ffmpeg: &sidecar_path("ffmpeg")?,
            tmp: &tmp,
            cancel: &cancel,
        };
        let summary = run(&cx, &groups, quality, simple_lists, &|p| {
            let _ = on_progress.send(p);
        });
        let _ = std::fs::remove_dir_all(&tmp);
        Ok(summary)
    })
    .await
    .map_err(|e| e.to_string());
    *state.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    result?
}

#[tauri::command]
pub fn transfer_cancel(state: State<'_, Transfer>) {
    if let Some(cancel) = &*state.0.lock().unwrap_or_else(|e| e.into_inner()) {
        cancel.store(true, Ordering::Relaxed);
    }
}

/// Abre la carpeta de destino en el Finder o el explorador.
#[tauri::command]
pub fn transfer_open(app: AppHandle, dest: String) -> Result<(), String> {
    if !Path::new(&dest).is_dir() {
        return Err(DEST_GONE.into());
    }
    app.opener()
        .open_path(dest, None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const AAC: Shrink = Shrink {
        codec: Codec::Aac,
        kbps: 192,
    };
    const MP3: Shrink = Shrink {
        codec: Codec::Mp3,
        kbps: 192,
    };

    const ORIGINAL: Quality = Quality {
        shrink: None,
        convert_opus: false,
    };
    fn shrink(s: Shrink) -> Quality {
        Quality {
            shrink: Some(s),
            ..ORIGINAL
        }
    }

    #[test]
    fn keeps_the_original_unless_asked() {
        assert_eq!(decide("flac", Some(900), ORIGINAL), Action::Copy);
        assert_eq!(decide("opus", Some(130), ORIGINAL), Action::Copy);
    }

    #[test]
    fn converts_only_opus_for_mp3_players() {
        let q = Quality {
            convert_opus: true,
            ..ORIGINAL
        };
        assert_eq!(decide("opus", Some(130), q), Action::Convert(FROM_OPUS));
        for ext in ["flac", "m4a", "mp3", "ogg", "wav"] {
            assert_eq!(decide(ext, Some(130), q), Action::Copy);
        }
        // Si además se pide ahorrar espacio, manda el formato elegido.
        let q = Quality {
            shrink: Some(AAC),
            ..q
        };
        assert_eq!(
            decide("opus", Some(130), q),
            Action::Convert(Shrink { kbps: 160, ..AAC })
        );
    }

    #[test]
    fn converts_only_what_saves_space() {
        // Sin pérdida (también ALAC, que va en .m4a): a la calidad elegida.
        assert_eq!(decide("flac", Some(900), shrink(AAC)), Action::Convert(AAC));
        assert_eq!(decide("m4a", Some(850), shrink(AAC)), Action::Convert(AAC));
        // Ya está en ese formato y no ocupa más: tal cual.
        assert_eq!(decide("m4a", Some(129), shrink(AAC)), Action::Copy);
        assert_eq!(decide("mp3", Some(192), shrink(MP3)), Action::Copy);
        assert_eq!(decide("mp3", Some(320), shrink(MP3)), Action::Convert(MP3));
        // Con pérdida en otro formato: sin inflarlo por encima del original.
        assert_eq!(
            decide("opus", Some(130), shrink(AAC)),
            Action::Convert(Shrink { kbps: 160, ..AAC })
        );
        assert_eq!(decide("opus", None, shrink(AAC)), Action::Convert(AAC));
    }

    /// Carpeta temporal que se borra al acabar.
    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("mdl-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            for sub in ["lib/Verano", "usb", "tmp"] {
                std::fs::create_dir_all(dir.join(sub)).unwrap();
            }
            Temp(dir)
        }
        fn path(&self, p: &str) -> PathBuf {
            self.0.join(p)
        }
        fn song(&self, name: &str, bitrate: u32) -> Song {
            Song {
                path: self.path("lib/Verano").join(name).to_string_lossy().into(),
                title: "Canción".into(),
                artist: Some("Artista".into()),
                duration: Some(3.0),
                bitrate: Some(bitrate),
                folder: None,
            }
        }
        fn write(&self, name: &str, data: &str) -> Song {
            std::fs::write(self.path("lib/Verano").join(name), data).unwrap();
            self.song(name, 900)
        }
        fn run(&self, songs: &[Song], quality: Quality, cancel: bool) -> Summary {
            let group = Group {
                id: "f:Verano".into(),
                folder: "Verano".into(),
                playlist: true,
                root_list: false,
                songs: songs.to_vec(),
            };
            self.run_groups(&[group], quality, cancel)
        }
        /// Una playlist propia con canciones de la carpeta "Verano".
        fn own(&self, id: &str, name: &str, songs: &[Song]) -> Group {
            let songs = songs.iter().map(|s| Song {
                folder: Some("Verano".into()),
                ..s.clone()
            });
            Group {
                id: id.into(),
                folder: name.into(),
                playlist: false,
                root_list: true,
                songs: songs.collect(),
            }
        }
        fn run_groups(&self, groups: &[Group], quality: Quality, cancel: bool) -> Summary {
            run(
                &Context {
                    dest: &self.path("usb"),
                    ffmpeg: &ffmpeg(),
                    tmp: &self.path("tmp"),
                    cancel: &AtomicBool::new(cancel),
                },
                groups,
                quality,
                true,
                &|_| {},
            )
        }
        fn usb(&self) -> Vec<String> {
            let mut names: Vec<String> = std::fs::read_dir(self.path("usb/Verano"))
                .map(|d| {
                    d.map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                        .collect()
                })
                .unwrap_or_default();
            names.sort();
            names
        }
        fn read(&self, name: &str) -> String {
            std::fs::read_to_string(self.path("usb/Verano").join(name)).unwrap()
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// El ffmpeg que viaja con la app. Se usa el de `binaries` porque la copia que deja
    /// tauri-build en `target` no está si `target` viene de la caché de CI.
    fn ffmpeg() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!(
            "binaries/ffmpeg-{}{}",
            env!("TAURI_ENV_TARGET_TRIPLE"),
            std::env::consts::EXE_SUFFIX
        ))
    }

    #[test]
    fn copies_as_is_and_only_what_is_new() {
        let t = Temp::new("copy");
        let a = t.write("01 - Uno.flac", "uno");
        let s = t.run(std::slice::from_ref(&a), ORIGINAL, false);
        assert_eq!((s.copied, s.converted, s.present), (1, 0, 0));
        assert_eq!(t.read("01 - Uno.flac"), "uno");
        assert_eq!(
            t.read("Verano.m3u8"),
            "#EXTM3U\n#EXTINF:3,Artista - Canción\n01 - Uno.flac\n"
        );

        let b = t.write("02 - Dos.flac", "dos");
        let s = t.run(&[a.clone(), b.clone()], ORIGINAL, false);
        assert_eq!((s.copied, s.present), (1, 1));
        assert!(t.read("Verano.m3u8").ends_with("02 - Dos.flac\n"));

        // Si cambia el original, se actualiza la copia.
        t.write("01 - Uno.flac", "uno nuevo");
        let s = t.run(&[a, b], ORIGINAL, false);
        assert_eq!((s.copied, s.present), (1, 1));
        assert_eq!(t.read("01 - Uno.flac"), "uno nuevo");
        assert_eq!(t.usb(), ["01 - Uno.flac", "02 - Dos.flac", "Verano.m3u8"]);
    }

    #[test]
    fn never_touches_files_it_did_not_write() {
        let t = Temp::new("foreign");
        let a = t.write("Uno.flac", "de la app");
        std::fs::create_dir_all(t.path("usb/Verano")).unwrap();
        std::fs::write(t.path("usb/Verano/Uno.flac"), "del usuario").unwrap();
        std::fs::write(t.path("usb/Verano/Verano.m3u8"), "del usuario").unwrap();
        let s = t.run(&[a], ORIGINAL, false);
        assert_eq!((s.copied, s.present), (0, 1));
        assert_eq!(t.read("Uno.flac"), "del usuario");
        assert_eq!(t.read("Verano.m3u8"), "del usuario");
    }

    #[test]
    fn same_names_do_not_overwrite_each_other() {
        let t = Temp::new("names");
        let a = t.write("Uno.flac", "a");
        let b = t.write("Uno.mp3", "b");
        assert_eq!(t.run(&[a, b], ORIGINAL, false).copied, 2);
        assert_eq!(t.usb(), ["Uno (2).mp3", "Uno.flac", "Verano.m3u8"]);
    }

    #[test]
    fn own_playlists_share_songs_and_go_to_the_root() {
        let t = Temp::new("own");
        let root = |name: &str| std::fs::read_to_string(t.path("usb").join(name));
        let (a, b) = (t.write("Uno.flac", "a"), t.write("Dos.flac", "bb"));
        let fav = t.own("fav", "Favoritas", &[b.clone(), a.clone()]);
        let car = t.own("1", "Coche", std::slice::from_ref(&a));
        let s = t.run_groups(&[fav.clone(), car], ORIGINAL, false);
        assert_eq!((s.copied, s.present, s.lists), (2, 0, 2));
        assert_eq!(t.usb(), ["Dos.flac", "Uno.flac"]);
        assert_eq!(
            root("Favoritas.m3u8").unwrap(),
            "Verano\\Dos.flac\r\nVerano\\Uno.flac\r\n"
        );
        assert_eq!(root("Coche.m3u8").unwrap(), "Verano\\Uno.flac\r\n");

        // Sin cambios no se escribe nada; si cambia el orden, solo la lista.
        let s = t.run_groups(std::slice::from_ref(&fav), ORIGINAL, false);
        assert_eq!((s.copied, s.present, s.lists), (0, 2, 0));
        let fav = t.own("fav", "Favoritas", &[a.clone(), b]);
        let s = t.run_groups(&[fav], ORIGINAL, false);
        assert_eq!((s.copied, s.lists), (0, 1));
        assert!(root("Favoritas.m3u8").unwrap().starts_with("Verano\\Uno"));

        // Al cambiarle el nombre no queda la vieja, y no se pisa la de otra ni la del usuario.
        std::fs::write(t.path("usb/Mías.m3u8"), "del usuario").unwrap();
        let songs = std::slice::from_ref(&a);
        t.run_groups(&[t.own("1", "Mías", songs)], ORIGINAL, false);
        t.run_groups(&[t.own("2", "Favoritas", songs)], ORIGINAL, false);
        assert!(root("Coche.m3u8").is_err());
        assert_eq!(root("Mías.m3u8").unwrap(), "del usuario");
        assert_eq!(root("Mías (2).m3u8").unwrap(), "Verano\\Uno.flac\r\n");
        assert!(root("Favoritas.m3u8").unwrap().contains("Dos"));
        assert!(!root("Favoritas (2).m3u8").unwrap().contains("Dos"));
    }

    #[test]
    fn own_playlists_use_the_copy_passed_with_the_album() {
        let t = Temp::new("album");
        let a = t.write("Uno.flac", "a");
        let album = Group {
            id: "a:x".into(),
            folder: "Artista - Disco".into(),
            playlist: true,
            root_list: false,
            songs: vec![a.clone()],
        };
        t.run_groups(&[album], ORIGINAL, false);
        let s = t.run_groups(&[t.own("fav", "Favoritas", &[a])], ORIGINAL, false);
        assert_eq!((s.copied, s.present), (0, 1));
        assert!(t.usb().is_empty());
        assert_eq!(
            std::fs::read_to_string(t.path("usb/Favoritas.m3u8")).unwrap(),
            "Artista - Disco\\Uno.flac\r\n"
        );
    }

    #[test]
    fn part_of_a_folder_does_not_replace_a_song_with_the_same_name() {
        let t = Temp::new("partial");
        let (a, b) = (t.write("Uno.flac", "a"), t.write("Uno.mp3", "b"));
        t.run(&[a, b.clone()], ORIGINAL, false);
        let s = t.run_groups(&[t.own("fav", "Favoritas", &[b])], ORIGINAL, false);
        assert_eq!((s.copied, s.present), (0, 1));
        assert_eq!(t.read("Uno.flac"), "a");
        assert_eq!(
            std::fs::read_to_string(t.path("usb/Favoritas.m3u8")).unwrap(),
            "Verano\\Uno (2).mp3\r\n"
        );
    }

    #[test]
    fn a_missing_song_does_not_stop_the_rest() {
        let t = Temp::new("missing");
        let songs = [t.song("No está.flac", 900), t.write("Uno.flac", "a")];
        let s = t.run(&songs, ORIGINAL, false);
        assert_eq!((s.copied, s.failed.len()), (1, 1));
        assert!(s.stopped.is_none());
        assert_eq!(t.usb(), ["Uno.flac", "Verano.m3u8"]);
    }

    #[test]
    fn stops_if_the_usb_is_gone_or_it_is_cancelled() {
        let t = Temp::new("gone");
        let songs = [t.write("Uno.flac", "a"), t.write("Dos.flac", "b")];
        let s = t.run(&songs, ORIGINAL, true);
        assert!(s.cancelled && s.copied == 0);
        std::fs::remove_dir_all(t.path("usb")).unwrap();
        let s = t.run(&songs, ORIGINAL, false);
        assert_eq!(s.stopped.as_deref(), Some(DEST_GONE));
        assert!(!t.path("usb").exists());
    }

    #[test]
    fn destination_inside_the_library_is_rejected() {
        let t = Temp::new("inside");
        let s = |p: &str| t.path(p).to_string_lossy().into_owned();
        assert!(check_dest(&s("lib/Verano"), &s("lib")).is_err());
        assert!(check_dest(&s("nada"), &s("lib")).is_err());
        assert!(check_dest(&s("usb"), &s("lib")).is_ok());
    }

    #[test]
    fn converts_flac_with_tags_and_a_small_cover() {
        converts_with_tags_and_a_small_cover("flac", "audio.m4a", "flac");
    }

    #[test]
    fn converts_opus_with_tags_and_a_small_cover() {
        converts_with_tags_and_a_small_cover("opus", "audio.webm", "copy");
    }

    /// Con el ffmpeg de verdad: etiquetas y portada PNG grande → AAC y MP3.
    fn converts_with_tags_and_a_small_cover(ext: &str, fixture: &str, codec: &str) {
        let t = Temp::new(ext);
        let fixtures = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures");
        let source = t.path(&format!("lib/Verano/01 - Artista - Canción.{ext}"));
        let ok = Command::new(ffmpeg())
            .args(["-loglevel", "error", "-y", "-i"])
            .arg(fixtures.join(fixture))
            .args(["-map", "0:a:0", "-c:a", codec])
            .arg(&source)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let png = t.path("tmp/cover.png");
        let ok = Command::new(ffmpeg())
            .args(["-loglevel", "error", "-y", "-i"])
            .arg(fixtures.join("cover.jpg"))
            .args(["-vf", "scale=1000:1000", "-c:v", "png"])
            .arg(&png)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let kind = lofty::read_from_path(&source).unwrap().primary_tag_type();
        let mut tag = Tag::new(kind);
        tag.set_title("Canción".into());
        tag.set_artist("Artista".into());
        tag.set_album("Álbum".into());
        tag.set_track(7);
        tag.insert_text(ItemKey::RecordingDate, "2024-05-01".into());
        let big = std::fs::read(&png).unwrap();
        tag.push_picture(
            Picture::unchecked(big.clone())
                .pic_type(PictureType::CoverFront)
                .mime_type(MimeType::Png)
                .build(),
        );
        tag.save_to_path(&source, WriteOptions::default()).unwrap();

        let song = t.song(&format!("01 - Artista - Canción.{ext}"), 900);
        let songs = std::slice::from_ref(&song);
        t.run(songs, ORIGINAL, false);
        for (to, file) in [
            (AAC, "01 - Artista - Canción.m4a"),
            (MP3, "01 - Artista - Canción.mp3"),
        ] {
            let s = t.run(songs, shrink(to), false);
            assert_eq!((s.copied, s.converted), (1, 1), "{:?}", s.failed);
            // La copia en el formato anterior se sustituye: no quedan las dos.
            assert_eq!(t.usb(), [file, "Verano.m3u8"]);

            let out = lofty::read_from_path(t.path("usb/Verano").join(file)).unwrap();
            assert!(out.properties().duration().as_secs_f64() > 0.5);
            let tag = out.primary_tag().unwrap();
            assert_eq!(tag.title().as_deref(), Some("Canción"));
            assert_eq!(tag.artist().as_deref(), Some("Artista"));
            assert_eq!(tag.album().as_deref(), Some("Álbum"));
            assert_eq!(tag.track(), Some(7));
            assert_eq!(tag.date().map(|d| d.year), Some(2024));
            let cover = &tag.pictures()[0];
            assert_eq!(cover.mime_type(), Some(&MimeType::Jpeg));
            assert!(cover.data().len() < big.len());
        }
        // Otra vez igual: nada que hacer.
        assert_eq!(t.run(songs, shrink(MP3), false).present, 1);
        assert_eq!(std::fs::read_dir(t.path("tmp")).unwrap().count(), 1); // solo cover.png
    }
}
