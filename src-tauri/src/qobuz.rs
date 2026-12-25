//! Playlists y álbumes de Qobuz. Su web no admite que un programa pida las páginas por su cuenta,
//! así que se abre la página en una ventana normal, a la vista, y se copian las canciones que
//! aparecen en ella (`qobuz_reader.js`). Si la lista sale cortada, el usuario puede cargar más
//! desde la propia página, o cerrar la ventana y seguir con lo que haya.
//!
//! La ventana no está en `capabilities/`: la página no puede llamar a ningún comando de la app.

use std::sync::{Mutex, mpsc};
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::streaming::{Kind, Link, List, Service, Track};

pub const WINDOW: &str = "qobuz";
const READER: &str = include_str!("qobuz_reader.js");
const POLL: Duration = Duration::from_millis(700);
/// Sin ninguna canción a la vista en este tiempo, se da por imposible.
const LOAD_TIMEOUT: Duration = Duration::from_secs(90);
/// Lo que se espera a que el usuario cargue el resto de una lista cortada.
const PARTIAL_TIMEOUT: Duration = Duration::from_secs(300);
/// Canciones que enseña la página de entrada.
const PAGE_SIZE: usize = 50;

/// Solo hay una ventana de Qobuz: varios enlaces pegados a la vez se leen por turnos.
static TURN: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
struct Row {
    title: String,
    artist: Option<String>,
    album: Option<String>,
    number: Option<String>,
    duration: Option<String>,
    cover: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
struct Page {
    state: String,
    title: Option<String>,
    artist: Option<String>,
    cover: Option<String>,
    total: Option<usize>,
    tracks: Vec<Row>,
}

impl Page {
    fn complete(&self) -> bool {
        match self.total {
            Some(total) => self.tracks.len() >= total,
            None => self.tracks.len() != PAGE_SIZE,
        }
    }
}

/// Página de la web pública que enseña la lista. Los enlaces de compartir (open.qobuz.com y
/// play.qobuz.com) llevan al reproductor, que no la enseña así.
fn page_url(url: &str, link: &Link) -> Result<String, String> {
    if link.kind == Kind::Track {
        return Err("De Qobuz se leen playlists y álbumes, no canciones sueltas. Escribe el nombre de la canción para buscarla.".into());
    }
    let clean = url.trim().split(['?', '#']).next().unwrap_or_default();
    let host = clean
        .split_once("://")
        .and_then(|(_, rest)| rest.split('/').next())
        .unwrap_or_default()
        .to_lowercase();
    if host == "www.qobuz.com" || host == "qobuz.com" {
        return Ok(clean.replacen("http://", "https://", 1));
    }
    match link.kind {
        Kind::Playlist => Ok(format!("https://www.qobuz.com/us-en/playlists/{}", link.id)),
        // La página de un álbum lleva también su nombre, que el enlace de compartir no trae.
        _ => Err("Busca el álbum en www.qobuz.com y pega el enlace de esa página: el de compartir no enseña la lista de canciones.".into()),
    }
}

/// "3:44" o "00:02:56" → segundos.
fn seconds(text: &str) -> Option<f64> {
    let parts: Vec<u32> = text
        .trim()
        .split(':')
        .map(|p| p.trim().parse().ok())
        .collect::<Option<_>>()?;
    (2..=3)
        .contains(&parts.len())
        .then(|| parts.iter().fold(0, |acc, p| acc * 60 + p) as f64)
}

fn to_list(link: &Link, page: Page) -> List {
    let album = link.kind == Kind::Album;
    let read = page.tracks.len();
    let note = (!page.complete()).then(|| match page.total {
        Some(total) => format!("La página de Qobuz solo ha enseñado {read} de {total} canciones."),
        None => format!(
            "La página de Qobuz enseña {read} canciones de entrada; puede que la lista tenga más."
        ),
    });
    let tracks = page
        .tracks
        .into_iter()
        .map(|r| Track {
            title: r.title.trim_end_matches("(Explicit)").trim().to_string(),
            artists: r
                .artist
                .or_else(|| page.artist.clone().filter(|_| album))
                .into_iter()
                .collect(),
            album: if album { page.title.clone() } else { r.album },
            album_artist: page.artist.clone().filter(|_| album),
            date: None, // Depende del idioma de la página ("2/4/77"): lo completa MusicBrainz.
            track_number: r.number.filter(|_| album).and_then(|n| n.parse().ok()),
            duration: r.duration.as_deref().and_then(seconds),
            isrc: None,
            cover: r.cover.or_else(|| page.cover.clone().filter(|_| album)),
        })
        .collect();
    List {
        service: Service::Qobuz,
        kind: link.kind,
        title: page.title,
        cover: page.cover,
        tracks,
        note,
    }
}

/// El resultado de `eval` llega en JSON; como el script ya devuelve un texto JSON, viene doble.
fn parse_page(raw: &str) -> Option<Page> {
    match serde_json::from_str::<String>(raw) {
        Ok(inner) => serde_json::from_str(&inner).ok(),
        Err(_) => serde_json::from_str(raw).ok(),
    }
}

fn read_page(window: &WebviewWindow, id: &str) -> Option<Page> {
    let (tx, rx) = mpsc::channel();
    window
        .eval_with_callback(READER.replace("__ID__", id), move |raw| {
            let _ = tx.send(raw);
        })
        .ok()?;
    parse_page(&rx.recv_timeout(Duration::from_secs(5)).ok()?)
}

fn open(app: &AppHandle, url: &str) -> Result<WebviewWindow, String> {
    let url = url.parse().map_err(|_| "El enlace no es válido")?;
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(url))
        .title("Qobuz · leyendo la lista…")
        .inner_size(1000.0, 720.0)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build()
        .map_err(|e| format!("No se ha podido abrir la ventana de Qobuz: {e}"))
}

fn watch(app: &AppHandle, window: &WebviewWindow, id: &str) -> Result<Page, String> {
    let start = Instant::now();
    let mut last: Option<Page> = None;
    loop {
        std::thread::sleep(POLL);
        if app.get_webview_window(WINDOW).is_none() {
            return last.ok_or("Se ha cerrado la ventana de Qobuz antes de leer la lista".into());
        }
        if let Some(page) = read_page(window, id) {
            if page.state == "denied" {
                return Err("Qobuz no ha dejado abrir la página. Prueba más tarde.".into());
            }
            if page.state == "ready" {
                // Dos lecturas iguales: la página ha terminado de pintar la lista.
                let stable = last.as_ref() == Some(&page);
                if stable && page.complete() {
                    return Ok(page);
                }
                if !stable {
                    let total = page.total.map(|t| format!(" de {t}")).unwrap_or_default();
                    let _ = window.set_title(&format!(
                        "Qobuz · {}{total} canciones · carga más en la página, o cierra esta ventana para seguir",
                        page.tracks.len()
                    ));
                }
                last = Some(page);
            }
        }
        match last {
            None if start.elapsed() > LOAD_TIMEOUT => {
                return Err(
                    "No se han encontrado canciones en la página de Qobuz (¿es una lista privada?)"
                        .into(),
                );
            }
            Some(page) if start.elapsed() > PARTIAL_TIMEOUT => return Ok(page),
            _ => {}
        }
    }
}

/// Lee una playlist o un álbum. Bloquea hasta que la lista está leída o se cierra la ventana.
pub fn fetch(app: &AppHandle, url: &str, link: &Link) -> Result<List, String> {
    let url = page_url(url, link)?;
    let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    let window = open(app, &url)?;
    let page = watch(app, &window, &link.id);
    let _ = window.destroy();
    // El cierre no es inmediato, y la siguiente lista usa el mismo nombre de ventana.
    for _ in 0..50 {
        if app.get_webview_window(WINDOW).is_none() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Ok(to_list(link, page?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::streaming::parse_link;

    fn page_of(url: &str) -> Result<String, String> {
        page_url(url, &parse_link(url).unwrap())
    }

    #[test]
    fn picks_the_public_page() {
        let public = "https://www.qobuz.com/us-en/playlists/3384606";
        assert_eq!(
            page_of("https://open.qobuz.com/playlist/3384606").unwrap(),
            public
        );
        assert_eq!(
            page_of("https://play.qobuz.com/playlist/3384606?x=1").unwrap(),
            public
        );
        let album = "https://www.qobuz.com/es-es/album/rumours-fleetwood-mac/0603497941032";
        assert_eq!(page_of(&format!("{album}?ref=a#b")).unwrap(), album);
        assert!(page_of("https://open.qobuz.com/album/0603497941032").is_err());
        assert!(page_of("https://open.qobuz.com/track/123").is_err());
    }

    #[test]
    fn parses_durations() {
        assert_eq!(seconds("3:44"), Some(224.0));
        assert_eq!(seconds("00:02:56"), Some(176.0));
        assert_eq!(seconds("1:00:01"), Some(3601.0));
        assert_eq!(seconds("--"), None);
    }

    #[test]
    fn builds_playlist_and_album() {
        let raw = r#"{"state":"ready","title":"Alternative","artist":null,"cover":null,"total":3,"tracks":[
            {"title":"Conceited (Explicit)","artist":"Curtis Waters","album":"Conceited","number":"1","duration":"2:01","cover":null},
            {"title":"Young","artist":"Vacations","album":"Vibes","number":"2","duration":"3:09","cover":null}]}"#;
        // Doble JSON, como lo devuelve el WebView, o simple.
        let page = parse_page(&serde_json::to_string(raw).unwrap()).unwrap();
        assert_eq!(Some(&page), parse_page(raw).as_ref());
        assert!(!page.complete());

        let link = parse_link("https://open.qobuz.com/playlist/1").unwrap();
        let list = to_list(&link, page.clone());
        assert_eq!(
            list.note.as_deref(),
            Some("La página de Qobuz solo ha enseñado 2 de 3 canciones.")
        );
        assert_eq!(list.tracks[0].title, "Conceited");
        assert_eq!(list.tracks[0].artists, ["Curtis Waters"]);
        assert_eq!(list.tracks[0].album.as_deref(), Some("Conceited"));
        assert_eq!(list.tracks[0].duration, Some(121.0));
        assert_eq!(list.tracks[0].track_number, None);

        let link = parse_link("https://www.qobuz.com/us-en/album/a-b/9").unwrap();
        let mut page = Page {
            total: Some(2),
            artist: Some("Varios".into()),
            ..page
        };
        page.tracks[1].artist = None;
        let list = to_list(&link, page);
        assert!(list.note.is_none());
        assert_eq!(list.tracks[1].artists, ["Varios"]);
        assert_eq!(list.tracks[1].album.as_deref(), Some("Alternative"));
        assert_eq!(list.tracks[1].track_number, Some(2));
    }
}
