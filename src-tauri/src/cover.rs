//! Cambia la portada incrustada por la carátula original de Spotify o Tidal.
//!
//! yt-dlp ya ha guardado la miniatura de YouTube; aquí se descarga la carátula y ffmpeg rehace el
//! archivo copiando el audio y los metadatos tal cual, sin recodificar. Solo en MP3, FLAC y M4A
//! (ALAC/AAC): ffmpeg no sabe poner portada en Opus/Ogg, y ahí se queda la de YouTube.

use std::path::{Path, PathBuf};
use std::time::Duration;

use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;

use crate::download::sidecar_path;

/// Formato de salida de ffmpeg para cada extensión que admite portada.
pub fn muxer(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_lowercase();
    match ext.as_str() {
        "mp3" => Some("mp3"),
        "flac" => Some("flac"),
        "m4a" | "mp4" => Some("mp4"),
        _ => None,
    }
}

/// Argumentos de ffmpeg: audio y metadatos del original, imagen nueva como portada.
pub fn ffmpeg_args(audio: &Path, image: &Path, out: &Path, muxer: &str) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-y", "-i"]
        .map(String::from)
        .to_vec();
    args.push(audio.to_string_lossy().into_owned());
    args.push("-i".into());
    args.push(image.to_string_lossy().into_owned());
    args.extend(
        [
            "-map",
            "0:a",
            "-map",
            "1:v:0",
            "-c",
            "copy",
            "-map_metadata",
            "0",
            "-disposition:v:0",
            "attached_pic",
            "-metadata:s:v",
            "title=Album cover",
            "-metadata:s:v",
            "comment=Cover (front)",
        ]
        .map(String::from),
    );
    if muxer == "mp3" {
        args.extend(["-id3v2_version".into(), "3".into()]);
    }
    args.extend(["-f".into(), muxer.into()]);
    args.push(out.to_string_lossy().into_owned());
    args
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// Descarga una imagen, sin comprobar el formato.
pub fn fetch(url: &str) -> Result<Vec<u8>, String> {
    let agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .build()
        .new_agent();
    let mut resp = agent.get(url).call().map_err(|e| e.to_string())?;
    resp.body_mut()
        .with_config()
        .limit(15 * 1024 * 1024)
        .read_to_vec()
        .map_err(|e| e.to_string())
}

fn download(url: &str) -> Result<Vec<u8>, String> {
    let bytes = fetch(url)?;
    // Solo JPEG o PNG, que es lo que dan Spotify y Tidal.
    let is_image = bytes.starts_with(&[0xFF, 0xD8, 0xFF]) || bytes.starts_with(b"\x89PNG");
    if is_image {
        Ok(bytes)
    } else {
        Err("La carátula no es una imagen".into())
    }
}

pub async fn replace(app: &AppHandle, audio: &str, url: &str) -> Result<(), String> {
    let audio = PathBuf::from(audio);
    let muxer = muxer(&audio).ok_or("Formato sin portada")?;
    let url = url.to_string();
    let bytes = tauri::async_runtime::spawn_blocking(move || download(&url))
        .await
        .map_err(|e| e.to_string())??;

    let image = with_suffix(&audio, ".cover.img");
    let out = with_suffix(&audio, ".cover.tmp");
    std::fs::write(&image, bytes).map_err(|e| e.to_string())?;
    let result = async {
        let output = app
            .shell()
            .command(sidecar_path("ffmpeg")?)
            .args(ffmpeg_args(&audio, &image, &out, muxer))
            .output()
            .await
            .map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned());
        }
        std::fs::rename(&out, &audio).map_err(|e| e.to_string())
    }
    .await;
    let _ = std::fs::remove_file(&image);
    let _ = std::fs::remove_file(&out);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_formats_with_cover_support() {
        assert_eq!(muxer(Path::new("/m/a.MP3")), Some("mp3"));
        assert_eq!(muxer(Path::new("/m/a.m4a")), Some("mp4"));
        assert_eq!(muxer(Path::new("/m/a.flac")), Some("flac"));
        assert_eq!(muxer(Path::new("/m/a.opus")), None);
        assert_eq!(muxer(Path::new("/m/a.wav")), None);
    }

    #[test]
    fn copies_audio_and_tags() {
        let args = ffmpeg_args(
            Path::new("a.mp3"),
            Path::new("c.jpg"),
            Path::new("o"),
            "mp3",
        );
        assert!(args.windows(2).any(|w| w == ["-map", "0:a"]));
        assert!(args.windows(2).any(|w| w == ["-c", "copy"]));
        assert!(args.windows(2).any(|w| w == ["-id3v2_version", "3"]));
        assert_eq!(&args[args.len() - 3..], ["-f", "mp3", "o"]);
    }
}
