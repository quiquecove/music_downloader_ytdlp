//! Completa los metadatos (álbum, fecha, número de pista…) buscando la canción en MusicBrainz.
//!
//! Solo se usa un resultado si encaja con claridad: puntuación alta y duración parecida.
//! Si algo falla (sin red, sin resultados, respuesta rara) la descarga sigue con lo que da la web.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const API: &str = "https://musicbrainz.org/ws/2/recording";
/// MusicBrainz pide identificar la aplicación con un contacto.
pub const USER_AGENT: &str = concat!(
    "MusicDownloader/",
    env!("CARGO_PKG_VERSION"),
    " ( https://github.com/quiquecove/music_downloader_ytdlp )"
);
/// Límite de MusicBrainz: una petición por segundo.
const MIN_INTERVAL: Duration = Duration::from_millis(1100);
/// Puntuación mínima de la búsqueda (0-100).
const MIN_SCORE: u64 = 90;
/// Diferencia máxima de duración, en segundos, entre el vídeo y la grabación.
const MAX_DURATION_DIFF: f64 = 8.0;

static LAST_REQUEST: Mutex<Option<Instant>> = Mutex::new(None);

/// Lo que se sabe de la canción antes de descargarla.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub artist: String,
    pub title: String,
    pub duration: Option<f64>,
}

/// Metadatos que se escriben en el archivo.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Tags {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub date: Option<String>,
    pub track: Option<u32>,
}

/// Escapa un texto para la sintaxis de búsqueda de MusicBrainz (Lucene).
fn lucene(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if "+-&|!(){}[]^\"~*?:\\/".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

pub fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

pub fn query_url(q: &Query) -> String {
    let query = format!(
        "recording:\"{}\" AND artist:\"{}\"",
        lucene(&q.title),
        lucene(&q.artist)
    );
    format!("{API}?fmt=json&limit=10&query={}", encode(&query))
}

fn s(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// "Artista feat. Otro" tal y como lo escribe MusicBrainz.
fn credit(v: &Value) -> Option<String> {
    let parts = v.get("artist-credit")?.as_array()?;
    let text: String = parts
        .iter()
        .map(|p| {
            format!(
                "{}{}",
                s(p, "name").unwrap_or_default(),
                s(p, "joinphrase").unwrap_or_default()
            )
        })
        .collect();
    Some(text).filter(|t| !t.trim().is_empty())
}

fn is_various(release: &Value) -> bool {
    credit(release).is_some_and(|c| {
        let c = c.to_lowercase();
        c == "various artists" || c == "varios artistas" || c == "[unknown]"
    })
}

/// Preferencia de edición: oficial, álbum de estudio (no recopilatorio ni directo), con fecha.
fn release_rank(r: &Value) -> (u8, std::cmp::Reverse<String>) {
    let group = r.get("release-group");
    let mut rank = 0;
    if s(r, "status").as_deref() == Some("Official") {
        rank += 4;
    }
    match group.and_then(|g| s(g, "primary-type")).as_deref() {
        Some("Album") => rank += 3,
        Some("Single") | Some("EP") => rank += 2,
        _ => {}
    }
    if group
        .and_then(|g| g.get("secondary-types"))
        .and_then(Value::as_array)
        .is_none_or(|t| t.is_empty())
    {
        rank += 2;
    }
    let date = s(r, "date");
    if date.is_some() {
        rank += 1;
    }
    // A igualdad, la edición más antigua (la original, no la reedición).
    (
        rank,
        std::cmp::Reverse(date.unwrap_or_else(|| "9999".into())),
    )
}

/// Elige la grabación y la edición que encajan con la canción.
pub fn pick(json: &str, duration: Option<f64>) -> Option<Tags> {
    let data: Value = serde_json::from_str(json).ok()?;
    let recording = data.get("recordings")?.as_array()?.iter().find(|r| {
        let score = r.get("score").and_then(Value::as_u64).unwrap_or(0);
        let length = r
            .get("length")
            .and_then(Value::as_f64)
            .map(|ms| ms / 1000.0);
        let close = match (duration, length) {
            (Some(d), Some(l)) => (d - l).abs() <= MAX_DURATION_DIFF,
            _ => true,
        };
        score >= MIN_SCORE && close
    })?;

    let mut tags = Tags {
        title: s(recording, "title")?,
        artist: credit(recording)?,
        ..Default::default()
    };

    if let Some(release) = recording
        .get("releases")
        .and_then(Value::as_array)
        // Los recopilatorios de "Varios artistas" ("Los éxitos del verano") no son el álbum de la
        // canción, y la búsqueda no siempre dice que son recopilatorios: se descartan por el artista.
        .and_then(|list| {
            list.iter()
                .filter(|r| !is_various(r))
                .max_by_key(|r| release_rank(r))
        })
    {
        tags.album = s(release, "title");
        tags.album_artist = credit(release).or_else(|| Some(tags.artist.clone()));
        tags.date = s(release, "date");
        tags.track = release
            .get("media")
            .and_then(Value::as_array)
            .and_then(|m| m.first())
            .and_then(|m| m.get("track"))
            .and_then(Value::as_array)
            .and_then(|t| t.first())
            .and_then(|t| s(t, "number"))
            .and_then(|n| n.parse().ok());
    }
    Some(tags)
}

impl Tags {
    /// Completa con `other` los campos que faltan (título y artista mandan los propios).
    pub fn or(self, other: Tags) -> Tags {
        Tags {
            title: if self.title.is_empty() {
                other.title
            } else {
                self.title
            },
            artist: if self.artist.is_empty() {
                other.artist
            } else {
                self.artist
            },
            album: self.album.or(other.album),
            album_artist: self.album_artist.or(other.album_artist),
            date: self.date.or(other.date),
            track: self.track.or(other.track),
        }
    }
}

/// Busca la canción. Bloquea: llamar desde un hilo aparte.
pub fn lookup(q: &Query) -> Option<Tags> {
    if q.artist.trim().is_empty() || q.title.trim().is_empty() {
        return None;
    }
    {
        let mut last = LAST_REQUEST.lock().unwrap();
        if let Some(prev) = *last {
            let wait = MIN_INTERVAL.saturating_sub(prev.elapsed());
            std::thread::sleep(wait);
        }
        *last = Some(Instant::now());
    }
    let agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(10)))
        .build()
        .new_agent();
    let body = agent
        .get(&query_url(q))
        .header("User-Agent", USER_AGENT)
        .header("Accept", "application/json")
        .call()
        .ok()?
        .body_mut()
        .read_to_string()
        .ok()?;
    pick(&body, q.duration)
}

/// Marca delante del valor: sin ella, un origen de una sola palabra ("Tusa") se tomaría
/// como el nombre de un campo y no como texto.
const MARK: char = '§';

/// `--parse-metadata` que fija un campo a un texto. El origen es una plantilla de yt-dlp,
/// así que se escapan "%" y ":"; el destino es una expresión regular que quita la marca.
fn set_field(field: &str, value: &str) -> [String; 2] {
    let value = value
        .replace('\n', " ")
        .replace('%', "%%")
        .replace(':', "\\:");
    [
        "--parse-metadata".into(),
        format!("{MARK}{value}:^{MARK}(?P<{field}>.+)$"),
    ]
}

/// Argumentos de yt-dlp que fijan los metadatos encontrados.
pub fn args(tags: &Tags) -> Vec<String> {
    let mut fields: Vec<(&str, String)> = vec![
        ("title", tags.title.clone()),
        ("artist", tags.artist.clone()),
    ];
    if let Some(album) = &tags.album {
        fields.push(("album", album.clone()));
    }
    if let Some(aa) = &tags.album_artist {
        fields.push(("album_artist", aa.clone()));
    }
    if let Some(date) = &tags.date {
        // "date" no llega al archivo (yt-dlp usa la fecha de subida); "meta_date" sí.
        fields.push(("meta_date", date.clone()));
    }
    if let Some(track) = tags.track {
        fields.push(("track_number", track.to_string()));
    }
    fields
        .into_iter()
        .flat_map(|(field, value)| set_field(field, &value))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const RESPONSE: &str = r#"{"recordings":[
        {"score":100,"title":"Tusa (remix)","length":150000,"artist-credit":[{"name":"X"}]},
        {"score":98,"title":"Tusa","length":200960,
         "artist-credit":[{"name":"KAROL G","joinphrase":" & "},{"name":"Nicki Minaj"}],
         "releases":[
           {"title":"Éxitos 2020","status":"Official","date":"2020-05-01",
            "release-group":{"primary-type":"Album","secondary-types":["Compilation"]},
            "media":[{"track":[{"number":"12"}]}]},
           {"title":"KG0516","status":"Official","date":"2021-03-25",
            "release-group":{"primary-type":"Album"},
            "artist-credit":[{"name":"KAROL G"}],
            "media":[{"track":[{"number":"7"}]}]},
           {"title":"Tusa","status":"Official","date":"2019-11-07",
            "release-group":{"primary-type":"Single"},"media":[{"track":[{"number":"1"}]}]}
         ]}
    ]}"#;

    #[test]
    fn picks_matching_recording_and_studio_album() {
        let tags = pick(RESPONSE, Some(201.0)).unwrap();
        assert_eq!(
            tags,
            Tags {
                title: "Tusa".into(),
                artist: "KAROL G & Nicki Minaj".into(),
                album: Some("KG0516".into()),
                album_artist: Some("KAROL G".into()),
                date: Some("2021-03-25".into()),
                track: Some(7),
            }
        );
    }

    #[test]
    fn skips_various_artists_compilations() {
        let json = r#"{"recordings":[{"score":100,"title":"Tusa","length":202386,
            "artist-credit":[{"name":"KAROL G"}],
            "releases":[
              {"title":"Les Hits de l'Année 2021","status":"Official","date":"2020-11-20",
               "artist-credit":[{"name":"Various Artists"}],"release-group":{"primary-type":"Album"}},
              {"title":"Tusa","status":"Official","date":"2019-11-07",
               "release-group":{"primary-type":"Single"},"media":[{"track":[{"number":"1"}]}]}]}]}"#;
        let tags = pick(json, Some(201.0)).unwrap();
        assert_eq!(tags.album.as_deref(), Some("Tusa"));
        assert_eq!(tags.album_artist.as_deref(), Some("KAROL G"));
        // Si solo hay recopilatorios, mejor sin álbum que con uno equivocado.
        let only_va = json.replace(
            r#"{"title":"Tusa","status":"Official","date":"2019-11-07","#,
            r#"{"title":"X","artist-credit":[{"name":"Various Artists"}],"#,
        );
        assert_eq!(pick(&only_va, Some(201.0)).unwrap().album, None);
    }

    #[test]
    fn rejects_low_score_or_different_length() {
        assert!(pick(RESPONSE, Some(240.0)).is_none());
        assert!(
            pick(
                r#"{"recordings":[{"score":70,"title":"a","artist-credit":[{"name":"b"}]}]}"#,
                None
            )
            .is_none()
        );
        assert!(pick("no json", None).is_none());
    }

    #[test]
    fn builds_query_and_args() {
        let q = Query {
            artist: "AC/DC".into(),
            title: "T.N.T.".into(),
            duration: None,
        };
        assert_eq!(
            query_url(&q),
            "https://musicbrainz.org/ws/2/recording?fmt=json&limit=10&query=\
             recording%3A%22T.N.T.%22%20AND%20artist%3A%22AC%5C%2FDC%22"
        );
        let tags = Tags {
            title: "50%: Live".into(),
            artist: "A".into(),
            track: Some(3),
            ..Default::default()
        };
        assert_eq!(
            args(&tags),
            [
                "--parse-metadata",
                r"§50%%\: Live:^§(?P<title>.+)$",
                "--parse-metadata",
                "§A:^§(?P<artist>.+)$",
                "--parse-metadata",
                "§3:^§(?P<track_number>.+)$"
            ]
        );
    }

    #[test]
    fn own_tags_win_and_musicbrainz_fills_the_rest() {
        let own = Tags {
            title: "Tusa".into(),
            artist: "KAROL G, Nicki Minaj".into(),
            ..Default::default()
        };
        let found = Tags {
            title: "Tusa (remix)".into(),
            artist: "KAROL G".into(),
            album: Some("KG0516".into()),
            track: Some(7),
            ..Default::default()
        };
        let merged = own.or(found);
        assert_eq!(merged.title, "Tusa");
        assert_eq!(merged.artist, "KAROL G, Nicki Minaj");
        assert_eq!(merged.album.as_deref(), Some("KG0516"));
        assert_eq!(merged.track, Some(7));
    }
}
