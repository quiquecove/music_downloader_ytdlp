//! Playlists, álbumes y canciones de Spotify, Tidal y Qobuz: solo se leen sus datos (títulos, artistas,
//! álbum, carátula). El audio no sale de ahí: cada canción se busca en YouTube Music (ver `matcher.rs`).
//!
//! - Spotify: con un client ID/secret del usuario se usa la Web API. Sin claves, si Spotify no las
//!   acepta o si no da acceso (las playlists editoriales no se pueden leer con apps nuevas), se lee la página pública
//!   del reproductor incrustado, que trae título, artistas y duración de hasta 100 canciones.
//! - Tidal: su API oficial (openapi.tidal.com) con un client ID/secret gratuito de developer.tidal.com.
//! - Qobuz: la página pública, abierta en una ventana (ver `qobuz.rs`).

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Service {
    Spotify,
    Tidal,
    Qobuz,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Playlist,
    Album,
    Track,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Playlist => "playlist",
            Kind::Album => "album",
            Kind::Track => "track",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub service: Service,
    pub kind: Kind,
    pub id: String,
}

/// Reconoce enlaces de Spotify (`open.spotify.com/intl-es/playlist/…`, `spotify:album:…`) y de
/// Tidal (`tidal.com/browse/playlist/…`, `listen.tidal.com/album/…`) y de Qobuz
/// (`open.qobuz.com/playlist/…`, `www.qobuz.com/es-es/album/nombre/…`).
pub fn parse_link(url: &str) -> Option<Link> {
    let url = url.trim();
    if let Some(rest) = url.strip_prefix("spotify:") {
        let mut parts = rest.split(':');
        let kind = kind_from(parts.next()?)?;
        return Some(Link {
            service: Service::Spotify,
            kind,
            id: valid_id(parts.next()?)?,
        });
    }
    let without_scheme = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    let (host, path) = without_scheme.split_once('/')?;
    let host = host.to_lowercase();
    let service = if host == "open.spotify.com" || host == "play.spotify.com" {
        Service::Spotify
    } else if host == "tidal.com" || host.ends_with(".tidal.com") {
        Service::Tidal
    } else if host == "qobuz.com" || host.ends_with(".qobuz.com") {
        Service::Qobuz
    } else {
        return None;
    };
    let path = path.split(['?', '#']).next().unwrap_or_default();
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    if service == Service::Qobuz {
        // Entre el tipo y el id puede ir el nombre: /album/rumours-fleetwood-mac/0603497941032.
        let at = segments.iter().position(|s| kind_from(s).is_some())?;
        let id = segments[at + 1..].last()?;
        return Some(Link {
            service,
            kind: kind_from(segments[at])?,
            id: valid_id(id)?,
        });
    }
    segments.windows(2).find_map(|w| {
        Some(Link {
            service,
            kind: kind_from(w[0])?,
            id: valid_id(w[1])?,
        })
    })
}

fn kind_from(s: &str) -> Option<Kind> {
    match s {
        "playlist" | "playlists" => Some(Kind::Playlist),
        "album" => Some(Kind::Album),
        "track" => Some(Kind::Track),
        _ => None,
    }
}

fn valid_id(id: &str) -> Option<String> {
    let ok = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    ok.then(|| id.to_string())
}

/// Una canción tal y como la da Spotify o Tidal.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub title: String,
    pub artists: Vec<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    /// "2019-11-07" o solo el año.
    pub date: Option<String>,
    pub track_number: Option<u32>,
    /// Segundos.
    pub duration: Option<f64>,
    pub isrc: Option<String>,
    /// URL de la carátula (cuadrada).
    pub cover: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct List {
    pub service: Service,
    pub kind: Kind,
    pub title: Option<String>,
    pub cover: Option<String>,
    pub tracks: Vec<Track>,
    /// Aviso para el usuario (p. ej. que solo se han podido leer las 100 primeras).
    pub note: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Credentials {
    pub spotify_id: Option<String>,
    pub spotify_secret: Option<String>,
    pub tidal_id: Option<String>,
    pub tidal_secret: Option<String>,
}

fn pair(id: &Option<String>, secret: &Option<String>) -> Option<(String, String)> {
    let id = id.as_deref().map(str::trim).filter(|s| !s.is_empty())?;
    let secret = secret.as_deref().map(str::trim).filter(|s| !s.is_empty())?;
    Some((id.to_string(), secret.to_string()))
}

// ---------------------------------------------------------------------------------------------
// HTTP

const BROWSER_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) \
     Chrome/131.0 Safari/537.36";

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .http_status_as_error(false)
        .build()
        .new_agent()
}

/// Error HTTP con el código, para decidir si probar otra vía.
#[derive(Debug)]
struct HttpError {
    status: Option<u16>,
    message: String,
}

type Http<T> = Result<T, HttpError>;

/// Dónde se ponen las claves de las APIs (ver `InfoView.tsx`).
const KEYS_PLACE: &str = "Información › Playlists de Spotify, Tidal y Qobuz";

/// Al pedir el token, 400 (`invalid_client`) o 401 quieren decir que las claves no valen.
fn rejects_keys(e: &HttpError) -> bool {
    matches!(e.status, Some(400 | 401))
}

fn read(resp: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Http<String> {
    let mut resp = resp.map_err(|e| HttpError {
        status: None,
        message: format!("Sin conexión: {e}"),
    })?;
    let status = resp.status().as_u16();
    let body = resp.body_mut().read_to_string().unwrap_or_default();
    if (200..300).contains(&status) {
        Ok(body)
    } else {
        Err(HttpError {
            status: Some(status),
            message: format!(
                "HTTP {status}: {}",
                body.chars().take(200).collect::<String>()
            ),
        })
    }
}

/// Reintentos cuando el servicio pide frenar (HTTP 429) o está saturado (503).
const MAX_RETRIES: u32 = 6;

/// Segundos que pide esperar la cabecera `Retry-After` (si viene en segundos).
fn retry_after(resp: &ureq::http::Response<ureq::Body>) -> Option<u64> {
    resp.headers()
        .get("retry-after")?
        .to_str()
        .ok()?
        .trim()
        .parse()
        .ok()
}

fn get_json(url: &str, headers: &[(&str, &str)]) -> Http<Value> {
    let agent = agent();
    let mut attempt = 0;
    let body = loop {
        let mut req = agent.get(url);
        for (k, v) in headers {
            req = req.header(*k, *v);
        }
        let resp = req.call();
        if let Ok(r) = &resp {
            let status = r.status().as_u16();
            if (status == 429 || status == 503) && attempt < MAX_RETRIES {
                // Espera lo que pida el servicio, o 1, 2, 4, 8… s (máx. 30 s).
                let wait = retry_after(r).unwrap_or(1 << attempt).clamp(1, 30);
                attempt += 1;
                std::thread::sleep(Duration::from_secs(wait));
                continue;
            }
        }
        break read(resp).map_err(|e| match e.status {
            Some(429) => HttpError {
                status: e.status,
                message:
                    "el servicio está limitando las peticiones; espera un minuto y vuelve a probar"
                        .into(),
            },
            _ => e,
        })?;
    };
    serde_json::from_str(&body).map_err(|e| HttpError {
        status: None,
        message: format!("Respuesta no válida: {e}"),
    })
}

/// Token de "client credentials" (OAuth 2), igual en Spotify y Tidal.
fn client_token(token_url: &str, id: &str, secret: &str) -> Http<String> {
    let basic = format!("Basic {}", base64(format!("{id}:{secret}").as_bytes()));
    let body = read(
        agent()
            .post(token_url)
            .header("Authorization", &basic)
            .send_form([("grant_type", "client_credentials")]),
    )?;
    let json: Value = serde_json::from_str(&body).map_err(|e| HttpError {
        status: None,
        message: e.to_string(),
    })?;
    s(&json, "access_token").ok_or(HttpError {
        status: None,
        message: "El servicio no ha devuelto un token".into(),
    })
}

pub fn base64(data: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn s(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// La imagen más grande de una lista `[{url, width}]` (Spotify) o `[{href, meta: {width}}]` (Tidal).
fn largest_image(list: Option<&Value>) -> Option<String> {
    list?
        .as_array()?
        .iter()
        .filter_map(|img| {
            let url = s(img, "url").or_else(|| s(img, "href"))?;
            let width = ["width", "maxWidth"]
                .iter()
                .find_map(|k| img.get(*k).and_then(Value::as_u64))
                .or_else(|| img.pointer("/meta/width").and_then(Value::as_u64))
                .unwrap_or(0);
            Some((width, url))
        })
        .max_by_key(|(w, _)| *w)
        .map(|(_, url)| url)
}

// ---------------------------------------------------------------------------------------------
// Spotify

const SPOTIFY_API: &str = "https://api.spotify.com/v1";
/// Máximo de páginas de 50/100 que se leen (playlists de hasta ~5000 canciones).
const MAX_PAGES: usize = 100;

fn names(list: Option<&Value>) -> Vec<String> {
    list.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| s(x, "name")).collect())
        .unwrap_or_default()
}

/// Canción de la Web API. `album` sustituye al de la canción (las de un álbum no lo traen).
pub fn spotify_track(t: &Value, album: Option<&Value>) -> Option<Track> {
    if t.get("is_local").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    if t.get("type")
        .and_then(Value::as_str)
        .is_some_and(|k| k != "track")
    {
        return None; // Episodios de pódcast.
    }
    let album = album.or_else(|| t.get("album"));
    let album_artists = names(album.and_then(|a| a.get("artists")));
    Some(Track {
        title: s(t, "name")?,
        artists: names(t.get("artists")),
        album: album.and_then(|a| s(a, "name")),
        album_artist: album_artists.first().cloned(),
        date: album.and_then(|a| s(a, "release_date")),
        track_number: t
            .get("track_number")
            .and_then(Value::as_u64)
            .map(|n| n as u32),
        duration: t
            .get("duration_ms")
            .and_then(Value::as_f64)
            .map(|ms| ms / 1000.0),
        isrc: t
            .pointer("/external_ids/isrc")
            .and_then(Value::as_str)
            .map(str::to_string),
        cover: largest_image(album.and_then(|a| a.get("images"))),
    })
}

/// Una página de `/playlists/{id}/items` (o el `items`/`tracks` incrustado en la playlist).
/// Desde 2026 cada elemento trae la canción en `item`; antes, en `track`.
pub fn spotify_playlist_page(page: &Value) -> (Vec<Track>, Option<String>) {
    let tracks = page
        .get("items")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|e| e.get("item").or_else(|| e.get("track")))
                .filter(|t| !t.is_null())
                .filter_map(|t| spotify_track(t, None))
                .collect()
        })
        .unwrap_or_default();
    (tracks, s(page, "next"))
}

/// Por qué no se ha podido usar la Web API de Spotify.
enum SpotifyApiError {
    /// Spotify no acepta el client ID/secret.
    Keys,
    Other(String),
}

impl From<HttpError> for SpotifyApiError {
    fn from(e: HttpError) -> Self {
        Self::Other(e.message)
    }
}

fn spotify_api(link: &Link, id: &str, secret: &str) -> Result<List, SpotifyApiError> {
    let token =
        client_token("https://accounts.spotify.com/api/token", id, secret).map_err(|e| {
            if rejects_keys(&e) {
                SpotifyApiError::Keys
            } else {
                e.into()
            }
        })?;
    let auth = format!("Bearer {token}");
    let headers = [("Authorization", auth.as_str())];
    let get = |url: &str| get_json(url, &headers);

    match link.kind {
        Kind::Track => {
            let t = get(&format!("{SPOTIFY_API}/tracks/{}", link.id))?;
            let track = spotify_track(&t, None).ok_or_else(not_found)?;
            Ok(List {
                service: Service::Spotify,
                kind: Kind::Track,
                title: Some(track.title.clone()),
                cover: track.cover.clone(),
                tracks: vec![track],
                note: None,
            })
        }
        Kind::Album => {
            let album = get(&format!("{SPOTIFY_API}/albums/{}", link.id))?;
            let mut page = album.get("tracks").cloned().unwrap_or(Value::Null);
            let mut tracks = Vec::new();
            for _ in 0..MAX_PAGES {
                if let Some(items) = page.get("items").and_then(Value::as_array) {
                    tracks.extend(items.iter().filter_map(|t| spotify_track(t, Some(&album))));
                }
                match s(&page, "next") {
                    Some(next) => page = get(&next)?,
                    None => break,
                }
            }
            Ok(List {
                service: Service::Spotify,
                kind: Kind::Album,
                title: s(&album, "name"),
                cover: largest_image(album.get("images")),
                tracks,
                note: None,
            })
        }
        Kind::Playlist => {
            let pl = get(&format!(
                "{SPOTIFY_API}/playlists/{}?fields=name,images",
                link.id
            ))?;
            let mut url = Some(format!(
                "{SPOTIFY_API}/playlists/{}/items?limit=50&additional_types=track",
                link.id
            ));
            let mut tracks = Vec::new();
            for _ in 0..MAX_PAGES {
                let Some(u) = url.take() else { break };
                let (page, next) = spotify_playlist_page(&get(&u)?);
                tracks.extend(page);
                url = next;
            }
            Ok(List {
                service: Service::Spotify,
                kind: Kind::Playlist,
                title: s(&pl, "name"),
                cover: largest_image(pl.get("images")),
                tracks,
                note: None,
            })
        }
    }
}

fn not_found() -> HttpError {
    HttpError {
        status: Some(404),
        message: "No se ha encontrado".into(),
    }
}

/// Datos del reproductor incrustado (`open.spotify.com/embed/…`), en su `__NEXT_DATA__`.
pub fn spotify_embed(html: &str, kind: Kind) -> Result<List, String> {
    let start_tag = html
        .find("id=\"__NEXT_DATA__\"")
        .ok_or("La página de Spotify ha cambiado y no se puede leer")?;
    let start = start_tag + html[start_tag..].find('>').ok_or("Página incompleta")? + 1;
    let end = start + html[start..].find("</script>").ok_or("Página incompleta")?;
    let data: Value = serde_json::from_str(&html[start..end]).map_err(|e| e.to_string())?;
    let entity = data
        .pointer("/props/pageProps/state/data/entity")
        .ok_or("Spotify no da los datos de este enlace (¿es privado?)")?;

    let title = s(entity, "name").or_else(|| s(entity, "title"));
    let cover = largest_image(
        entity
            .pointer("/coverArt/sources")
            .or_else(|| entity.pointer("/visualIdentity/image")),
    );
    let date = entity
        .pointer("/releaseDate/isoString")
        .and_then(Value::as_str)
        .map(|d| d.chars().take(10).collect::<String>());
    let split_artists = |text: Option<String>| -> Vec<String> {
        text.map(|t| {
            t.split(',')
                .map(|a| a.trim().to_string())
                .filter(|a| !a.is_empty())
                .collect()
        })
        .unwrap_or_default()
    };

    let tracks: Vec<Track> = match entity.get("trackList").and_then(Value::as_array) {
        Some(list) => list
            .iter()
            .enumerate()
            .filter_map(|(i, t)| {
                let mut track = Track {
                    title: s(t, "title").or_else(|| s(t, "name"))?,
                    artists: split_artists(s(t, "subtitle")),
                    duration: t
                        .get("duration")
                        .and_then(Value::as_f64)
                        .map(|ms| ms / 1000.0),
                    ..Default::default()
                };
                if kind == Kind::Album {
                    track.album = title.clone();
                    track.album_artist = split_artists(s(entity, "subtitle")).into_iter().next();
                    track.track_number = Some(i as u32 + 1);
                    track.date = date.clone();
                    track.cover = cover.clone();
                }
                Some(track)
            })
            .collect(),
        None => {
            // Una canción suelta.
            let mut artists = names(entity.get("artists"));
            if artists.is_empty() {
                artists = split_artists(s(entity, "subtitle"));
            }
            vec![Track {
                title: title.clone().ok_or("Canción sin título")?,
                artists,
                duration: entity
                    .get("duration")
                    .and_then(Value::as_f64)
                    .map(|ms| ms / 1000.0),
                date: date.clone(),
                cover: cover.clone(),
                ..Default::default()
            }]
        }
    };
    if tracks.is_empty() {
        return Err("La lista está vacía o es privada".into());
    }
    let note = (kind != Kind::Track && tracks.len() >= 100).then(|| {
        "Sin claves válidas de la API de Spotify solo se pueden leer las 100 primeras canciones.".into()
    });
    Ok(List {
        service: Service::Spotify,
        kind,
        title,
        cover,
        tracks,
        note,
    })
}

fn spotify_page(link: &Link) -> Result<String, String> {
    let url = format!(
        "https://open.spotify.com/embed/{}/{}",
        link.kind.as_str(),
        link.id
    );
    read(
        agent()
            .get(&url)
            .header("User-Agent", BROWSER_UA)
            .header("Accept-Language", "es-ES,es;q=0.9,en;q=0.8")
            .call(),
    )
    .map_err(|e| format!("No se ha podido abrir Spotify: {}", e.message))
}

fn spotify(link: &Link, creds: &Credentials) -> Result<List, String> {
    spotify_from(link, creds, spotify_api, spotify_page)
}

/// Lee con la API si hay claves; si no las hay o la API falla, con la página pública. Un fallo de
/// la API no impide descargar: queda como aviso en la lista.
fn spotify_from(
    link: &Link,
    creds: &Credentials,
    api: impl Fn(&Link, &str, &str) -> Result<List, SpotifyApiError>,
    page: impl Fn(&Link) -> Result<String, String>,
) -> Result<List, String> {
    let api_error = match pair(&creds.spotify_id, &creds.spotify_secret) {
        None => None,
        Some((id, secret)) => match api(link, &id, &secret) {
            Ok(list) if !list.tracks.is_empty() => return Ok(list),
            Ok(_) => Some(SpotifyApiError::Other(
                "la API no devuelve canciones".into(),
            )),
            Err(e) => Some(e),
        },
    };
    let mut list = page(link).and_then(|html| spotify_embed(&html, link.kind));
    let warning = match api_error {
        None => return list,
        Some(SpotifyApiError::Keys) => {
            let keys = format!(
                "Spotify no acepta tu client ID o secret: vuelve a copiarlos, o borra los dos, en {KEYS_PLACE}."
            );
            // Si tampoco se puede leer la página pública, se dicen las dos cosas.
            list = list.map_err(|e| format!("{e}. {keys}"));
            format!("{keys} Mientras tanto, se ha leído la página pública.")
        }
        Some(SpotifyApiError::Other(err)) => format!(
            "La API de Spotify no ha dado acceso a esta lista ({err}); se ha leído la página pública."
        ),
    };
    list.map(|mut l| {
        l.note = Some(match l.note {
            Some(n) => format!("{warning} {n}"),
            None => warning,
        });
        l
    })
}

// ---------------------------------------------------------------------------------------------
// Tidal (API JSON:API en openapi.tidal.com/v2)

const TIDAL_API: &str = "https://openapi.tidal.com/v2";
/// Canciones por petición de `/tracks?filter[id]=…`.
const TIDAL_CHUNK: usize = 20;
/// Pausa entre peticiones a Tidal.
const TIDAL_PAUSE_MS: u64 = 300;

/// "PT3M25S" → 205 s.
pub fn iso_duration(text: &str) -> Option<f64> {
    let rest = text.strip_prefix("PT")?;
    let (mut total, mut number) = (0.0, String::new());
    for c in rest.chars() {
        match c {
            '0'..='9' | '.' => number.push(c),
            'H' | 'M' | 'S' => {
                let n: f64 = number.parse().ok()?;
                total += n * match c {
                    'H' => 3600.0,
                    'M' => 60.0,
                    _ => 1.0,
                };
                number.clear();
            }
            _ => return None,
        }
    }
    Some(total)
}

/// Recursos `included` de una respuesta JSON:API, por tipo e id.
struct Included<'a>(Vec<&'a Value>);

impl<'a> Included<'a> {
    fn new(docs: &'a [Value]) -> Self {
        let mut all = Vec::new();
        for doc in docs {
            if let Some(list) = doc.get("included").and_then(Value::as_array) {
                all.extend(list.iter());
            }
            match doc.get("data") {
                Some(Value::Array(list)) => all.extend(list.iter()),
                Some(v @ Value::Object(_)) => all.push(v),
                _ => {}
            }
        }
        Self(all)
    }

    /// El mismo recurso puede venir varias veces (p. ej. un álbum incluido en `/tracks`, sin sus
    /// relaciones, y luego completo en `/albums`): se prefiere el que trae relaciones.
    fn get(&self, kind: &str, id: &str) -> Option<&'a Value> {
        self.0
            .iter()
            .copied()
            .filter(|r| {
                r.get("type").and_then(Value::as_str) == Some(kind)
                    && r.get("id").and_then(Value::as_str) == Some(id)
            })
            .max_by_key(|r| r.get("relationships").is_some())
    }

    /// Recursos enlazados desde `relationships.{rel}.data`.
    fn related(&self, res: &Value, rel: &str, kind: &str) -> Vec<&'a Value> {
        res.pointer(&format!("/relationships/{rel}/data"))
            .and_then(Value::as_array)
            .map(|ids| {
                ids.iter()
                    .filter_map(|r| self.get(kind, r.get("id")?.as_str()?))
                    .collect()
            })
            .unwrap_or_default()
    }

    fn cover(&self, res: &Value) -> Option<String> {
        self.related(res, "coverArt", "artworks")
            .first()
            .and_then(|a| largest_image(a.pointer("/attributes/files")))
    }
}

fn attr(res: &Value, key: &str) -> Option<String> {
    res.get("attributes").and_then(|a| s(a, key))
}

/// Título con la versión ("Song (Remastered)"), como lo muestra Tidal.
fn tidal_title(track: &Value) -> Option<String> {
    let title = attr(track, "title")?;
    Some(match attr(track, "version") {
        Some(v) if !title.contains(&v) => format!("{title} ({v})"),
        _ => title,
    })
}

/// Arma las canciones a partir de los ids en orden y de las respuestas de `/tracks` y `/albums`.
pub fn tidal_tracks(order: &[(String, Option<u32>)], docs: &[Value]) -> Vec<Track> {
    let inc = Included::new(docs);
    order
        .iter()
        .filter_map(|(id, number)| {
            let t = inc.get("tracks", id)?;
            let album_res = inc.related(t, "albums", "albums").into_iter().next();
            Some(Track {
                title: tidal_title(t)?,
                artists: inc
                    .related(t, "artists", "artists")
                    .iter()
                    .filter_map(|a| attr(a, "name"))
                    .collect(),
                album: album_res.and_then(|a| attr(a, "title")),
                album_artist: album_res.and_then(|a| {
                    inc.related(a, "artists", "artists")
                        .first()
                        .and_then(|x| attr(x, "name"))
                }),
                date: album_res.and_then(|a| attr(a, "releaseDate")),
                track_number: *number,
                duration: attr(t, "duration").as_deref().and_then(iso_duration),
                isrc: attr(t, "isrc"),
                cover: album_res.and_then(|a| inc.cover(a)),
            })
        })
        .collect()
}

fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b',' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn tidal(link: &Link, creds: &Credentials, country: &str) -> Result<List, String> {
    let (id, secret) = pair(&creds.tidal_id, &creds.tidal_secret).ok_or_else(|| {
        format!(
            "Para leer Tidal hace falta un client ID y secret (gratis en developer.tidal.com). \
             Ponlos en {KEYS_PLACE}."
        )
    })?;
    let token =
        client_token("https://auth.tidal.com/v1/oauth2/token", &id, &secret).map_err(|e| {
            if rejects_keys(&e) {
                format!(
                    "Tidal no acepta tu client ID o secret: vuelve a copiarlos en {KEYS_PLACE}."
                )
            } else {
                format!("Tidal: {}", e.message)
            }
        })?;
    let auth = format!("Bearer {token}");
    let headers = [
        ("Authorization", auth.as_str()),
        ("Accept", "application/vnd.api+json"),
    ];
    let cc = encode(country);
    let get = |path: &str| -> Result<Value, String> {
        let url = if path.starts_with("http") {
            path.to_string()
        } else {
            format!("{TIDAL_API}{path}")
        };
        // Tidal limita mucho las ráfagas: un respiro entre peticiones evita casi todos los 429.
        std::thread::sleep(Duration::from_millis(TIDAL_PAUSE_MS));
        get_json(&url, &headers).map_err(|e| match e.status {
            Some(404) => "Tidal no encuentra esta lista (¿es privada?)".to_string(),
            _ => format!("Tidal: {}", e.message),
        })
    };

    // Cabecera (nombre y carátula) y canciones en orden, con su número en los álbumes.
    let mut order: Vec<(String, Option<u32>)> = Vec::new();
    let (title, cover) = match link.kind {
        Kind::Track => {
            order.push((link.id.clone(), None));
            (None, None)
        }
        Kind::Playlist | Kind::Album => {
            let base = if link.kind == Kind::Playlist {
                "playlists"
            } else {
                "albums"
            };
            let head = get(&format!(
                "/{base}/{}?countryCode={cc}&include=coverArt",
                link.id
            ))?;
            let inc_docs = [head.clone()];
            let inc = Included::new(&inc_docs);
            let res = head.get("data").cloned().unwrap_or(Value::Null);
            let name = attr(&res, "name").or_else(|| attr(&res, "title"));
            let cover = inc.cover(&res);

            let mut next = Some(format!(
                "/{base}/{}/relationships/items?countryCode={cc}",
                link.id
            ));
            for _ in 0..MAX_PAGES {
                let Some(path) = next.take() else { break };
                let page = get(&path)?;
                if let Some(items) = page.get("data").and_then(Value::as_array) {
                    for it in items {
                        if it.get("type").and_then(Value::as_str) != Some("tracks") {
                            continue; // Vídeos.
                        }
                        let Some(id) = s(it, "id") else { continue };
                        let number = it
                            .pointer("/meta/trackNumber")
                            .and_then(Value::as_u64)
                            .map(|n| n as u32)
                            .filter(|_| link.kind == Kind::Album);
                        order.push((id, number));
                    }
                }
                // El enlace a la página siguiente es relativo a /v2 (o absoluto).
                next = page
                    .pointer("/links/next")
                    .and_then(Value::as_str)
                    .map(|n| {
                        n.trim_start_matches("/v2")
                            .replace('[', "%5B")
                            .replace(']', "%5D")
                    });
            }
            (name, cover)
        }
    };
    if order.is_empty() {
        return Err("La lista está vacía o es privada".into());
    }

    // Datos de las canciones (con artistas y álbum) y de los álbumes (con carátula y artista).
    let mut docs = Vec::new();
    let ids: Vec<&str> = order.iter().map(|(id, _)| id.as_str()).collect();
    for chunk in ids.chunks(TIDAL_CHUNK) {
        docs.push(get(&format!(
            "/tracks?countryCode={cc}&include=artists,albums&filter%5Bid%5D={}",
            chunk.join(",")
        ))?);
    }
    let mut album_ids: Vec<String> = Vec::new();
    {
        let inc = Included::new(&docs);
        for id in &ids {
            let album = inc
                .get("tracks", id)
                .and_then(|t| t.pointer("/relationships/albums/data/0/id"))
                .and_then(Value::as_str);
            if let Some(aid) = album.filter(|aid| !album_ids.iter().any(|a| a == aid)) {
                album_ids.push(aid.to_string());
            }
        }
    }
    for chunk in album_ids.chunks(TIDAL_CHUNK) {
        // La carátula es opcional: si falla, se sigue sin ella.
        if let Ok(doc) = get(&format!(
            "/albums?countryCode={cc}&include=coverArt,artists&filter%5Bid%5D={}",
            chunk.join(",")
        )) {
            docs.push(doc);
        }
    }

    let tracks = tidal_tracks(&order, &docs);
    if tracks.is_empty() {
        return Err("Tidal no ha devuelto las canciones de esta lista".into());
    }
    let title = title.or_else(|| tracks.first().map(|t| t.title.clone()));
    let cover = cover.or_else(|| tracks.first().and_then(|t| t.cover.clone()));
    Ok(List {
        service: Service::Tidal,
        kind: link.kind,
        title,
        cover,
        tracks,
        note: None,
    })
}

/// Lee una playlist, álbum o canción de Spotify, Tidal o Qobuz. Bloquea: llamar desde un hilo aparte.
pub fn fetch(
    app: &tauri::AppHandle,
    url: &str,
    creds: &Credentials,
    country: &str,
) -> Result<List, String> {
    let link = parse_link(url).ok_or("No es un enlace de Spotify, Tidal o Qobuz")?;
    match link.service {
        Service::Spotify => spotify(&link, creds),
        Service::Tidal => tidal(&link, creds, country),
        Service::Qobuz => crate::qobuz::fetch(app, url, &link),
    }
}

#[tauri::command]
pub async fn fetch_streaming(
    app: tauri::AppHandle,
    url: String,
    credentials: Credentials,
    country: Option<String>,
) -> Result<List, String> {
    let country = country
        .filter(|c| c.len() == 2 && c.chars().all(|ch| ch.is_ascii_alphabetic()))
        .unwrap_or_else(|| "US".into())
        .to_uppercase();
    tauri::async_runtime::spawn_blocking(move || fetch(&app, &url, &credentials, &country))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_links() {
        let l =
            parse_link("https://open.spotify.com/intl-es/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc")
                .unwrap();
        assert_eq!(l.service, Service::Spotify);
        assert_eq!(l.kind, Kind::Playlist);
        assert_eq!(l.id, "37i9dQZF1DXcBWIGoYBM5M");
        assert_eq!(
            parse_link("spotify:album:4aawyAB9vmqN3uQ7FjRGTy")
                .unwrap()
                .kind,
            Kind::Album
        );
        let t =
            parse_link("https://tidal.com/browse/playlist/0d5165ae-81e3-4864-ab7c-6e0a7f7e3c8b")
                .unwrap();
        assert_eq!((t.service, t.kind), (Service::Tidal, Kind::Playlist));
        assert_eq!(t.id, "0d5165ae-81e3-4864-ab7c-6e0a7f7e3c8b");
        let a = parse_link("https://listen.tidal.com/album/77646169/track/77646170").unwrap();
        assert_eq!((a.kind, a.id.as_str()), (Kind::Album, "77646169"));
        let q = parse_link("https://www.qobuz.com/ie-en/playlists/3384606").unwrap();
        assert_eq!((q.service, q.kind), (Service::Qobuz, Kind::Playlist));
        assert_eq!(q.id, "3384606");
        let q =
            parse_link("https://www.qobuz.com/us-en/album/rumours-fleetwood-mac/0603497941032?a=1")
                .unwrap();
        assert_eq!((q.kind, q.id.as_str()), (Kind::Album, "0603497941032"));
        assert_eq!(
            parse_link("https://open.qobuz.com/track/12").unwrap().kind,
            Kind::Track
        );
        assert!(parse_link("https://www.qobuz.com/us-en/album").is_none());
        assert!(parse_link("https://notqobuz.com/playlist/1").is_none());
        assert!(parse_link("https://www.youtube.com/playlist?list=x").is_none());
        assert!(parse_link("https://open.spotify.com/artist/x").is_none());
        assert!(parse_link("https://open.spotify.com/track/../x").is_none());
    }

    #[test]
    fn encodes_base64() {
        assert_eq!(base64(b"id:secret"), "aWQ6c2VjcmV0");
        assert_eq!(base64(b"ab"), "YWI=");
        assert_eq!(base64(b"a"), "YQ==");
    }

    #[test]
    fn parses_iso_durations() {
        assert_eq!(iso_duration("PT3M25S"), Some(205.0));
        assert_eq!(iso_duration("PT1H0M2.5S"), Some(3602.5));
        assert_eq!(iso_duration("3:25"), None);
    }

    #[test]
    fn parses_spotify_api_page() {
        let page: Value = serde_json::from_str(
            r#"{"next":"https://api.spotify.com/v1/playlists/x/items?offset=50","items":[
            {"item":{"type":"track","name":"Tusa","duration_ms":200960,"track_number":7,
              "artists":[{"name":"KAROL G"},{"name":"Nicki Minaj"}],
              "external_ids":{"isrc":"USUM71916837"},
              "album":{"name":"KG0516","release_date":"2021-03-25","artists":[{"name":"KAROL G"}],
                "images":[{"url":"s.jpg","width":64},{"url":"l.jpg","width":640}]}}},
            {"track":{"type":"episode","name":"Pódcast"}},
            {"track":null},
            {"track":{"name":"Local","is_local":true}}]}"#,
        )
        .unwrap();
        let (tracks, next) = spotify_playlist_page(&page);
        assert_eq!(
            next.as_deref(),
            Some("https://api.spotify.com/v1/playlists/x/items?offset=50")
        );
        assert_eq!(
            tracks,
            vec![Track {
                title: "Tusa".into(),
                artists: vec!["KAROL G".into(), "Nicki Minaj".into()],
                album: Some("KG0516".into()),
                album_artist: Some("KAROL G".into()),
                date: Some("2021-03-25".into()),
                track_number: Some(7),
                duration: Some(200.96),
                isrc: Some("USUM71916837".into()),
                cover: Some("l.jpg".into()),
            }]
        );
    }

    #[test]
    fn parses_spotify_embed() {
        let html = r#"<html><body><script id="__NEXT_DATA__" type="application/json">
        {"props":{"pageProps":{"state":{"data":{"entity":{"type":"album","name":"Un Verano Sin Ti",
          "subtitle":"Bad Bunny","releaseDate":{"isoString":"2022-05-06T00:00:00Z"},
          "coverArt":{"sources":[{"url":"c300.jpg","width":300},{"url":"c640.jpg","width":640}]},
          "trackList":[{"uri":"spotify:track:1","title":"Moscow Mule","subtitle":"Bad Bunny","duration":245940},
                       {"uri":"spotify:track:2","title":"Me Porto Bonito","subtitle":"Bad Bunny, Chencho Corleone","duration":178567}]
        }}}}}}</script></body></html>"#;
        let list = spotify_embed(html, Kind::Album).unwrap();
        assert_eq!(list.title.as_deref(), Some("Un Verano Sin Ti"));
        assert_eq!(list.cover.as_deref(), Some("c640.jpg"));
        assert_eq!(list.tracks.len(), 2);
        let t = &list.tracks[1];
        assert_eq!(t.artists, ["Bad Bunny", "Chencho Corleone"]);
        assert_eq!(t.track_number, Some(2));
        assert_eq!(t.album.as_deref(), Some("Un Verano Sin Ti"));
        assert_eq!(t.date.as_deref(), Some("2022-05-06"));
        assert_eq!(t.cover.as_deref(), Some("c640.jpg"));
        assert!(list.note.is_none());

        // En una playlist no se inventa el álbum.
        let pl = spotify_embed(&html.replace("\"album\"", "\"playlist\""), Kind::Playlist).unwrap();
        assert_eq!(pl.tracks[0].album, None);
        assert!(spotify_embed("<html></html>", Kind::Playlist).is_err());
    }

    const EMBED: &str = r#"<script id="__NEXT_DATA__" type="application/json">
        {"props":{"pageProps":{"state":{"data":{"entity":{"name":"Mix","trackList":[
          {"title":"Tusa","subtitle":"KAROL G, Nicki Minaj","duration":200960}]}}}}}}</script>"#;

    fn spotify_with(
        api: Result<List, SpotifyApiError>,
        page: Result<&str, &str>,
    ) -> Result<List, String> {
        let link = parse_link("https://open.spotify.com/playlist/abc").unwrap();
        let creds = Credentials {
            spotify_id: Some("id".into()),
            spotify_secret: Some("secret".into()),
            ..Default::default()
        };
        let api = std::cell::Cell::new(Some(api));
        spotify_from(
            &link,
            &creds,
            |_, _, _| api.take().unwrap(),
            |_| page.map(String::from).map_err(String::from),
        )
    }

    #[test]
    fn rejected_spotify_keys_fall_back_to_public_page() {
        let list = spotify_with(Err(SpotifyApiError::Keys), Ok(EMBED)).unwrap();
        assert_eq!(list.tracks[0].title, "Tusa");
        let note = list.note.unwrap();
        assert!(note.contains("no acepta tu client ID o secret"), "{note}");
        assert!(note.contains(KEYS_PLACE), "{note}");

        // Si la página tampoco se puede leer, el error cuenta las dos cosas.
        let err = spotify_with(Err(SpotifyApiError::Keys), Err("Sin conexión")).unwrap_err();
        assert!(
            err.contains("Sin conexión") && err.contains(KEYS_PLACE),
            "{err}"
        );
    }

    #[test]
    fn other_spotify_api_errors_do_not_blame_the_keys() {
        let list = spotify_with(Err(SpotifyApiError::Other("HTTP 404".into())), Ok(EMBED)).unwrap();
        let note = list.note.unwrap();
        assert!(
            note.contains("HTTP 404") && !note.contains(KEYS_PLACE),
            "{note}"
        );
    }

    #[test]
    fn token_errors_tell_rejected_keys_apart() {
        let status = |status| HttpError {
            status,
            message: String::new(),
        };
        assert!(rejects_keys(&status(Some(400))));
        assert!(rejects_keys(&status(Some(401))));
        assert!(!rejects_keys(&status(Some(503))));
        assert!(!rejects_keys(&status(None)));
    }

    #[test]
    fn builds_tidal_tracks() {
        let tracks_doc: Value = serde_json::from_str(
            r#"{"data":[
              {"id":"2","type":"tracks","attributes":{"title":"Dos","duration":"PT2M","isrc":"B"},
               "relationships":{"artists":{"data":[{"id":"a1","type":"artists"}]},
                                "albums":{"data":[{"id":"al","type":"albums"}]}}},
              {"id":"1","type":"tracks","attributes":{"title":"Uno","version":"Remastered","duration":"PT3M25S","isrc":"A"},
               "relationships":{"artists":{"data":[{"id":"a1","type":"artists"},{"id":"a2","type":"artists"}]},
                                "albums":{"data":[{"id":"al","type":"albums"}]}}}],
             "included":[{"id":"a1","type":"artists","attributes":{"name":"Rosalía"}},
                         {"id":"a2","type":"artists","attributes":{"name":"Ozuna"}},
                         {"id":"al","type":"albums","attributes":{"title":"Disco"}}]}"#,
        )
        .unwrap();
        let albums_doc: Value = serde_json::from_str(
            r#"{"data":[{"id":"al","type":"albums","attributes":{"title":"Disco","releaseDate":"2020-01-31"},
               "relationships":{"coverArt":{"data":[{"id":"art","type":"artworks"}]},
                                "artists":{"data":[{"id":"a1","type":"artists"}]}}}],
             "included":[{"id":"art","type":"artworks","attributes":{"files":[
                {"href":"80.jpg","meta":{"width":80,"height":80}},{"href":"1280.jpg","meta":{"width":1280,"height":1280}}]}},
                {"id":"a1","type":"artists","attributes":{"name":"Rosalía"}}]}"#,
        )
        .unwrap();
        let order = vec![
            ("1".to_string(), Some(4)),
            ("2".to_string(), None),
            ("9".to_string(), None),
        ];
        let tracks = tidal_tracks(&order, &[tracks_doc, albums_doc]);
        assert_eq!(tracks.len(), 2);
        assert_eq!(
            tracks[0],
            Track {
                title: "Uno (Remastered)".into(),
                artists: vec!["Rosalía".into(), "Ozuna".into()],
                album: Some("Disco".into()),
                album_artist: Some("Rosalía".into()),
                date: Some("2020-01-31".into()),
                track_number: Some(4),
                duration: Some(205.0),
                isrc: Some("A".into()),
                cover: Some("1280.jpg".into()),
            }
        );
        assert_eq!(tracks[1].title, "Dos");
    }
}
