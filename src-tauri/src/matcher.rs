//! Busca en YouTube Music la canción que corresponde a una de Spotify o Tidal (como spotDL):
//! se buscan "artista título" en la sección de canciones, se descartan versiones que no piden
//! (directo, remix, karaoke…) y se comprueba duración y artista de las mejores candidatas.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

use crate::resolve::{Entry, Resolved, info_json, music_search_url, parse_entries, parse_info};

/// Lo que se sabe de la canción original.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub title: String,
    pub artists: Vec<String>,
    pub duration: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Confidence {
    /// Duración y artista encajan.
    High,
    /// Se parece pero algo no cuadra: mejor que el usuario lo revise.
    Low,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchResult {
    pub best: Option<Entry>,
    pub confidence: Option<Confidence>,
    /// Resultados de la búsqueda, para elegir otro a mano.
    pub candidates: Vec<Entry>,
}

/// Candidatas que se abren para ver duración y artista (cada una tarda unos segundos).
const MAX_CHECKS: usize = 3;
/// Diferencia de duración (s) para dar una coincidencia por buena, o al menos por plausible.
const CLOSE: f64 = 5.0;
const CLOSE_TOPIC: f64 = 10.0;
const PLAUSIBLE: f64 = 20.0;

/// Palabras que indican otra versión de la canción. Si no están en el original, se descarta.
const OTHER_VERSIONS: &[&str] = &[
    "live",
    "directo",
    "vivo",
    "remix",
    "cover",
    "karaoke",
    "instrumental",
    "acoustic",
    "acústico",
    "acustico",
    "sped",
    "slowed",
    "reverb",
    "nightcore",
    "8d",
    "edit",
    "mix",
    "extended",
    "demo",
];

/// Minúsculas, sin tildes y solo letras y números.
pub fn normalize(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'ä' | 'â' | 'ã' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            c if c.is_alphanumeric() => c,
            _ => ' ',
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Título sin "(feat. …)", "- Remastered 2009" y similares, que cambian de una web a otra.
pub fn clean_title(title: &str) -> String {
    let mut t = title.to_string();
    // Paréntesis y corchetes con feat/with/remaster.
    loop {
        let found = [('(', ')'), ('[', ']')].iter().find_map(|(open, close)| {
            let start = t.find(*open)?;
            let end = start + t[start..].find(*close)?;
            let inner = t[start + 1..end].trim_start().to_lowercase();
            let noise = ["feat", "ft.", "with ", "con ", "prod"]
                .iter()
                .any(|w| inner.starts_with(w))
                || inner.contains("remaster");
            noise.then_some((start, end))
        });
        match found {
            Some((start, end)) => t.replace_range(start..=end, ""),
            None => break,
        }
    }
    // "Canción - Remastered 2011", "Canción - 2015 Remaster".
    if let Some(pos) = t.rfind(" - ") {
        let tail = t[pos + 3..].to_lowercase();
        if tail.contains("remaster") || tail.contains("version") || tail.contains("versión") {
            t.truncate(pos);
        }
    }
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Texto de búsqueda: primer artista y título limpio.
pub fn search_query(q: &Query) -> String {
    let title = clean_title(&q.title);
    match q.artists.first() {
        Some(a) => format!("{a} {title}"),
        None => title,
    }
}

/// Parte del título original que aparece en el candidato (0-1). Si el candidato es otra versión
/// (directo, remix…) que el original no menciona, 0.
pub fn title_score(original: &str, candidate: &str) -> f64 {
    let orig = normalize(&clean_title(original));
    let cand = normalize(candidate);
    let orig_words: Vec<&str> = orig.split(' ').filter(|w| !w.is_empty()).collect();
    let cand_words: Vec<&str> = cand.split(' ').collect();
    if orig_words.is_empty() {
        return 0.0;
    }
    let full_orig = normalize(original);
    if OTHER_VERSIONS
        .iter()
        .any(|w| cand_words.contains(w) && !full_orig.split(' ').any(|o| o == *w))
    {
        return 0.0;
    }
    let hits = orig_words.iter().filter(|w| cand_words.contains(w)).count();
    hits as f64 / orig_words.len() as f64
}

/// Algún artista del original aparece en el artista o el título del candidato.
pub fn artist_matches(artists: &[String], candidate: &Entry) -> bool {
    let haystack = normalize(&format!(
        "{} {}",
        candidate.artist.as_deref().unwrap_or_default(),
        candidate.title.as_deref().unwrap_or_default()
    ));
    let padded = format!(" {haystack} ");
    artists.iter().any(|a| {
        let a = normalize(a);
        !a.is_empty() && padded.contains(&format!(" {a} "))
    })
}

/// Orden en que conviene comprobar las candidatas: mejor título primero; a igualdad, el orden de
/// YouTube Music. Las que no se parecen se quedan fuera.
pub fn rank(q: &Query, results: &[Entry]) -> Vec<usize> {
    let mut scored: Vec<(usize, f64)> = results
        .iter()
        .enumerate()
        .map(|(i, e)| {
            (
                i,
                title_score(&q.title, e.title.as_deref().unwrap_or_default()),
            )
        })
        .filter(|(_, s)| *s >= 0.5)
        .collect();
    scored.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    scored.into_iter().map(|(i, _)| i).collect()
}

/// Valora una candidata ya abierta (con duración, artista y canal).
pub fn judge(q: &Query, e: &Entry) -> Option<Confidence> {
    let diff = match (q.duration, e.duration) {
        (Some(a), Some(b)) => (a - b).abs(),
        _ => PLAUSIBLE, // Sin duración no se puede asegurar.
    };
    let artist = artist_matches(&q.artists, e);
    let limit = if e.topic { CLOSE_TOPIC } else { CLOSE };
    if diff <= limit && artist {
        Some(Confidence::High)
    } else if diff <= PLAUSIBLE && (artist || e.topic) {
        Some(Confidence::Low)
    } else {
        None
    }
}

#[tauri::command]
pub async fn match_track(
    app: AppHandle,
    query: Query,
    cookies_browser: Option<String>,
) -> Result<MatchResult, String> {
    let cookies = cookies_browser.as_deref();
    let search = music_search_url(&search_query(&query));
    let json = info_json(&app, &search, cookies, &["--playlist-items", "1:5"]).await?;
    let info: Value =
        serde_json::from_str(&json).map_err(|e| format!("Respuesta de yt-dlp no válida: {e}"))?;
    let candidates = parse_entries(&info);

    let mut fallback: Option<Entry> = None;
    for i in rank(&query, &candidates).into_iter().take(MAX_CHECKS) {
        let flat = &candidates[i];
        // La búsqueda solo trae el título: se abre la canción para ver duración y artista.
        let Ok(json) = info_json(&app, &flat.url, cookies, &[]).await else {
            continue;
        };
        let Ok(Resolved::Single {
            url,
            title,
            duration,
            artist,
            thumbnail,
            topic,
            ..
        }) = parse_info(&flat.url, &json)
        else {
            continue;
        };
        let entry = Entry {
            url,
            title: title.or_else(|| flat.title.clone()),
            index: 0,
            duration,
            artist,
            thumbnail,
            topic,
        };
        match judge(&query, &entry) {
            Some(Confidence::High) => {
                return Ok(MatchResult {
                    best: Some(entry),
                    confidence: Some(Confidence::High),
                    candidates,
                });
            }
            Some(Confidence::Low) if fallback.is_none() => fallback = Some(entry),
            _ => {}
        }
    }
    Ok(MatchResult {
        confidence: fallback.as_ref().map(|_| Confidence::Low),
        best: fallback,
        candidates,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(title: &str, artist: Option<&str>, duration: Option<f64>, topic: bool) -> Entry {
        Entry {
            url: format!("https://music.youtube.com/watch?v={title}"),
            title: Some(title.into()),
            index: 0,
            duration,
            artist: artist.map(Into::into),
            thumbnail: None,
            topic,
        }
    }

    fn query(title: &str, artists: &[&str], duration: f64) -> Query {
        Query {
            title: title.into(),
            artists: artists.iter().map(|a| a.to_string()).collect(),
            duration: Some(duration),
        }
    }

    #[test]
    fn cleans_titles_and_builds_query() {
        assert_eq!(clean_title("Tusa (feat. Nicki Minaj)"), "Tusa");
        assert_eq!(clean_title("Let It Be - Remastered 2009"), "Let It Be");
        assert_eq!(clean_title("Song [2015 Remaster]"), "Song");
        assert_eq!(clean_title("Despechá (Live)"), "Despechá (Live)");
        assert_eq!(
            search_query(&query(
                "Tusa (feat. Nicki Minaj)",
                &["KAROL G", "Nicki Minaj"],
                1.0
            )),
            "KAROL G Tusa"
        );
        assert_eq!(normalize("Despechá — ROSALÍA!"), "despecha rosalia");
    }

    #[test]
    fn scores_titles_and_rejects_other_versions() {
        assert_eq!(title_score("Tusa (feat. Nicki Minaj)", "Tusa"), 1.0);
        assert_eq!(title_score("Tusa", "Tusa (Live)"), 0.0);
        assert_eq!(title_score("Tusa (Remix)", "Tusa (Remix)"), 1.0);
        assert_eq!(title_score("Me Porto Bonito", "Me Porto"), 2.0 / 3.0);
        assert_eq!(title_score("Moscow Mule", "Otra cosa"), 0.0);
    }

    #[test]
    fn ranks_by_title_then_search_order() {
        let q = query("Moscow Mule", &["Bad Bunny"], 245.0);
        let results = vec![
            entry("Moscow Mule (Live)", None, None, false),
            entry("Mule", None, None, false),
            entry("Moscow Mule", None, None, false),
            entry("Moscow Mule", None, None, false),
        ];
        assert_eq!(rank(&q, &results), vec![2, 3, 1]);
    }

    #[test]
    fn judges_duration_and_artist() {
        let q = query("Moscow Mule", &["Bad Bunny"], 245.9);
        let topic = entry("Moscow Mule", Some("Bad Bunny"), Some(253.0), true);
        assert_eq!(judge(&q, &topic), Some(Confidence::High));
        let video = entry("Moscow Mule", Some("Bad Bunny"), Some(253.0), false);
        assert_eq!(judge(&q, &video), Some(Confidence::Low));
        let other = entry("Moscow Mule", Some("Otro"), Some(246.0), false);
        assert_eq!(judge(&q, &other), None);
        // El artista puede venir en el título de un vídeo.
        let in_title = entry("Bad Bunny - Moscow Mule", Some("Canal"), Some(247.0), false);
        assert_eq!(judge(&q, &in_title), Some(Confidence::High));
        let far = entry("Moscow Mule", Some("Bad Bunny"), Some(320.0), true);
        assert_eq!(judge(&q, &far), None);
    }
}
