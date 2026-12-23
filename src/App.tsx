import { DragEvent, FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import {
  AudioFormat,
  BROWSERS,
  Download,
  YtdlpInfo,
  FORMATS,
  cancelDownload,
  isVideo,
  defaultOutputDir,
  isActive,
  loadQueue,
  newDownload,
  reduce,
  requeue,
  resolveUrl,
  saveQueue,
  searchMusic,
  sourceLabel,
  startDownload,
  updateYtdlp,
  ytdlpVersion,
} from "./downloads";
import { checkAppUpdate, installAppUpdate } from "./appUpdate";
import type { Update } from "@tauri-apps/plugin-updater";
import { HistoryEntry, addEntry, loadHistory, mediaKey, saveHistory } from "./history";
import { clipboardLinks, linksFromInput, songQueries } from "./links";
import { Search, SearchGroup, SearchKind, Song, searchSongs } from "./search";
import {
  Preview,
  PreviewGroup,
  Official,
  needsConfirmation,
  lookupQuery,
  officialQuery,
  pickOfficial,
  queueKey,
  setStreamingMatch,
  toGroup,
  toStreamingGroup,
  updateItem,
} from "./preview";
import {
  Credentials,
  EMPTY_CREDENTIALS,
  StreamingMatch,
  applyMatch,
  fetchStreaming,
  isStreamingUrl,
  matchTrack,
  toTags,
} from "./streaming";
import { loadSettings, saveSettings } from "./settings";
import { Theme, applyTheme, loadTheme } from "./theme";
import { HistoryList } from "./components/HistoryList";
import { InfoView } from "./components/InfoView";
import { PreviewCard } from "./components/PreviewCard";
import { QueueList } from "./components/QueueList";
import { SearchCard } from "./components/SearchCard";
import { LibraryView } from "./components/LibraryView";
import { PlayQueue } from "./components/PlayQueue";
import { PlayerBar } from "./components/PlayerBar";
import { FullPlayer } from "./components/FullPlayer";
import { usePlayer } from "./usePlayer";
import "./App.css";

const TABS: { value: View; label: string }[] = [
  { value: "queue", label: "Descargas" },
  { value: "library", label: "Biblioteca" },
  { value: "playing", label: "Reproduciendo" },
  { value: "history", label: "Historial" },
  { value: "info", label: "Información" },
];

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "Sistema" },
  { value: "light", label: "Claro" },
  { value: "dark", label: "Oscuro" },
];

/** Enlaces que se analizan a la vez al pegar varios. */
const RESOLVE_PARALLEL = 3;
/** Canciones de Spotify/Tidal que se buscan a la vez en YouTube Music. */
const MATCH_PARALLEL = 3;
/** Nombres que se buscan a la vez al escribir varios. */
const SEARCH_PARALLEL = 3;
const LAST_CLIPBOARD_KEY = "lastClipboardLinks";
const LIBRARY_DIR_KEY = "libraryDir";

type View = "queue" | "library" | "playing" | "history" | "info";

const saved = loadSettings();
const restoredQueue = loadQueue();

async function notify(title: string, body: string) {
  try {
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === "granted";
    if (granted) sendNotification({ title, body });
  } catch {
    // Sin permiso o sin soporte: la notificación es opcional.
  }
}

function App() {
  const [url, setUrl] = useState("");
  const [format, setFormat] = useState<AudioFormat>(saved.format ?? "best");
  const [outputDir, setOutputDir] = useState(saved.outputDir ?? "");
  const [cookies, setCookies] = useState(saved.cookies ?? "");
  const [watchClipboard, setWatchClipboard] = useState(saved.watchClipboard ?? true);
  const [organize, setOrganize] = useState(saved.organize ?? false);
  const [preferOfficial, setPreferOfficial] = useState(saved.preferOfficial ?? true);
  const [musicbrainz, setMusicbrainz] = useState(saved.musicbrainz ?? true);
  const [credentials, setCredentials] = useState<Credentials>(saved.credentials ?? EMPTY_CREDENTIALS);
  const [downloads, setDownloads] = useState<Download[]>(restoredQueue);
  const [ytdlp, setYtdlp] = useState<YtdlpInfo | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const [appUpdate, setAppUpdate] = useState<Update | null>(null);
  /** Progreso de la instalación (undefined = no se está instalando). */
  const [installing, setInstalling] = useState<number | null | undefined>(undefined);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [concurrency, setConcurrency] = useState(saved.concurrency ?? 3);
  const [resolving, setResolving] = useState<{ done: number; total: number } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [search, setSearch] = useState<Search | null>(null);
  /** Cambia con cada búsqueda, para descartar las respuestas de la anterior. */
  const searchId = useRef(0);
  const [clipboardOffer, setClipboardOffer] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [view, setView] = useState<View>("queue");
  /** Pestaña a la que vuelve el botón de la cola del reproductor. */
  const [lastView, setLastView] = useState<View>("library");
  const [libraryDir, setLibraryDir] = useState(() => localStorage.getItem(LIBRARY_DIR_KEY) ?? "");
  const [libraryVersion, setLibraryVersion] = useState(0);
  const libraryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const player = usePlayer();
  const [fullPlayer, setFullPlayer] = useState(false);
  const closeFullPlayer = useCallback(() => setFullPlayer(false), []);
  const nextId = useRef(Math.max(0, ...restoredQueue.map((d) => d.id)) + 1);
  const batch = useRef({ done: 0, failed: 0 });
  const started = useRef(new Set<number>());
  const groupId = useRef(0);
  /** Grupos de vista previa ya confirmados o descartados: sus canciones dejan de buscarse. */
  const closedGroups = useRef(new Set<string>());
  // Para leer la vista previa actual después de esperar a yt-dlp (el usuario puede haberla tocado).
  const previewRef = useRef(preview);
  previewRef.current = preview;

  useEffect(() => saveHistory(history), [history]);
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(
    () =>
      saveSettings({
        format,
        outputDir,
        cookies,
        concurrency,
        watchClipboard,
        organize,
        preferOfficial,
        musicbrainz,
        credentials,
      }),
    [format, outputDir, cookies, concurrency, watchClipboard, organize, preferOfficial, musicbrainz, credentials],
  );
  useEffect(() => saveQueue(downloads), [downloads]);
  useEffect(() => {
    if (libraryDir) localStorage.setItem(LIBRARY_DIR_KEY, libraryDir);
    else localStorage.removeItem(LIBRARY_DIR_KEY);
  }, [libraryDir]);

  useEffect(() => {
    if (!outputDir) {
      defaultOutputDir()
        .then(setOutputDir)
        .catch(() => setOutputDir(""));
    }
    ytdlpVersion()
      .then(setYtdlp)
      .catch(() => setYtdlp(null));
  }, []);

  // Al volver a la ventana, si has copiado enlaces nuevos de YouTube, SoundCloud…, se ofrecen.
  // Solo se recuerdan los enlaces (nunca el resto del texto copiado) para no ofrecerlos dos veces.
  useEffect(() => {
    if (!watchClipboard) {
      setClipboardOffer(null);
      return;
    }
    async function check() {
      let text: string;
      try {
        text = await readText();
      } catch {
        return; // Portapapeles vacío o sin texto.
      }
      const links = clipboardLinks(text);
      const key = links.join("\n");
      if (!key || key === localStorage.getItem(LAST_CLIPBOARD_KEY)) return;
      localStorage.setItem(LAST_CLIPBOARD_KEY, key);
      setClipboardOffer(links);
    }
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [watchClipboard]);

  function remember(d: Download, path: string) {
    setHistory((list) =>
      addEntry(list, {
        key: mediaKey(d.url),
        url: d.url,
        title: d.title ?? path.split(/[\\/]/).pop() ?? d.url,
        path,
        format: d.format,
        thumbnail: d.thumbnail ?? null,
        date: new Date().toISOString(),
      }),
    );
  }

  // Aviso del sistema cuando se vacía la cola, con el resumen de lo que se ha hecho.
  const busy = downloads.some((d) => d.status === "queued" || isActive(d));
  useEffect(() => {
    const { done, failed } = batch.current;
    if (busy || done + failed === 0) return;
    batch.current = { done: 0, failed: 0 };
    const parts = [done && `${done} completada${done === 1 ? "" : "s"}`, failed && `${failed} con error`];
    notify("Descargas terminadas", parts.filter(Boolean).join(" · "));
  }, [busy]);

  // Al abrir, se comprueba en segundo plano si hay una versión nueva de la app.
  useEffect(() => {
    const t = setTimeout(() => checkAppUpdate().then(setAppUpdate), 3000);
    return () => clearTimeout(t);
  }, []);

  /** Un solo botón para todo: busca versión nueva de la app y actualiza yt-dlp. */
  async function checkUpdate() {
    setUpdating(true);
    setUpdateMessage(null);
    try {
      const app = await checkAppUpdate();
      setAppUpdate(app);
      const result = await updateYtdlp();
      setYtdlp(await ytdlpVersion());
      const parts = [
        app ? `Hay una versión nueva de la app (${app.version})` : "La app está al día",
        result.changed ? `yt-dlp actualizado a ${result.version}` : "yt-dlp está al día",
      ];
      setUpdateMessage(parts.join(" · "));
    } catch (err) {
      setUpdateMessage(String(err));
    } finally {
      setUpdating(false);
    }
  }

  async function installUpdate() {
    if (!appUpdate) return;
    setInstalling(0);
    try {
      await installAppUpdate(appUpdate, setInstalling);
    } catch (err) {
      setInstalling(undefined);
      setUpdateMessage(`No se pudo actualizar la app: ${err}`);
    }
  }

  const update = (id: number, fn: (d: Download) => Download) =>
    setDownloads((list) => list.map((d) => (d.id === id ? fn(d) : d)));

  // Planificador: arranca descargas de la cola hasta llenar los huecos libres.
  useEffect(() => {
    const free = concurrency - downloads.filter(isActive).length;
    if (free <= 0) return;
    const next = downloads.filter((d) => d.status === "queued" && !started.current.has(d.id)).slice(0, free);
    if (next.length === 0) return;

    next.forEach((d) => started.current.add(d.id));
    setDownloads((list) => list.map((d) => (next.some((n) => n.id === d.id) ? { ...d, status: "starting" } : d)));

    for (const d of next) {
      startDownload(d, (ev) => {
        update(d.id, (cur) => reduce(cur, ev));
        if (ev.event === "title") d.title = ev.data.title;
        if (ev.event === "finished") {
          batch.current.done++;
          remember(d, ev.data.path);
          // La biblioteca se vuelve a leer cuando acaba una tanda (no con cada canción).
          clearTimeout(libraryTimer.current);
          libraryTimer.current = setTimeout(() => setLibraryVersion((v) => v + 1), 2000);
        }
        if (ev.event === "failed") batch.current.failed++;
      }).catch((err) => update(d.id, (cur) => ({ ...cur, status: "error", error: String(err) })));
    }
  }, [downloads, concurrency]);

  /** Añade a la cola, sin repetir lo que ya está pendiente o descargándose (ni dentro del propio lote). */
  function enqueue(items: Download[]) {
    setDownloads((list) => {
      const seen = new Set(
        list.filter((d) => d.status === "queued" || isActive(d)).map((d) => queueKey(d.url, d.format)),
      );
      const fresh = items.filter((d) => {
        const key = queueKey(d.url, d.format);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return [...list, ...fresh];
    });
    showView("queue");
  }

  async function chooseFolder() {
    const dir = await open({ directory: true, defaultPath: outputDir || undefined });
    if (typeof dir === "string") setOutputDir(dir);
  }

  /** Lo que se escribe o se suelta en la ventana: enlaces para añadir o nombres para buscar. */
  function addInput(text: string) {
    const queries = songQueries(text);
    if (queries.length === 0) {
      addLinks(text);
      return;
    }
    // Para vídeo se empieza por los videoclips: las canciones son audio con una imagen fija.
    runSearch(queries, search?.kind ?? (isVideo(format) ? "videos" : "songs"));
    // En ventanas pequeñas los resultados quedan por debajo del formulario.
    setTimeout(() => document.querySelector(".search")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  async function runSearch(queries: string[], kind: SearchKind) {
    const id = ++searchId.current;
    setSearch({ kind, groups: queries.map((query) => ({ query, results: null })) });
    const set = (i: number, fields: Partial<SearchGroup>) => {
      if (searchId.current !== id) return;
      setSearch((s) => s && { ...s, groups: s.groups.map((g, j) => (j === i ? { ...g, ...fields } : g)) });
    };
    let next = 0;
    const worker = async () => {
      while (next < queries.length && searchId.current === id) {
        const i = next++;
        try {
          set(i, { results: await searchSongs(queries[i], kind, cookies) });
        } catch (err) {
          set(i, { error: String(err) });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SEARCH_PARALLEL, queries.length) }, worker));
  }

  function closeSearch() {
    searchId.current++;
    setSearch(null);
  }

  function downloadSong(song: Song) {
    enqueue([
      newDownload(nextId.current++, {
        url: song.url,
        title: song.title,
        artist: song.artist,
        thumbnail: song.thumbnail,
        organize,
        lookup: musicbrainz && !isVideo(format) ? lookupQuery(song) : null,
        format,
        outputDir,
        cookies,
      }),
    ]);
  }

  /**
   * Analiza uno o varios enlaces con yt-dlp (sin descargar) y prepara la vista previa.
   * Un único enlace a una canción nueva va directo a la cola; lo demás pide confirmación.
   */
  async function addLinks(text: string) {
    const links = linksFromInput(text);
    if (links.length === 0 || !outputDir || resolving) return;

    setResolving({ done: 0, total: links.length });
    const groups: (PreviewGroup | null)[] = new Array(links.length).fill(null);
    const errors: Preview["errors"] = [];
    let next = 0;
    const worker = async () => {
      while (next < links.length) {
        const i = next++;
        try {
          const key = `g${groupId.current++}`;
          groups[i] = isStreamingUrl(links[i])
            ? toStreamingGroup(key, await fetchStreaming(links[i], credentials))
            : toGroup(key, await resolveUrl(links[i], cookies), history);
        } catch (err) {
          errors.push({ url: links[i], message: String(err) });
        }
        setResolving((r) => r && { ...r, done: r.done + 1 });
      }
    };
    await Promise.all(Array.from({ length: Math.min(RESOLVE_PARALLEL, links.length) }, worker));
    setResolving(null);

    const found = groups.filter((g): g is PreviewGroup => g !== null);
    const result: Preview = {
      // Para vídeo no se busca la versión de YouTube Music: es solo audio con una imagen fija.
      groups:
        preferOfficial && !isVideo(format)
          ? found
          : found.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, official: undefined })) })),
      errors,
      format,
      outputDir,
      cookies,
      organize,
      musicbrainz,
    };
    const current = previewRef.current;
    if (current) {
      // Ya había una vista previa abierta: se añade a ella, con el formato con que se abrió.
      setPreview({ ...current, groups: [...current.groups, ...result.groups], errors: [...current.errors, ...errors] });
    } else if (needsConfirmation(result)) {
      setPreview(result);
    } else {
      enqueue(toDownloads(result));
    }
    if (errors.length < links.length) setUrl("");
    if (current || needsConfirmation(result)) searchOfficials(result.groups, cookies);
    matchStreaming(result.groups, cookies);
  }

  /**
   * Busca en YouTube Music las canciones de Spotify/Tidal, unas pocas a la vez. Si se descarta la
   * vista previa (o el grupo), se deja de buscar.
   */
  function matchStreaming(groups: PreviewGroup[], cookies: string) {
    const jobs = groups.flatMap((g) =>
      g.items.flatMap((item, i) => (item.streaming?.state === "searching" ? [{ key: g.key, i, item }] : [])),
    );
    if (jobs.length === 0) return;
    const set = (key: string, i: number, fn: (m: StreamingMatch) => StreamingMatch) =>
      setPreview(
        (p) =>
          p &&
          updateItem(p, key, i, (it) =>
            // Si el usuario ya ha elegido una a mano, no se pisa.
            it.streaming && it.streaming.state === "searching" ? setStreamingMatch(it, fn(it.streaming), history) : it,
          ),
      );
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const { key, i, item } = jobs[next++];
        if (closedGroups.current.has(key)) continue;
        try {
          const result = await matchTrack(item.streaming!.track, cookies);
          set(key, i, (m) => applyMatch(m, result));
        } catch (err) {
          set(key, i, (m) => ({ ...m, state: "error", error: String(err) }));
        }
      }
    };
    for (let w = 0; w < Math.min(MATCH_PARALLEL, jobs.length); w++) worker();
  }

  /** Busca en segundo plano la versión oficial de los vídeos de la vista previa. */
  function searchOfficials(groups: PreviewGroup[], cookies: string) {
    for (const g of groups) {
      g.items.forEach((item, i) => {
        if (item.official?.state !== "searching") return;
        const done = (official: Official) =>
          setPreview((p) => p && updateItem(p, g.key, i, (it) => ({ ...it, official })));
        searchMusic(officialQuery(item), cookies)
          .then(async (results) => {
            const entry = pickOfficial(item, results);
            if (!entry) return done({ state: "none" });
            // La búsqueda "plana" no trae duración, artista ni canal: se lee la canción elegida.
            const info = await resolveUrl(entry.url, cookies).catch(() => null);
            if (info?.kind !== "single") return done({ state: "found", entry });
            const full = { ...entry, ...info, title: info.title ?? entry.title, index: 0 };
            // Si dura muy distinto (más de 1 min) probablemente es otra canción o un remix.
            const off = item.duration != null && full.duration != null && Math.abs(item.duration - full.duration) > 60;
            done(off ? { state: "none" } : { state: "found", entry: full });
          })
          .catch(() => done({ state: "none" }));
      });
    }
  }

  function toDownloads(p: Preview): Download[] {
    return p.groups.flatMap((g) =>
      g.items
        .filter((i) => i.checked)
        .map((i) => {
          const s = i.streaming;
          if (s) {
            const t = s.track;
            return newDownload(nextId.current++, {
              url: i.url,
              title: t.title,
              artist: i.artist,
              thumbnail: t.cover ?? s.chosen?.thumbnail ?? g.thumbnail,
              organize: p.organize,
              tags: toTags(t),
              cover: t.cover,
              // MusicBrainz solo hace falta si el servicio no da el álbum (Spotify sin claves).
              lookup:
                p.musicbrainz && !isVideo(p.format) && !t.album
                  ? lookupQuery({ ...i, topic: true, artist: t.artists[0] ?? null })
                  : null,
              format: p.format,
              outputDir: p.outputDir,
              cookies: p.cookies,
              playlist: g.folder,
              index: i.index,
              album: g.album,
            });
          }
          return newDownload(nextId.current++, {
            url: i.url,
            title: i.title,
            artist: i.artist,
            thumbnail: i.thumbnail ?? g.thumbnail,
            source: sourceLabel(i.source),
            organize: p.organize,
            lookup: p.musicbrainz && !isVideo(p.format) ? lookupQuery(i) : null,
            format: p.format,
            outputDir: p.outputDir,
            cookies: p.cookies,
            playlist: g.folder,
            index: i.index,
            album: g.album,
          });
        }),
    );
  }

  function closePreview() {
    preview?.groups.forEach((g) => closedGroups.current.add(g.key));
    setPreview(null);
  }

  function confirmPreview() {
    if (!preview) return;
    enqueue(toDownloads(preview));
    closePreview();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    addInput(url);
  }

  // Intro añade o busca; Mayús+Intro hace salto de línea para escribir varias líneas.
  function onUrlKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      addInput(url);
    }
  }

  // Arrastrar enlaces desde el navegador (el arrastre nativo de archivos está desactivado en tauri.conf.json).
  function onDragOver(e: DragEvent) {
    if (![...e.dataTransfer.types].some((t) => t === "text/uri-list" || t === "text/plain")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDragging(true);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    // text/uri-list admite comentarios con "#".
    const links = text
      .split(/\r?\n/)
      .filter((l) => !l.startsWith("#"))
      .join("\n");
    if (links.trim()) addInput(links);
  }

  function cancel(d: Download) {
    if (d.status === "queued") {
      update(d.id, (cur) => ({ ...cur, status: "cancelled" }));
    } else {
      cancelDownload(d.id);
    }
  }

  function cancelAll() {
    downloads.filter((d) => d.status === "queued" || isActive(d)).forEach(cancel);
  }

  // Al reintentar se usa un id nuevo para que los eventos tardíos del intento anterior no lo pisen.
  function retry(d: Download) {
    const id = nextId.current++;
    update(d.id, (cur) => ({ ...requeue(cur), id }));
  }

  function retryFailed() {
    downloads.filter((d) => d.status === "error" || d.status === "cancelled").forEach(retry);
  }

  function redownload(entry: HistoryEntry) {
    enqueue([
      newDownload(nextId.current++, {
        url: entry.url,
        title: entry.title,
        thumbnail: entry.thumbnail,
        format: entry.format,
        outputDir,
        cookies,
      }),
    ]);
  }

  async function chooseLibraryFolder() {
    const dir = await open({ directory: true, defaultPath: libraryDir || outputDir || undefined });
    if (typeof dir === "string") setLibraryDir(dir === outputDir ? "" : dir);
  }

  async function playFile(path: string) {
    try {
      await player.playFiles([path]);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  }

  function showView(v: View) {
    if (v !== "playing") setLastView(v);
    setView(v);
  }

  async function reveal(path: string) {
    try {
      await revealItemInDir(path);
    } catch {
      alert("No encuentro el archivo. Puede que lo hayas movido o borrado.");
    }
  }

  function clearHistory() {
    if (confirm("¿Borrar todo el historial? Los archivos descargados no se tocan.")) setHistory([]);
  }

  function clearFinished() {
    setDownloads((list) => list.filter((d) => d.status !== "done" && d.status !== "cancelled"));
  }

  const count = (s: Download["status"][]) => downloads.filter((d) => s.includes(d.status)).length;
  const running = count(["starting", "downloading", "processing"]);
  const queued = count(["queued"]);
  const done = count(["done"]);
  const failed = count(["error", "cancelled"]);
  const formatHint = FORMATS.find((f) => f.value === format)?.hint;
  const lines = url.split("\n").length;
  const searching = songQueries(url).length > 0;

  return (
    <main
      className={`app ${player.current ? "with-player" : ""}`}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {dragging && (
        <div className="drop-overlay" onDragLeave={() => setDragging(false)}>
          Suelta los enlaces para añadirlos
        </div>
      )}

      <header>
        <div>
          <h1>Music Downloader</h1>
          <p className="subtitle">
            Escribe el nombre de una canción, o pega o arrastra enlaces de canciones o playlists de YouTube, SoundCloud o cualquier web compatible con
            yt-dlp. De Spotify y Tidal se copian las listas buscando cada canción en YouTube Music.
          </p>
        </div>
        <div className="theme" role="group" aria-label="Tema">
          {THEMES.map((t) => (
            <button
              key={t.value}
              type="button"
              className={theme === t.value ? "selected" : ""}
              aria-pressed={theme === t.value}
              onClick={() => setTheme(t.value)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {appUpdate && (
        <div className="card banner">
          <span className="grow-text">
            {installing === undefined
              ? `Hay una versión nueva de Music Downloader (${appUpdate.version}).`
              : `Descargando la actualización${installing != null ? ` · ${installing} %` : "…"} La app se reiniciará sola.`}
          </span>
          {installing === undefined && (
            <>
              <button type="button" className="secondary" onClick={() => setAppUpdate(null)}>
                Más tarde
              </button>
              <button
                type="button"
                onClick={installUpdate}
                disabled={busy}
                title={busy ? "Espera a que terminen las descargas" : undefined}
              >
                Actualizar y reiniciar
              </button>
            </>
          )}
        </div>
      )}

      {clipboardOffer && (
        <div className="card banner">
          <span className="grow-text">
            {clipboardOffer.length === 1 ? (
              <>
                Has copiado <span className="mono">{clipboardOffer[0]}</span>
              </>
            ) : (
              `Has copiado ${clipboardOffer.length} enlaces`
            )}
          </span>
          <button type="button" className="secondary" onClick={() => setClipboardOffer(null)}>
            Ignorar
          </button>
          <button
            type="button"
            disabled={!!resolving || !outputDir}
            onClick={() => {
              addLinks(clipboardOffer.join("\n"));
              setClipboardOffer(null);
            }}
          >
            Añadir
          </button>
        </div>
      )}

      {/* En ventanas anchas (pantalla completa) estas dos columnas van lado a lado. */}
      <div className="columns">
        <section className="col col-input">
          <form className="card form" onSubmit={submit}>
            <textarea
              className="url"
              placeholder="Nombre de una canción, o enlace de una canción o playlist (varios, uno por línea)"
              aria-label="Nombre o enlace"
              value={url}
              rows={Math.min(Math.max(lines, 1), 5)}
              onChange={(e) => setUrl(e.currentTarget.value)}
              onKeyDown={onUrlKeyDown}
              autoFocus
            />
            <div className="presets" role="radiogroup" aria-label="Preset">
              {FORMATS.map((f) => [
                f.value === "mp4" && <span key="sep" className="presets-sep" aria-hidden="true" />,
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={format === f.value}
                  className={format === f.value ? "selected" : ""}
                  onClick={() => setFormat(f.value)}
                >
                  {f.label}
                </button>,
              ])}
            </div>
            {formatHint && <p className="hint">{formatHint}</p>}
            <div className="row">
              <label>
                Cookies del navegador
                <select value={cookies} onChange={(e) => setCookies(e.currentTarget.value)}>
                  {BROWSERS.map((b) => (
                    <option key={b.value} value={b.value}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grow">
                Carpeta de destino
                <div className="folder">
                  <span title={outputDir}>{outputDir || "Elige una carpeta"}</span>
                  <button type="button" className="secondary" onClick={chooseFolder}>
                    Cambiar
                  </button>
                </div>
              </label>
            </div>
            <div className="options">
              <label className="inline check">
                <input type="checkbox" checked={organize} onChange={(e) => setOrganize(e.currentTarget.checked)} />
                Ordenar en carpetas Artista/Álbum
              </label>
              <label className="inline check">
                <input
                  type="checkbox"
                  checked={preferOfficial}
                  onChange={(e) => setPreferOfficial(e.currentTarget.checked)}
                />
                Buscar la versión oficial de YouTube Music
              </label>
              <label className="inline check" title="Álbum, fecha y número de pista de la base de datos libre MusicBrainz">
                <input type="checkbox" checked={musicbrainz} onChange={(e) => setMusicbrainz(e.currentTarget.checked)} />
                Completar metadatos con MusicBrainz
              </label>
            </div>
            {cookies && (
              <p className="hint">
                Usa tu sesión de {BROWSERS.find((b) => b.value === cookies)?.label} (por ejemplo, para YouTube Music
                Premium).
                {cookies === "safari" &&
                  " En Mac, Safari exige dar a la app «Acceso total al disco» en Ajustes › Privacidad."}
                {cookies !== "safari" && cookies !== "firefox" && " En Mac te pedirá permiso del llavero la primera vez."}
              </p>
            )}
            <button type="submit" disabled={!url.trim() || (!searching && (!outputDir || !!resolving))}>
              {searching
                ? "Buscar"
                : resolving
                  ? resolving.total > 1
                    ? `Analizando enlaces… ${resolving.done} de ${resolving.total}`
                    : "Analizando enlace…"
                  : preview
                    ? "Añadir a la vista previa"
                    : "Añadir a la cola"}
            </button>
          </form>

          {search && (
            <SearchCard
              search={search}
              format={format}
              downloads={downloads}
              history={history}
              canDownload={!!outputDir}
              onKind={(kind) => runSearch(search.groups.map((g) => g.query), kind)}
              onDownload={downloadSong}
              onClose={closeSearch}
            />
          )}

          {preview && (
            <PreviewCard preview={preview} onChange={setPreview} onConfirm={confirmPreview} onDiscard={closePreview} />
          )}

        </section>

        <section className="col col-output">
          <nav className="tabs" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.value}
                role="tab"
                aria-selected={view === t.value}
                className={view === t.value ? "selected" : ""}
                onClick={() => showView(t.value)}
              >
                {t.label}
                {t.value === "queue" && downloads.length > 0 && ` (${downloads.length})`}
                {t.value === "playing" && player.queue.length > 0 && ` (${player.queue.length})`}
                {t.value === "history" && history.length > 0 && ` (${history.length})`}
              </button>
            ))}
          </nav>

          {view === "library" && (
            <LibraryView
              dir={libraryDir || outputDir}
              version={libraryVersion}
              player={player}
              onChooseFolder={chooseLibraryFolder}
            />
          )}

          {view === "playing" && <PlayQueue player={player} />}

          {view === "info" && (
            <InfoView ytdlpVersion={ytdlp?.version ?? null} credentials={credentials} onCredentials={setCredentials} />
          )}

          {view === "history" && (
            <HistoryList
              history={history}
              onReveal={reveal}
              onRedownload={redownload}
              onClear={clearHistory}
              onPlay={playFile}
            />
          )}

          {view === "queue" && downloads.length > 0 && (
            <div className="toolbar">
              <span className="meta">
                {[
                  running && `${running} descargando`,
                  queued && `${queued} en cola`,
                  done && `${done} completadas`,
                  failed && `${failed} con error o canceladas`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <label className="inline">
                A la vez
                <select value={concurrency} onChange={(e) => setConcurrency(Number(e.currentTarget.value))}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              {failed > 0 && (
                <button className="secondary" onClick={retryFailed}>
                  Reintentar
                </button>
              )}
              {(running > 0 || queued > 0) && (
                <button className="secondary" onClick={cancelAll}>
                  Cancelar todo
                </button>
              )}
              {(done > 0 || downloads.some((d) => d.status === "cancelled")) && (
                <button className="secondary" onClick={clearFinished}>
                  Limpiar
                </button>
              )}
            </div>
          )}

          {view === "queue" && (
            <QueueList downloads={downloads} onCancel={cancel} onRetry={retry} onReveal={reveal} onPlay={playFile} />
          )}
        </section>
      </div>

      <footer className="footer meta">
        <span>
          yt-dlp {ytdlp ? ytdlp.version : "…"}
          {ytdlp?.updated && " (actualizado desde la app)"}
        </span>
        <button
          className="secondary"
          onClick={checkUpdate}
          disabled={updating || busy}
          title={busy ? "Espera a que terminen las descargas" : undefined}
        >
          {updating ? "Buscando…" : "Buscar actualizaciones"}
        </button>
        {updateMessage && <span>{updateMessage}</span>}
        <label className="inline footer-option">
          <input
            type="checkbox"
            checked={watchClipboard}
            onChange={(e) => setWatchClipboard(e.currentTarget.checked)}
          />
          Detectar enlaces copiados
        </label>
      </footer>

      <PlayerBar
        player={player}
        queueOpen={view === "playing"}
        onToggleQueue={() => setView(view === "playing" ? lastView : "playing")}
        onFullScreen={() => setFullPlayer(true)}
      />
      {fullPlayer && <FullPlayer player={player} onClose={closeFullPlayer} />}
    </main>
  );
}

export default App;
