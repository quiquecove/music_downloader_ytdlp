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
    },
    #[serde(rename_all = "camelCase")]
    Playlist { title: Option<String>, thumbnail: Option<String>, entries: Vec<Entry> },
}

fn str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_string)
}

/// Artista tal y como lo da la web, o en su defecto el canal (sin el " - Topic" de YouTube Music).
fn artist(v: &Value) -> Option<String> {
    let raw = ["artist", "creator", "channel", "uploader"].iter().find_map(|k| str_field(v, k))?;
    Some(raw.trim_end_matches(" - Topic").to_string())
}

/// Miniatura más grande disponible. En las playlists "planas" de YouTube solo viene la lista.
fn thumbnail(v: &Value) -> Option<String> {
    str_field(v, "thumbnail").or_else(|| {
        v.get("thumbnails")?
            .as_array()?
            .iter()
            .filter_map(|t| Some((t.get("width").and_then(Value::as_u64).unwrap_or(0), str_field(t, "url")?)))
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
        });
    }

    let entries = info
        .get("entries")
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
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    if entries.is_empty() {
        return Err("La playlist está vacía o es privada".into());
    }

    Ok(Resolved::Playlist { title: str_field(&info, "title"), thumbnail: thumbnail(&info), entries })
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

    let mut args = vec!["--flat-playlist".to_string(), "-J".into(), "--no-warnings".into()];
    args.extend(js_runtime_args()?);
    args.extend(cookies_args(cookies_browser.as_deref())?);
    args.push("--".into());
    args.push(url.clone());

    let output = ytdlp(&app)?
        .args(args)
        .output()
        .await
        .map_err(|e| format!("No se pudo arrancar yt-dlp: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let message = stderr
            .lines()
            .rev()
            .find_map(|l| l.strip_prefix("ERROR: "))
            .unwrap_or("yt-dlp no pudo leer la URL");
        return Err(message.to_string());
    }

    parse_info(&url, &String::from_utf8_lossy(&output.stdout))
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
            }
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
