//! Averigua si una URL es una canción suelta o una playlist, sin descargar nada.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

use crate::download::{cookies_args, js_runtime_args, ytdlp};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub url: String,
    pub title: Option<String>,
    /// Posición en la playlist, empezando en 1.
    pub index: u32,
    pub duration: Option<f64>,
    pub artist: Option<String>,
    pub thumbnail: Option<String>,
    /// Viene de un canal "Artista - Topic": la versión oficial de YouTube Music.
    pub topic: bool,
}

/// El mejor audio que ofrece la web, para saber si merece la pena convertir a un formato sin pérdida.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceAudio {
    /// Nombre legible: "Opus", "AAC", "FLAC"…
    pub codec: String,
    pub kbps: Option<u32>,
    pub lossless: bool,
    /// La mejor evitando Opus, si hay alguna.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compatible: Option<Box<SourceAudio>>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Resolved {
    #[serde(rename_all = "camelCase")]
    Single {
        url: String,
        title: Option<String>,
        duration: Option<f64>,
        artist: Option<String>,
        thumbnail: Option<String>,
        topic: bool,
        source: Option<SourceAudio>,
    },
    #[serde(rename_all = "camelCase")]
    Playlist {
        title: Option<String>,
        thumbnail: Option<String>,
        entries: Vec<Entry>,
    },
}

fn str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_string)
}

/// Artista tal y como lo da la web, o en su defecto el canal (sin el " - Topic" de YouTube Music).
fn artist(v: &Value) -> Option<String> {
    let raw = ["artist", "creator", "channel", "uploader"]
        .iter()
        .find_map(|k| str_field(v, k))?;
    Some(raw.trim_end_matches(" - Topic").to_string())
}

fn is_topic(v: &Value) -> bool {
    ["channel", "uploader"]
        .iter()
        .any(|k| str_field(v, k).is_some_and(|c| c.ends_with(" - Topic")))
}

fn codec_name(acodec: &str) -> (String, bool) {
    let base = acodec.split('.').next().unwrap_or(acodec).to_lowercase();
    let (name, lossless) = match base.as_str() {
        "opus" => ("Opus", false),
        "mp4a" | "aac" => ("AAC", false),
        "mp3" => ("MP3", false),
        "vorbis" => ("Vorbis", false),
        "ec-3" | "eac3" => ("Dolby Digital Plus", false),
        "ac-3" | "ac3" => ("Dolby Digital", false),
        "flac" => ("FLAC", true),
        "alac" => ("ALAC", true),
        "wav" | "pcm" => ("PCM", true),
        _ if base.starts_with("pcm") => ("PCM", true),
        _ => return (acodec.to_string(), false),
    };
    (name.to_string(), lossless)
}

/// Mejor pista de audio entre los formatos, y la mejor que se bajaría evitando Opus.
fn source_audio(v: &Value) -> Option<SourceAudio> {
    let formats = v.get("formats")?.as_array()?;
    let mut source = best_audio(formats, |_| true)?;
    // Los mismos códecs que descarta el formato "compatible" (ver `download.rs`).
    source.compatible = best_audio(formats, |c| {
        !c.contains("opus") && !c.starts_with("ec-3") && !c.starts_with("ac-3")
    })
    .map(Box::new);
    Some(source)
}

/// La de más bitrate, prefiriendo las que son solo audio.
fn best_audio(formats: &[Value], accepts: impl Fn(&str) -> bool) -> Option<SourceAudio> {
    let best = formats
        .iter()
        .filter(|f| str_field(f, "acodec").is_some_and(|c| c != "none" && accepts(&c)))
        .max_by(|a, b| {
            let key = |f: &Value| {
                let audio_only = str_field(f, "vcodec").is_none_or(|c| c == "none");
                (
                    audio_only,
                    f.get("abr").and_then(Value::as_f64).unwrap_or(0.0),
                )
            };
            let (ka, kb) = (key(a), key(b));
            ka.0.cmp(&kb.0).then(ka.1.total_cmp(&kb.1))
        })?;
    let (codec, lossless) = codec_name(&str_field(best, "acodec")?);
    let kbps = best
        .get("abr")
        .and_then(Value::as_f64)
        .filter(|k| *k > 0.0)
        .map(|k| k.round() as u32);
    Some(SourceAudio {
        codec,
        kbps,
        lossless,
        compatible: None,
    })
}

/// Miniatura más grande disponible. En las playlists "planas" de YouTube solo viene la lista.
fn thumbnail(v: &Value) -> Option<String> {
    str_field(v, "thumbnail").or_else(|| {
        v.get("thumbnails")?
            .as_array()?
            .iter()
            .filter_map(|t| {
                Some((
                    t.get("width").and_then(Value::as_u64).unwrap_or(0),
                    str_field(t, "url")?,
                ))
            })
            .max_by_key(|(w, _)| *w)
            .map(|(_, url)| url)
    })
}

/// Interpreta la salida de `yt-dlp --flat-playlist -J`.
pub fn parse_info(original_url: &str, json: &str) -> Result<Resolved, String> {
    let info: Value =
        serde_json::from_str(json).map_err(|e| format!("Respuesta de yt-dlp no válida: {e}"))?;

    let is_playlist = info.get("_type").and_then(Value::as_str) == Some("playlist");
    if !is_playlist {
        return Ok(Resolved::Single {
            url: str_field(&info, "webpage_url").unwrap_or_else(|| original_url.to_string()),
            title: str_field(&info, "title"),
            duration: info.get("duration").and_then(Value::as_f64),
            artist: artist(&info),
            thumbnail: thumbnail(&info),
            topic: is_topic(&info),
            source: source_audio(&info),
        });
    }

    let entries = parse_entries(&info);
    if entries.is_empty() {
        return Err("La playlist está vacía o es privada".into());
    }

    Ok(Resolved::Playlist {
        title: str_field(&info, "title"),
        thumbnail: thumbnail(&info),
        entries,
    })
}

pub fn parse_entries(info: &Value) -> Vec<Entry> {
    info.get("entries")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter(|e| !e.is_null())
                .filter_map(|e| {
                    let url = str_field(e, "url").or_else(|| str_field(e, "webpage_url"))?;
                    Some((url, e))
                })
                .enumerate()
                .map(|(i, (url, e))| Entry {
                    url,
                    title: str_field(e, "title"),
                    index: e
                        .get("playlist_index")
                        .and_then(Value::as_u64)
                        .map(|n| n as u32)
                        .unwrap_or(i as u32 + 1),
                    duration: e.get("duration").and_then(Value::as_f64),
                    artist: artist(e),
                    thumbnail: thumbnail(e),
                    topic: is_topic(e),
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default()
}

#[tauri::command]
pub async fn resolve_url(
    app: AppHandle,
    url: String,
    cookies_browser: Option<String>,
) -> Result<Resolved, String> {
    let url = url.trim().to_string();
    if url.is_empty() {
        return Err("La URL está vacía".into());
    }
    let json = info_json(&app, &url, cookies_browser.as_deref(), &[]).await?;
    parse_info(&url, &json)
}

/// URL de búsqueda de canciones en YouTube Music (yt-dlp la entiende como una playlist).
pub fn music_search_url(query: &str) -> String {
    let q: String = query
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            b' ' => "+".into(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    format!("https://music.youtube.com/search?q={q}#songs")
}

/// Busca en YouTube Music las versiones oficiales ("Artista - Topic") de una canción.
#[tauri::command]
pub async fn search_music(
    app: AppHandle,
    query: String,
    cookies_browser: Option<String>,
) -> Result<Vec<Entry>, String> {
    let url = music_search_url(query.trim());
    let json = info_json(
        &app,
        &url,
        cookies_browser.as_deref(),
        &["--playlist-items", "1:5"],
    )
    .await?;
    let info: Value =
        serde_json::from_str(&json).map_err(|e| format!("Respuesta de yt-dlp no válida: {e}"))?;
    Ok(parse_entries(&info))
}

/// Ejecuta `yt-dlp --flat-playlist -J` y devuelve el JSON.
pub async fn info_json(
    app: &AppHandle,
    url: &str,
    cookies_browser: Option<&str>,
    extra: &[&str],
) -> Result<String, String> {
    let mut args = vec![
        "--flat-playlist".to_string(),
        "-J".into(),
        "--no-warnings".into(),
    ];
    args.extend(extra.iter().map(|s| s.to_string()));
    args.extend(js_runtime_args()?);
    args.extend(cookies_args(cookies_browser)?);
    args.push("--".into());
    args.push(url.to_string());

    let output = ytdlp(app)?
        .args(args)
        .output()
        .await
        .map_err(|e| format!("No se pudo arrancar yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(error_message(&stderr, output.status.code()));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// El "ERROR:" de yt-dlp o, si no lo hay (p. ej. se cerró de golpe), sus últimas líneas.
pub fn error_message(stderr: &str, code: Option<i32>) -> String {
    if let Some(e) = stderr.lines().rev().find_map(|l| l.strip_prefix("ERROR: ")) {
        return e.to_string();
    }
    let tail: Vec<&str> = stderr
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let tail = tail[tail.len().saturating_sub(3)..].join(" · ");
    match (tail.is_empty(), code) {
        (true, Some(c)) => format!("yt-dlp terminó con el código {c} sin dar detalles"),
        (true, None) => "yt-dlp se cerró sin dar detalles".into(),
        (false, _) => format!("yt-dlp falló: {tail}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_video() {
        let json = r#"{"_type":"video","title":"Canción","webpage_url":"https://y.tb/watch?v=a","duration":200,
            "channel":"Lucho RK - Topic","thumbnail":"https://i.yt/a.jpg"}"#;
        assert_eq!(
            parse_info("https://y.tb/a", json).unwrap(),
            Resolved::Single {
                url: "https://y.tb/watch?v=a".into(),
                title: Some("Canción".into()),
                duration: Some(200.0),
                artist: Some("Lucho RK".into()),
                thumbnail: Some("https://i.yt/a.jpg".into()),
                topic: true,
                source: None,
            }
        );
    }

    #[test]
    fn picks_best_audio_only_source() {
        let json = r#"{"title":"x","formats":[
            {"acodec":"mp4a.40.2","vcodec":"none","abr":129.5},
            {"acodec":"opus","vcodec":"none","abr":160.2},
            {"acodec":"mp4a.40.2","vcodec":"avc1","abr":192},
            {"acodec":"none","vcodec":"vp9"}]}"#;
        match parse_info("u", json).unwrap() {
            Resolved::Single { source, topic, .. } => {
                assert!(!topic);
                assert_eq!(
                    source,
                    Some(SourceAudio {
                        codec: "Opus".into(),
                        kbps: Some(160),
                        lossless: false,
                        compatible: Some(Box::new(SourceAudio {
                            codec: "AAC".into(),
                            kbps: Some(130),
                            lossless: false,
                            compatible: None,
                        })),
                    })
                );
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(codec_name("flac"), ("FLAC".into(), true));
    }

    #[test]
    fn error_message_falls_back_to_stderr_tail() {
        assert_eq!(
            error_message("WARNING: x\nERROR: [youtube] abc: Sign in\n", Some(1)),
            "[youtube] abc: Sign in"
        );
        assert_eq!(
            error_message("a\n\nTraceback\nKeyError: 'x'\n", Some(1)),
            "yt-dlp falló: a · Traceback · KeyError: 'x'"
        );
        assert_eq!(
            error_message("", Some(-9)),
            "yt-dlp terminó con el código -9 sin dar detalles"
        );
    }

    #[test]
    fn builds_music_search_url() {
        assert_eq!(
            music_search_url("Bad Bunny - Café con ron"),
            "https://music.youtube.com/search?q=Bad+Bunny+-+Caf%C3%A9+con+ron#songs"
        );
    }

    #[test]
    fn playlist_skips_unavailable_and_numbers_entries() {
        let json = r#"{"_type":"playlist","title":"Mi lista","entries":[
            {"url":"https://y.tb/watch?v=a","title":"Uno","duration":100,
             "thumbnails":[{"url":"s.jpg","width":120},{"url":"l.jpg","width":480},{"url":"m.jpg","width":320}]},
            null,
            {"title":"Sin url"},
            {"url":"https://y.tb/watch?v=b","title":"Dos","playlist_index":7}
        ]}"#;
        match parse_info("x", json).unwrap() {
            Resolved::Playlist { title, entries, .. } => {
                assert_eq!(title.as_deref(), Some("Mi lista"));
                assert_eq!(entries.len(), 2);
                assert_eq!(entries[0].index, 1);
                assert_eq!(entries[0].thumbnail.as_deref(), Some("l.jpg"));
                assert_eq!(entries[1].index, 7);
                assert_eq!(entries[1].url, "https://y.tb/watch?v=b");
            }
            other => panic!("esperaba playlist: {other:?}"),
        }
    }

    #[test]
    fn empty_playlist_is_an_error() {
        assert!(parse_info("x", r#"{"_type":"playlist","entries":[]}"#).is_err());
    }
}
