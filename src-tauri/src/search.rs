//! Busca canciones por nombre, sin enlace.
//!
//! Se usa la misma API interna que la web de YouTube Music: en una sola petición da artista, álbum,
//! duración y portada de cada resultado. La búsqueda de yt-dlp en YouTube Music solo da el título y
//! habría que abrir los resultados uno a uno (varios segundos cada uno). Como esa API no está
//! documentada y puede cambiar, si falla se busca en YouTube con yt-dlp.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::AppHandle;

use crate::resolve::{Entry, info_json, parse_entries};

const API: &str = "https://youtubei.googleapis.com/youtubei/v1/search?prettyPrint=false";
const CLIENT_VERSION: &str = "1.20260101.01.00";
/// Resultados que se piden a yt-dlp cuando la API no responde.
const FALLBACK: &str = "ytsearch15:";

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// Audio oficial de los discos.
    Songs,
    /// Videoclips, directos, versiones y lo que haya subido la gente.
    Videos,
}

impl Kind {
    /// Filtro de la pestaña «Canciones» o «Vídeos» de YouTube Music.
    fn params(self) -> &'static str {
        match self {
            Kind::Songs => "EgWKAQIIAWoKEAkQBRAKEAMQBA==",
            Kind::Videos => "EgWKAQIQAWoKEAkQChAFEAMQBA==",
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Song {
    #[serde(flatten)]
    pub entry: Entry,
    pub album: Option<String>,
}

/// "4:06" o "1:00:53" en segundos.
fn seconds(text: &str) -> Option<f64> {
    let parts: Vec<&str> = text.trim().split(':').collect();
    if !(2..=3).contains(&parts.len()) {
        return None;
    }
    parts
        .iter()
        .try_fold(0u32, |total, p| {
            total.checked_mul(60)?.checked_add(p.parse().ok()?)
        })
        .map(f64::from)
}

/// Textos de la columna `n` del resultado, con su enlace si lo tienen.
fn runs(item: &Value, n: usize) -> &[Value] {
    item["flexColumns"][n]["musicResponsiveListItemFlexColumnRenderer"]["text"]["runs"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
}

fn text(run: &Value) -> &str {
    run["text"].as_str().unwrap_or_default()
}

fn parse_item(item: &Value, index: u32) -> Option<Song> {
    // Lo que no está disponible en el país no trae id.
    let id = item["playlistItemData"]["videoId"].as_str()?;
    let title = runs(item, 0).first()?;
    let topic = title["navigationEndpoint"]["watchEndpoint"]["watchEndpointMusicSupportedConfigs"]
        ["watchEndpointMusicConfig"]["musicVideoType"]
        .as_str()
        == Some("MUSIC_VIDEO_TYPE_ATV");

    // "Artista, Otro y Otro más • Álbum • 4:06" (en los vídeos, reproducciones en vez de álbum).
    let details = runs(item, 1);
    let fields: Vec<&[Value]> = details.split(|r| text(r).trim() == "•").collect();
    let duration = fields
        .last()
        .and_then(|f| f.first())
        .and_then(|r| seconds(text(r)));
    // YouTube trata algunos vídeos como episodios: "5 may 2022 • Canal", sin duración.
    let names = match duration {
        Some(_) => fields.first()?,
        None => fields.last()?,
    };
    // Los nombres van en las posiciones pares; entre ellos, ", " o " y ".
    let artist = names
        .iter()
        .step_by(2)
        .map(|r| text(r).trim())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    let album = details
        .iter()
        .find(|r| {
            r["navigationEndpoint"]["browseEndpoint"]["browseId"]
                .as_str()
                .is_some_and(|id| id.starts_with("MPRE"))
        })
        .map(|r| text(r).to_string());

    let host = if topic { "music" } else { "www" };
    Some(Song {
        entry: Entry {
            url: format!("https://{host}.youtube.com/watch?v={id}"),
            title: Some(text(title).to_string()),
            index,
            duration,
            artist: (!artist.is_empty()).then_some(artist),
            thumbnail: item["thumbnail"]["musicThumbnailRenderer"]["thumbnail"]["thumbnails"]
                .as_array()
                .and_then(|t| t.last()?["url"].as_str())
                .map(str::to_string),
            topic,
        },
        album,
    })
}

/// Resultados de la respuesta de YouTube Music.
fn parse(body: &str) -> Vec<Song> {
    let info: Value = serde_json::from_str(body).unwrap_or_default();
    let sections = &info["contents"]["tabbedSearchResultsRenderer"]["tabs"][0]["tabRenderer"]["content"]
        ["sectionListRenderer"]["contents"];
    sections
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| s["musicShelfRenderer"]["contents"].as_array())
        .flatten()
        .enumerate()
        .filter_map(|(i, c)| parse_item(&c["musicResponsiveListItemRenderer"], i as u32 + 1))
        .collect()
}

/// Pregunta a YouTube Music. Bloquea: llamar desde un hilo aparte.
fn music(query: &str, kind: Kind) -> Result<Vec<Song>, ureq::Error> {
    let body = json!({
        "context": { "client": { "clientName": "WEB_REMIX", "clientVersion": CLIENT_VERSION, "hl": "es" } },
        "query": query,
        "params": kind.params(),
    });
    let agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(10)))
        .build()
        .new_agent();
    let body = agent
        .post(API)
        .header("Content-Type", "application/json")
        .send(body.to_string())?
        .body_mut()
        .read_to_string()?;
    Ok(parse(&body))
}

#[tauri::command]
pub async fn search_songs(
    app: AppHandle,
    query: String,
    kind: Kind,
    cookies_browser: Option<String>,
) -> Result<Vec<Song>, String> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Err("Escribe el nombre de una canción".into());
    }
    let q = query.clone();
    let songs = tauri::async_runtime::spawn_blocking(move || music(&q, kind))
        .await
        .map_err(|e| e.to_string())?;
    if let Ok(songs) = songs
        && !songs.is_empty()
    {
        return Ok(songs);
    }

    let json = info_json(
        &app,
        &format!("{FALLBACK}{query}"),
        cookies_browser.as_deref(),
        &[],
    )
    .await?;
    let info: Value =
        serde_json::from_str(&json).map_err(|e| format!("Respuesta de yt-dlp no válida: {e}"))?;
    Ok(parse_entries(&info)
        .into_iter()
        .map(|entry| Song { entry, album: None })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, kind: &str, title: &str, details: Value) -> Value {
        let column = |runs: Value| json!({"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": runs}}});
        json!({"musicResponsiveListItemRenderer": {
            "playlistItemData": {"videoId": id},
            "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                {"url": "s.jpg", "width": 60}, {"url": "l.jpg", "width": 120}]}}},
            "flexColumns": [
                column(json!([{"text": title, "navigationEndpoint": {"watchEndpoint": {
                    "watchEndpointMusicSupportedConfigs": {"watchEndpointMusicConfig": {"musicVideoType": kind}}}}}])),
                column(details),
            ],
        }})
    }

    fn response(items: Vec<Value>) -> String {
        json!({"contents": {"tabbedSearchResultsRenderer": {"tabs": [{"tabRenderer": {"content":
        {"sectionListRenderer": {"contents": [
            {"itemSectionRenderer": {"contents": [{"didYouMeanRenderer": {}}]}},
            {"musicShelfRenderer": {"contents": items}},
        ]}}}}]}}})
        .to_string()
    }

    #[test]
    fn parses_songs_with_several_artists() {
        let album = json!({"browseEndpoint": {"browseId": "MPREb_x"}});
        let songs = parse(&response(vec![item(
            "K0vXF7lJcWY",
            "MUSIC_VIDEO_TYPE_ATV",
            "Me Porto Bonito",
            json!([{"text": "Bad Bunny"}, {"text": " y "}, {"text": "Chencho Corleone"}, {"text": " • "},
                {"text": "Un Verano Sin Ti", "navigationEndpoint": album}, {"text": " • "}, {"text": "2:59"}]),
        )]));
        assert_eq!(songs.len(), 1);
        let Song { entry, album } = &songs[0];
        assert_eq!(entry.url, "https://music.youtube.com/watch?v=K0vXF7lJcWY");
        assert_eq!(entry.artist.as_deref(), Some("Bad Bunny, Chencho Corleone"));
        assert_eq!(album.as_deref(), Some("Un Verano Sin Ti"));
        assert_eq!(entry.duration, Some(179.0));
        assert_eq!(entry.thumbnail.as_deref(), Some("l.jpg"));
        assert!(entry.topic);
    }

    #[test]
    fn parses_videos_and_skips_unavailable() {
        let mut gone = item("x", "", "No disponible", json!([]));
        gone["musicResponsiveListItemRenderer"]["playlistItemData"] = Value::Null;
        let songs = parse(&response(vec![
            gone,
            item(
                "p38WgakuYDo",
                "MUSIC_VIDEO_TYPE_OMV",
                "Moscow Mule",
                json!([{"text": "Bad Bunny"}, {"text": " • "}, {"text": "872 M de visualizaciones"},
                    {"text": " • "}, {"text": "1:04:13"}]),
            ),
            item(
                "27HC2yvRsRE",
                "",
                "Partitura",
                json!([{"text": "5 may 2022"}, {"text": " • "}, {"text": "Canal"}]),
            ),
        ]));
        assert_eq!(songs.len(), 2);
        assert_eq!(
            songs[0].entry.url,
            "https://www.youtube.com/watch?v=p38WgakuYDo"
        );
        assert_eq!(songs[0].entry.duration, Some(3853.0));
        assert_eq!(songs[0].album, None);
        assert!(!songs[0].entry.topic);
        assert_eq!(songs[1].entry.artist.as_deref(), Some("Canal"));
        assert_eq!(songs[1].entry.duration, None);
    }

    #[test]
    fn unknown_responses_give_no_results() {
        assert!(parse("{}").is_empty());
        assert!(parse("no es json").is_empty());
        assert_eq!(seconds("872 M"), None);
        assert_eq!(seconds("4:06"), Some(246.0));
    }

    /// Contra YouTube Music real: `cargo test -- --ignored searches_youtube_music`.
    #[test]
    #[ignore = "necesita conexión"]
    fn searches_youtube_music() {
        for kind in [Kind::Songs, Kind::Videos] {
            let songs = music("bad bunny moscow mule", kind).unwrap();
            assert!(songs.len() > 5);
            for s in &songs {
                assert!(s.entry.artist.is_some(), "{s:?}");
            }
            assert_eq!(songs[0].entry.title.as_deref(), Some("Moscow Mule"));
            assert_eq!(songs[0].entry.topic, kind == Kind::Songs);
        }
    }
}
