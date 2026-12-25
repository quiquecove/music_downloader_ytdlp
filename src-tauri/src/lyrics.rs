//! Letras de las canciones, sincronizadas (LRC) si las hay. Se buscan por este orden:
//! 1. Un `.lrc` junto a la canción, con el mismo nombre.
//! 2. La letra guardada en las etiquetas del archivo.
//! 3. LRCLIB (<https://lrclib.net>), una base de datos libre y sin claves. Lo encontrado se guarda
//!    en la carpeta de datos de la app, así que la segunda vez no hace falta internet.
//!
//! Una letra local sin tiempos no corta la búsqueda: se usa solo si LRCLIB no da una sincronizada.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use lofty::config::ParseOptions;
use lofty::prelude::*;
use lofty::probe::Probe;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::library::is_audio;
use crate::matcher::{clean_title, normalize, title_score};
use crate::musicbrainz::{USER_AGENT, encode};

const API: &str = "https://lrclib.net/api";
/// Diferencia de duración (s) con la que los tiempos aún valen: con más, suele ser otra versión.
const SYNC_DIFF: f64 = 3.0;
/// Para la letra sin tiempos basta con que sea la misma canción.
const PLAIN_DIFF: f64 = 20.0;
/// Parte del título que tiene que coincidir.
const MIN_TITLE: f64 = 0.75;
/// Cada cuánto se vuelve a preguntar por una canción sin letra sincronizada (s).
const RETRY_AFTER: u64 = 7 * 24 * 3600;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub path: String,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    File,
    Tags,
    Lrclib,
}

/// Sin `synced` ni `plain` y con `instrumental` falso: no se ha encontrado letra.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Lyrics {
    /// Texto LRC, con tiempos.
    pub synced: Option<String>,
    pub plain: Option<String>,
    pub instrumental: bool,
    pub source: Option<Source>,
}

#[derive(Serialize, Deserialize)]
struct Cached {
    /// Segundos desde 1970.
    saved: u64,
    lyrics: Lyrics,
}

/// Alguna línea lleva un tiempo LRC ("[01:23.45]").
fn has_times(text: &str) -> bool {
    text.lines().any(|l| {
        let Some(inner) = l.trim_start().strip_prefix('[') else {
            return false;
        };
        inner
            .split_once(']')
            .and_then(|(time, _)| time.split_once(':'))
            .is_some_and(|(min, sec)| {
                !min.is_empty()
                    && min.chars().all(|c| c.is_ascii_digit())
                    && sec.starts_with(|c: char| c.is_ascii_digit())
            })
    })
}

fn from_text(text: &str, source: Source) -> Option<Lyrics> {
    let text = text.trim_start_matches('\u{feff}').trim();
    if text.is_empty() {
        return None;
    }
    let mut lyrics = Lyrics {
        source: Some(source),
        ..Default::default()
    };
    if has_times(text) {
        lyrics.synced = Some(text.to_string());
    } else {
        lyrics.plain = Some(text.to_string());
    }
    Some(lyrics)
}

/// Los `.lrc` antiguos no siempre están en UTF-8: si no lo es, se lee como Latin-1.
fn decode(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes).unwrap_or_else(|e| e.into_bytes().iter().map(|&b| b as char).collect())
}

fn sidecar(song: &Path) -> Option<Lyrics> {
    let bytes = ["lrc", "LRC"]
        .iter()
        .find_map(|ext| std::fs::read(song.with_extension(ext)).ok())?;
    from_text(&decode(bytes), Source::File)
}

fn embedded(song: &Path) -> Option<Lyrics> {
    let file = Probe::open(song)
        .ok()?
        .options(ParseOptions::new().read_cover_art(false))
        .read()
        .ok()?;
    file.tags().iter().find_map(|tag| {
        [ItemKey::Lyrics, ItemKey::UnsyncLyrics]
            .into_iter()
            .find_map(|key| tag.get_string(key).and_then(|t| from_text(t, Source::Tags)))
    })
}

/// La letra del propio archivo, mejor si tiene tiempos.
fn local(song: &Path) -> Option<Lyrics> {
    let file = sidecar(song);
    if file.as_ref().is_some_and(|l| l.synced.is_some()) {
        return file;
    }
    let tags = embedded(song);
    if tags.as_ref().is_some_and(|l| l.synced.is_some()) {
        return tags;
    }
    file.or(tags)
}

/// Título sin "(Official Video)", "[Lyrics]", "(feat. …)" y similares.
fn search_title(title: &str) -> String {
    let mut t = clean_title(title);
    for (open, close) in [('(', ')'), ('[', ']')] {
        let mut from = 0;
        while let Some(start) = t[from..].find(open).map(|i| i + from) {
            let Some(end) = t[start..].find(close).map(|i| i + start) else {
                break;
            };
            let inner = t[start..end].to_lowercase();
            if [
                "official", "oficial", "video", "vídeo", "lyric", "letra", "audio", "visuali",
            ]
            .iter()
            .any(|w| inner.contains(w))
            {
                t.replace_range(start..=end, "");
            } else {
                from = end + 1;
            }
        }
    }
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Primer artista de "KAROL G, Nicki Minaj" o "Queen & David Bowie".
fn main_artist(artist: &str) -> String {
    let lower = artist.to_ascii_lowercase();
    let end = [", ", "; ", " & ", " feat", " ft.", " ft ", " x "]
        .iter()
        .filter_map(|sep| lower.find(sep))
        .filter(|&i| i > 0)
        .min()
        .unwrap_or(artist.len());
    artist[..end].trim().to_string()
}

/// Uno de los artistas está contenido en el otro ("Queen" y "Queen & David Bowie").
fn same_artist(a: &str, b: &str) -> bool {
    let (a, b) = (
        format!(" {} ", normalize(&main_artist(a))),
        format!(" {} ", normalize(b)),
    );
    !a.trim().is_empty() && !b.trim().is_empty() && (b.contains(&a) || a.contains(&b))
}

fn text(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
}

/// Elige entre los resultados de LRCLIB: la letra sincronizada de duración más parecida; si no hay,
/// la letra sin tiempos.
fn pick(results: &[Value], q: &Query) -> Lyrics {
    let title = search_title(&q.title);
    let artist = q.artist.as_deref().unwrap_or_default();
    let mut found: Vec<(f64, &Value)> = results
        .iter()
        .filter(|r| {
            title_score(&title, &text(r, "trackName").unwrap_or_default()) >= MIN_TITLE
                && same_artist(artist, &text(r, "artistName").unwrap_or_default())
        })
        .map(|r| {
            let diff = match (q.duration, r.get("duration").and_then(Value::as_f64)) {
                (Some(a), Some(b)) => (a - b).abs(),
                _ => 0.0,
            };
            (diff, r)
        })
        .collect();
    found.sort_by(|a, b| a.0.total_cmp(&b.0));

    let within = |max: f64| {
        found
            .iter()
            .filter(move |(d, _)| *d <= max)
            .map(|(_, r)| *r)
    };
    let mut lyrics = Lyrics::default();
    if let Some(r) = within(SYNC_DIFF).find(|r| text(r, "syncedLyrics").is_some()) {
        lyrics.synced = text(r, "syncedLyrics");
        lyrics.plain = text(r, "plainLyrics");
    } else if let Some(plain) = within(PLAIN_DIFF).find_map(|r| text(r, "plainLyrics")) {
        lyrics.plain = Some(plain);
    } else {
        lyrics.instrumental =
            within(SYNC_DIFF).any(|r| r.get("instrumental").and_then(Value::as_bool) == Some(true));
    }
    if lyrics != Lyrics::default() {
        lyrics.source = Some(Source::Lrclib);
    }
    lyrics
}

fn url(endpoint: &str, params: &[(&str, &str)]) -> String {
    let query: Vec<String> = params
        .iter()
        .map(|(k, v)| format!("{k}={}", encode(v)))
        .collect();
    format!("{API}/{endpoint}?{}", query.join("&"))
}

/// `None` si LRCLIB responde que no la tiene (404).
fn request(agent: &ureq::Agent, url: &str) -> Result<Option<Value>, String> {
    let fail = "No se ha podido conectar con LRCLIB para buscar la letra.";
    match agent.get(url).header("User-Agent", USER_AGENT).call() {
        Ok(mut r) => {
            let body = r.body_mut().read_to_string().map_err(|_| fail)?;
            serde_json::from_str(&body)
                .map(Some)
                .map_err(|_| "LRCLIB ha dado una respuesta no válida.".into())
        }
        Err(ureq::Error::StatusCode(404)) => Ok(None),
        Err(_) => Err(fail.into()),
    }
}

/// Busca en LRCLIB. Bloquea: llamar desde un hilo aparte.
fn lookup(q: &Query) -> Result<Lyrics, String> {
    let title = search_title(&q.title);
    let artist = main_artist(q.artist.as_deref().unwrap_or_default());
    if title.is_empty() || artist.is_empty() {
        return Ok(Lyrics::default());
    }
    let agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .build()
        .new_agent();

    // Con el disco y la duración, LRCLIB da directamente la letra de esa grabación.
    let mut results = Vec::new();
    if let (Some(album), Some(duration)) = (&q.album, q.duration) {
        let seconds = duration.round().to_string();
        let exact = url(
            "get",
            &[
                ("track_name", &title),
                ("artist_name", q.artist.as_deref().unwrap_or_default()),
                ("album_name", album),
                ("duration", &seconds),
            ],
        );
        results.extend(request(&agent, &exact)?);
        let lyrics = pick(&results, q);
        if lyrics.synced.is_some() || lyrics.instrumental {
            return Ok(lyrics);
        }
    }
    let search = url(
        "search",
        &[("track_name", &title), ("artist_name", &artist)],
    );
    if let Some(Value::Array(list)) = request(&agent, &search)? {
        results.extend(list);
    }
    Ok(pick(&results, q))
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Depende de la canción y no de la ruta: sigue valiendo si el archivo se mueve o se convierte.
fn cache_file(app: &AppHandle, q: &Query) -> Option<PathBuf> {
    let mut h = DefaultHasher::new();
    normalize(&q.title).hash(&mut h);
    normalize(q.artist.as_deref().unwrap_or_default()).hash(&mut h);
    q.duration.map(|d| d.round() as u64).hash(&mut h);
    let dir = app.path().app_data_dir().ok()?.join("lyrics");
    Some(dir.join(format!("{:016x}.json", h.finish())))
}

/// Lo guardado, si aún vale: una letra sincronizada, siempre; el resto se vuelve a preguntar.
fn fresh(cached: Cached, now: u64) -> Option<Lyrics> {
    let recent = now.saturating_sub(cached.saved) < RETRY_AFTER;
    (cached.lyrics.synced.is_some() || recent).then_some(cached.lyrics)
}

fn online(app: &AppHandle, q: &Query, refresh: bool) -> Result<Lyrics, String> {
    let file = cache_file(app, q);
    if !refresh {
        let cached = file
            .as_ref()
            .and_then(|f| std::fs::read(f).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .and_then(|c| fresh(c, now()));
        if let Some(lyrics) = cached {
            return Ok(lyrics);
        }
    }
    let lyrics = lookup(q)?;
    if let Some(file) = file {
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let cached = Cached {
            saved: now(),
            lyrics: lyrics.clone(),
        };
        if let Ok(bytes) = serde_json::to_vec(&cached) {
            let _ = std::fs::write(file, bytes);
        }
    }
    Ok(lyrics)
}

/// Letra de una canción. `refresh` vuelve a preguntar a LRCLIB aunque haya algo guardado.
#[tauri::command]
pub async fn track_lyrics(app: AppHandle, query: Query, refresh: bool) -> Result<Lyrics, String> {
    let song = PathBuf::from(&query.path);
    if !is_audio(&song) || !song.is_file() {
        return Err("No encuentro el archivo".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let own = local(&song);
        if let Some(l) = own.as_ref().filter(|l| l.synced.is_some()) {
            return Ok(l.clone());
        }
        match (online(&app, &query, refresh), own) {
            (Ok(found), _) if found.synced.is_some() => Ok(found),
            (_, Some(own)) => Ok(own),
            (result, None) => result,
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn query(title: &str, artist: &str, duration: f64) -> Query {
        Query {
            path: String::new(),
            title: title.into(),
            artist: Some(artist.into()),
            album: None,
            duration: Some(duration),
        }
    }

    #[test]
    fn detects_times() {
        assert!(has_times("[ar:Queen]\n[00:12.30]Hola"));
        assert!(has_times("[1:02]Hola"));
        assert!(!has_times("[Estribillo]\nHola"));
        assert!(!has_times("[ar:Queen]\n[length:03:20]\nHola"));
    }

    #[test]
    fn cleans_title_and_artist() {
        assert_eq!(search_title("Tusa (Official Video) [Lyrics]"), "Tusa");
        assert_eq!(search_title("Tusa (feat. Nicki Minaj)"), "Tusa");
        assert_eq!(search_title("Mía (Remix)"), "Mía (Remix)");
        assert_eq!(search_title("Rara (sin cerrar"), "Rara (sin cerrar");
        assert_eq!(main_artist("KAROL G, Nicki Minaj"), "KAROL G");
        assert_eq!(main_artist("Queen & David Bowie"), "Queen");
        assert_eq!(main_artist("AC/DC"), "AC/DC");
    }

    #[test]
    fn picks_synced_with_the_closest_duration() {
        let results = [
            json!({"trackName":"Tusa","artistName":"KAROL G","duration":230.0,"syncedLyrics":"[00:01.00]larga","plainLyrics":"larga"}),
            json!({"trackName":"Tusa","artistName":"KAROL G & Nicki Minaj","duration":202.0,"syncedLyrics":"[00:01.00]peor"}),
            json!({"trackName":"Tusa","artistName":"KAROL G","duration":200.5,"syncedLyrics":"[00:01.00]buena"}),
            json!({"trackName":"Tusa","artistName":"Otro","duration":200.0,"syncedLyrics":"[00:01.00]otro"}),
            json!({"trackName":"Tusa (Remix)","artistName":"KAROL G","duration":200.0,"syncedLyrics":"[00:01.00]remix"}),
        ];
        let found = pick(
            &results,
            &query("Tusa (Official Video)", "KAROL G, Nicki Minaj", 200.0),
        );
        assert_eq!(found.synced.as_deref(), Some("[00:01.00]buena"));
        assert_eq!(found.source, Some(Source::Lrclib));
    }

    #[test]
    fn times_of_another_version_are_not_used() {
        let results = [
            json!({"trackName":"Tusa","artistName":"KAROL G","duration":215.0,"syncedLyrics":"[00:01.00]a","plainLyrics":"a"}),
        ];
        let found = pick(&results, &query("Tusa", "KAROL G", 200.0));
        assert_eq!((found.synced, found.plain), (None, Some("a".into())));
        assert_eq!(
            pick(&results, &query("Tusa", "KAROL G", 300.0)),
            Lyrics::default()
        );
        assert_eq!(
            pick(&[], &query("Tusa", "KAROL G", 300.0)),
            Lyrics::default()
        );
    }

    #[test]
    fn instrumental() {
        let results = [
            json!({"trackName":"Orion","artistName":"Metallica","duration":507.0,"instrumental":true,"plainLyrics":null,"syncedLyrics":null}),
        ];
        assert!(pick(&results, &query("Orion", "Metallica", 507.0)).instrumental);
    }

    #[test]
    fn reads_lrc_next_to_the_song() {
        let dir = std::env::temp_dir().join(format!("letras-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let song = dir.join("a.b.mp3");
        std::fs::write(dir.join("a.b.lrc"), b"\xEF\xBB\xBF[00:01.00]Coraz\xC3\xB3n").unwrap();
        assert_eq!(
            local(&song).unwrap().synced.as_deref(),
            Some("[00:01.00]Corazón")
        );
        // Latin-1 y sin tiempos.
        std::fs::write(dir.join("a.b.lrc"), b"Coraz\xF3n").unwrap();
        assert_eq!(local(&song).unwrap().plain.as_deref(), Some("Corazón"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn missing_lyrics_are_asked_again_after_a_week() {
        let cached = |synced: Option<&str>| Cached {
            saved: 1000,
            lyrics: Lyrics {
                synced: synced.map(String::from),
                ..Default::default()
            },
        };
        assert!(fresh(cached(None), 1000 + RETRY_AFTER - 1).is_some());
        assert!(fresh(cached(None), 1000 + RETRY_AFTER).is_none());
        assert!(fresh(cached(Some("[00:01]a")), 1000 + 9 * RETRY_AFTER).is_some());
    }

    #[test]
    fn builds_urls() {
        assert_eq!(
            url(
                "search",
                &[("track_name", "Mía & tú"), ("artist_name", "AC/DC")]
            ),
            "https://lrclib.net/api/search?track_name=M%C3%ADa%20%26%20t%C3%BA&artist_name=AC%2FDC"
        );
    }

    #[test]
    #[ignore = "necesita conexión"]
    fn finds_real_lyrics() {
        let cases = [
            ("Bohemian Rhapsody (Official Video)", "Queen", 355.0),
            ("Tusa", "KAROL G, Nicki Minaj", 201.0),
            (
                "Under Pressure (Remastered 2011)",
                "Queen & David Bowie",
                248.0,
            ),
            ("La Flaca", "Jarabe de Palo", 262.0),
        ];
        let missing: Vec<_> = cases
            .iter()
            .filter(|(title, artist, duration)| {
                let found = lookup(&query(title, artist, *duration));
                !found.is_ok_and(|l| l.synced.as_deref().is_some_and(has_times))
            })
            .collect();
        assert!(missing.is_empty(), "{missing:?}");
        let none = lookup(&query("Zxqwv no existe", "Nadie Zxqwv", 100.0)).unwrap();
        assert_eq!(none, Lyrics::default());
        let mut exact = query("Bohemian Rhapsody", "Queen", 355.0);
        exact.album = Some("A Night at the Opera".into());
        assert!(lookup(&exact).unwrap().synced.is_some());
    }
}
