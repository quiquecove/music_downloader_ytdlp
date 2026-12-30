import { DragEvent, FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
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
  NO_OPUS_HINT,
  cancelDownload,
  chosenSource,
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
import { useOwnPlaylists } from "./useOwnPlaylists";
import { useTransfer } from "./useTransfer";
import { describeSummary } from "./transfer";
import { checkAppUpdate, installAppUpdate } from "./appUpdate";
import type { Update } from "@tauri-apps/plugin-updater";
import { HistoryEntry, addEntry, loadHistory, mediaKey, saveHistory } from "./history";
import { clipboardKey, clipboardLinks, linksFromInput, songQueries } from "./links";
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
import {
  SavedPlaylist,
  addReview,
  canAutoSync,
  follow,
  loadPlaylists,
  markSeen,
  planSync,
  playlistId,
  savePlaylists,
  savedFolder,
  trackKey,
} from "./playlists";
import { linkFolder, numberLinked } from "./linkFolder";
import { loadSettings, saveSettings } from "./settings";
import { Theme, applyTheme, loadTheme } from "./theme";
import { HistoryList } from "./components/HistoryList";
import { InfoView } from "./components/InfoView";
import { PreviewCard } from "./components/PreviewCard";
import { QueueList } from "./components/QueueList";
import { SearchCard } from "./components/SearchCard";
import { LibraryView } from "./components/LibraryView";
import { PlaylistPicker } from "./components/PlaylistPicker";
import { PlaylistsView } from "./components/PlaylistsView";
import { PlayQueue } from "./components/PlayQueue";
import { PlayerBar } from "./components/PlayerBar";
import { FullPlayer } from "./components/FullPlayer";
import { withAlternative } from "./alternatives";
import { findVideo } from "./findSong";
import { addUnresolved, unresolvedItems, unresolvedReason } from "./unresolved";
import { useAlternatives } from "./useAlternatives";
import { usePlayer } from "./usePlayer";
import { useShortcuts } from "./useShortcuts";
import { scanLibrary } from "./library";
import { useMiniPlayer } from "./miniPlayer";
import "./App.css";

const TABS: { value: View; label: string }[] = [
  { value: "queue", label: "Descargas" },
  { value: "playlists", label: "Playlists" },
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

type View = "queue" | "playlists" | "library" | "playing" | "history" | "info";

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
  const [avoidOpus, setAvoidOpus] = useState(saved.avoidOpus ?? true);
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
  const transfer = useTransfer((s) => {
    if (!s.cancelled) notify(s.stopped ? "No se ha terminado de pasar la música" : "Música pasada", s.stopped ?? describeSummary(s));
  });
  const [concurrency, setConcurrency] = useState(saved.concurrency ?? 3);
  const [resolving, setResolving] = useState<{ done: number; total: number } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [search, setSearch] = useState<Search | null>(null);
  /** Cambia con cada búsqueda, para descartar las respuestas de la anterior. */
  const searchId = useRef(0);
  const [clipboardOffer, setClipboardOffer] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [playlists, setPlaylists] = useState<SavedPlaylist[]>(loadPlaylists);
  /** Playlists que se están sincronizando, con lo que hace cada una. */
  const [syncing, setSyncing] = useState<Record<string, string>>({});
  const syncRunning = useRef(false);
  const [view, setView] = useState<View>("queue");
  /** Pestaña a la que vuelve el botón de la cola del reproductor. */
  const [lastView, setLastView] = useState<View>("library");
  const [libraryDir, setLibraryDir] = useState(() => localStorage.getItem(LIBRARY_DIR_KEY) ?? "");
  const [libraryVersion, setLibraryVersion] = useState(0);
  const libraryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { alternatives, search: searchAlternatives, seed, choose, forget } = useAlternatives(cookies);
  const player = usePlayer();
  const own = useOwnPlaylists();
  const mini = useMiniPlayer(player);
  const shortcuts = useShortcuts(player);
  const [playbackSettings, setPlaybackSettings] = useState(false);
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
  // Igual para sincronizar playlists, que pasa un buen rato esperando a yt-dlp.
  const latest = useRef({ playlists, history, downloads });
  latest.current = { playlists, history, downloads };

  useEffect(() => saveHistory(history), [history]);
  useEffect(() => savePlaylists(playlists), [playlists]);
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(
    () =>
      saveSettings({
        format,
        outputDir,
        cookies,
        concurrency,
        watchClipboard,
        avoidOpus,
        organize,
        preferOfficial,
        musicbrainz,
        credentials,
      }),
    [format, outputDir, cookies, concurrency, watchClipboard, avoidOpus, organize, preferOfficial, musicbrainz, credentials],
  );
  useEffect(() => saveQueue(downloads), [downloads]);
  // "Al acabar la cola, seguir con la biblioteca": de la misma carpeta que muestra la pestaña.
  const setLibrarySource = player.setLibrarySource;
  useEffect(() => {
    const dir = libraryDir || outputDir;
    setLibrarySource(dir ? () => scanLibrary(dir) : null);
  }, [libraryDir, outputDir, setLibrarySource]);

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
  // Solo se recuerdan los enlaces (nunca el resto del texto copiado) para no ofrecer dos veces la misma copia.
  useEffect(() => {
    if (!watchClipboard) {
      setClipboardOffer(null);
      return;
    }
    async function check() {
      const change = await invoke<number | null>("clipboard_change").catch(() => null);
      const text = await readText().catch(() => ""); // Falla si está vacío o no hay texto.
      const links = clipboardLinks(text);
      const key = clipboardKey(links, change);
      if (!key) {
        // Se ha copiado otra cosa: si después se copia el mismo enlace, se vuelve a ofrecer.
        localStorage.removeItem(LAST_CLIPBOARD_KEY);
        return;
      }
      if (key === localStorage.getItem(LAST_CLIPBOARD_KEY)) return;
      localStorage.setItem(LAST_CLIPBOARD_KEY, key);
      setClipboardOffer(links);
    }
    check();
    // El "focus" de la página solo llega si el foco estaba en ella; el de la ventana, siempre.
    window.addEventListener("focus", check);
    const unlisten = getCurrentWindow().onFocusChanged(({ payload }) => {
      if (payload) check();
    });
    return () => {
      window.removeEventListener("focus", check);
      unlisten.then((f) => f());
    };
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
      startDownload(d, avoidOpus, (ev) => {
        update(d.id, (cur) => reduce(cur, ev));
        if (ev.event === "title") d.title = ev.data.title;
        if (ev.event === "finished") {
          batch.current.done++;
          remember(d, ev.data.path);
          const { sync } = d;
          if (sync) setPlaylists((list) => markSeen(list, sync.playlist, [sync.key]));
          // La biblioteca se vuelve a leer cuando acaba una tanda (no con cada canción).
          clearTimeout(libraryTimer.current);
          libraryTimer.current = setTimeout(() => setLibraryVersion((v) => v + 1), 2000);
        }
        if (ev.event === "failed") batch.current.failed++;
      }).catch((err) => update(d.id, (cur) => ({ ...cur, status: "error", error: String(err) })));
    }
  }, [downloads, concurrency, avoidOpus]);

  /** Añade a la cola, sin repetir lo que ya está pendiente o descargándose (ni dentro del propio lote). */
  function enqueue(items: Download[], show = true) {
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
    if (show) showView("queue");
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
        song: lookupQuery(song),
        format,
        outputDir,
        cookies,
      }),
    ]);
  }

  /**
   * Analiza uno o varios enlaces con yt-dlp (sin descargar) y prepara la vista previa.
   * Un único enlace a una canción nueva va directo a la cola; lo demás pide confirmación.
   * Con `save` (desde «Playlists») solo valen playlists, y salen marcadas para guardarse. Con
   * `folder`, además, enlazadas con esa carpeta ya descargada.
   */
  async function addLinks(text: string, save = false, folder?: string) {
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
          const group = await readLink(key, links[i], cookies);
          if (save && group.kind !== "playlist") throw "Es una canción suelta, no una playlist";
          const saved = latest.current.playlists.some((p) => p.id === playlistId(links[i]));
          const ready = { ...group, url: links[i], saved, follow: group.kind === "playlist" && (save || saved) };
          groups[i] = folder ? await withFolder(ready, folder) : ready;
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
    if (errors.length < links.length && !save) setUrl("");
    if (save) revealPreview();
    if (current || needsConfirmation(result)) searchOfficials(result.groups, cookies);
    matchStreaming(result.groups, cookies);
  }

  async function withFolder(group: PreviewGroup, dir: string): Promise<PreviewGroup> {
    const tracks = await scanLibrary(dir);
    if (tracks.length === 0) throw `No hay canciones en la carpeta ${dir}`;
    return linkFolder(group, dir, tracks, latest.current.history);
  }

  /** Enlaza una playlist de la vista previa con una carpeta que ya tiene canciones suyas. */
  async function linkPreviewFolder(key: string) {
    const dir = await open({ directory: true, defaultPath: outputDir || undefined });
    if (typeof dir !== "string") return;
    try {
      const tracks = await scanLibrary(dir);
      if (tracks.length === 0) throw "No hay canciones en esa carpeta.";
      const before = previewRef.current?.groups.find((g) => g.key === key);
      if (!before) return; // Se ha cerrado mientras se leía la carpeta.
      const link = (g: PreviewGroup) => linkFolder(g, dir, tracks, latest.current.history);
      const change = (p: Preview | null) =>
        p && { ...p, groups: p.groups.map((g) => (g.key === key ? link(g) : g)) };
      previewRef.current = change(previewRef.current); // Ya, sin esperar a que se pinte: lo mira matchStreaming.
      setPreview(change);
      // Las que estaban en la carpeta anterior no se habían buscado en YouTube Music.
      const after = link(before);
      const again = after.items.map((it, i) => (before.items[i].inFolder && !it.inFolder ? it : null));
      matchStreaming([after], cookies, (i) => again[i] !== null);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  }

  /** Lee un enlace, de Spotify/Tidal/Qobuz o de cualquier web de yt-dlp. */
  async function readLink(key: string, link: string, cookies: string): Promise<PreviewGroup> {
    return isStreamingUrl(link)
      ? toStreamingGroup(key, await fetchStreaming(link, credentials))
      : toGroup(key, await resolveUrl(link, cookies), latest.current.history);
  }

  /** La vista previa sale encima de las pestañas: en ventanas pequeñas puede quedar fuera de la vista. */
  function revealPreview() {
    setTimeout(() => document.querySelector(".preview")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  const changePlaylist = (id: string, fn: (p: SavedPlaylist) => SavedPlaylist) =>
    setPlaylists((list) => list.map((p) => (p.id === id ? fn(p) : p)));

  /** Sincroniza playlists guardadas, de una en una. */
  async function syncPlaylists(ids: string[]) {
    if (syncRunning.current) return;
    syncRunning.current = true;
    setSyncing(Object.fromEntries(ids.map((id) => [id, "En espera…"])));
    for (const id of ids) {
      try {
        await syncPlaylist(id);
      } catch (err) {
        changePlaylist(id, (p) => ({ ...p, error: err instanceof Error ? err.message : String(err) }));
      }
      setSyncing(({ [id]: _, ...rest }) => rest);
    }
    syncRunning.current = false;
  }

  /** Lee la playlist y pone en cola solo las canciones que no se habían visto. */
  async function syncPlaylist(id: string) {
    const find = () => latest.current.playlists.find((p) => p.id === id);
    const step = (text: string) => setSyncing((s) => ({ ...s, [id]: text }));
    const start = find();
    if (!start) return;
    step("Leyendo la playlist…");
    const useCookies = cookies || start.cookies;
    const group = await readLink(`s${groupId.current++}`, start.url, useCookies);
    if (group.kind !== "playlist") throw "El enlace ya no lleva a una playlist";
    const current = find(); // Se ha podido cambiar o quitar mientras se leía.
    if (!current) return;
    const { fresh, playlist } = planSync(current, group, latest.current.history, latest.current.downloads);
    changePlaylist(id, () => playlist);

    // Las de Spotify/Tidal se buscan en YouTube Music; solo se bajan solas las que encajan seguro.
    const items = [...fresh];
    const jobs = fresh.flatMap((item, i) => (item.streaming ? [i] : []));
    let next = 0;
    let matched = 0;
    const worker = async () => {
      while (next < jobs.length && find()) {
        const i = jobs[next++];
        const m = fresh[i].streaming!;
        step(`Buscando en YouTube Music… ${matched + 1} de ${jobs.length}`);
        const match = await matchTrack(m.track, useCookies)
          .then((r) => applyMatch(m, r))
          .catch((err): StreamingMatch => ({ ...m, state: "error", error: String(err) }));
        items[i] = setStreamingMatch(fresh[i], match, latest.current.history);
        matched++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(MATCH_PARALLEL, jobs.length) }, worker));

    const p = find();
    if (!p) return;
    // Mientras se buscaban, el usuario ha podido poner alguna en cola desde «Revisar».
    const taken = new Set(latest.current.downloads.flatMap((d) => (d.sync?.playlist === id ? [d.sync.key] : [])));
    const left = items.filter((i) => !taken.has(trackKey(i)) && !p.seen.includes(trackKey(i)));
    const owned = left.filter((i) => !i.checked && i.downloaded);
    const review = left.filter((i) => !i.checked && !i.downloaded);
    setPlaylists((list) => markSeen(list, id, owned.map(trackKey)));
    if (review.length > 0) changePlaylist(id, (cur) => addReview(cur, review));
    const queue = toDownloads({
      ...p,
      cookies: useCookies,
      errors: [],
      groups: [
        { ...group, url: p.url, folder: p.folder, album: p.album, linked: savedFolder(p), follow: true, items: left },
      ],
    });
    if (queue.length > 0) enqueue(queue, false);
  }

  // Al abrir la app se sincronizan las playlists que lo tengan activado.
  useEffect(() => {
    const t = setTimeout(() => {
      const ids = latest.current.playlists.filter((p) => p.auto && canAutoSync(p)).map((p) => p.id);
      if (ids.length > 0) syncPlaylists(ids);
    }, 4000);
    return () => clearTimeout(t);
  }, []);

  /** Abre en la vista previa las canciones que no se pudieron elegir solas. */
  function reviewPlaylist(p: SavedPlaylist) {
    const group: PreviewGroup = {
      key: `g${groupId.current++}`,
      kind: "playlist",
      title: p.title,
      thumbnail: p.thumbnail,
      folder: p.folder,
      album: p.album,
      service: p.service,
      url: p.url,
      follow: true,
      saved: true,
      linked: savedFolder(p),
      items: p.review,
    };
    setPreview((cur) =>
      !cur
        ? { ...p, groups: [group], errors: [] }
        : // Ya abierta en la vista previa: no se repite.
          cur.groups.some((g) => g.url && playlistId(g.url) === p.id)
          ? cur
          : { ...cur, groups: [...cur.groups, group] },
    );
    revealPreview();
  }

  function removePlaylist(p: SavedPlaylist) {
    if (!confirm(`¿Dejar de sincronizar «${p.title ?? p.url}»? Las canciones descargadas no se tocan.`)) return;
    setPlaylists((list) => list.filter((x) => x.id !== p.id));
  }

  async function choosePlaylistFolder(p: SavedPlaylist) {
    const dir = await open({ directory: true, defaultPath: p.outputDir || undefined });
    if (typeof dir === "string") changePlaylist(p.id, (cur) => ({ ...cur, outputDir: dir }));
  }

  /**
   * Busca en YouTube Music las canciones de Spotify/Tidal, unas pocas a la vez. Si se descarta la
   * vista previa (o el grupo), se deja de buscar.
   */
  function matchStreaming(groups: PreviewGroup[], cookies: string, only: (index: number) => boolean = () => true) {
    const jobs = groups.flatMap((g) =>
      g.items.flatMap((item, i) => (item.streaming?.state === "searching" && !item.inFolder && only(i) ? [{ key: g.key, i, item }] : [])),
    );
    if (jobs.length === 0) return;
    const set = (key: string, i: number, fn: (m: StreamingMatch) => StreamingMatch) =>
      setPreview(
        (p) =>
          p &&
          updateItem(p, key, i, (it) =>
            // Si el usuario ya ha elegido una a mano, o ha enlazado una carpeta que la tiene, no se pisa.
            it.streaming && it.streaming.state === "searching" && !it.inFolder ? setStreamingMatch(it, fn(it.streaming), history) : it,
          ),
      );
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const { key, i, item } = jobs[next++];
        if (closedGroups.current.has(key)) continue;
        // Mientras tanto se ha enlazado una carpeta en la que ya está.
        if (previewRef.current?.groups.find((g) => g.key === key)?.items[i]?.inFolder) continue;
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

  /** Busca entre los vídeos las canciones que no están en YouTube Music. Lo encontrado queda por confirmar. */
  function searchVideos(key: string, indexes: number[]) {
    const group = preview?.groups.find((g) => g.key === key);
    if (!preview || !group) return;
    const { cookies } = preview;
    const set = (i: number, fn: (m: StreamingMatch) => StreamingMatch) =>
      setPreview((p) => p && updateItem(p, key, i, (it) => (it.inFolder ? it : setStreamingMatch(it, fn(it.streaming!), history))));
    const jobs = indexes.flatMap((i) => {
      const m = group.items[i].streaming;
      return m ? [{ i, track: m.track, failed: m.state === "error" }] : [];
    });
    setPreview((p) =>
      jobs.reduce<Preview | null>(
        (cur, { i }) =>
          cur &&
          updateItem(cur, key, i, (it) => setStreamingMatch(it, { ...it.streaming!, state: "searching", chosen: null })),
        p,
      ),
    );
    let next = 0;
    const worker = async () => {
      while (next < jobs.length && !closedGroups.current.has(key)) {
        const { i, track, failed } = jobs[next++];
        try {
          if (failed) {
            // La primera búsqueda no llegó a hacerse: antes de los vídeos se repite.
            const result = await matchTrack(track, cookies);
            if (result.best) {
              set(i, (m) => (m.state !== "searching" ? m : applyMatch(m, result)));
              continue;
            }
          }
          const { chosen, candidates } = await findVideo(track, cookies);
          // Si mientras tanto se ha elegido una a mano, no se pisa.
          set(i, (m) =>
            m.state !== "searching" ? m : { ...m, state: chosen ? "doubtful" : "none", chosen, candidates: [...candidates, ...m.candidates] },
          );
        } catch (err) {
          set(i, (m) => (m.state !== "searching" ? m : { ...m, state: "error", error: String(err) }));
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
    return p.groups.flatMap((g) => {
      const format = g.linked?.format ?? p.format;
      const outputDir = g.linked?.dir ?? p.outputDir;
      const organize = g.linked ? g.linked.organize : p.organize;
      const ownDir = !!g.linked;
      return g.items
        .filter((i) => i.checked)
        .map((i) => {
          const s = i.streaming;
          const sync = g.follow && g.url ? { playlist: playlistId(g.url), key: trackKey(i) } : null;
          if (s) {
            const t = s.track;
            return newDownload(nextId.current++, {
              url: i.url,
              title: t.title,
              artist: i.artist,
              thumbnail: t.cover ?? s.chosen?.thumbnail ?? g.thumbnail,
              organize,
              tags: toTags(t),
              cover: t.cover,
              song: { artist: i.artist ?? "", title: t.title, duration: t.duration },
              // MusicBrainz solo hace falta si el servicio no da el álbum (Spotify sin claves).
              lookup:
                p.musicbrainz && !isVideo(format) && !t.album
                  ? lookupQuery({ ...i, topic: true, artist: t.artists[0] ?? null })
                  : null,
              format,
              outputDir,
              cookies: p.cookies,
              playlist: g.folder,
              ownDir,
              index: i.index,
              album: g.album,
              sync,
            });
          }
          return newDownload(nextId.current++, {
            url: i.url,
            title: i.title,
            artist: i.artist,
            thumbnail: i.thumbnail ?? g.thumbnail,
            source: sourceLabel(chosenSource(i.source, format, avoidOpus)),
            organize,
            lookup: p.musicbrainz && !isVideo(format) ? lookupQuery(i) : null,
            song: lookupQuery(i),
            format,
            outputDir,
            cookies: p.cookies,
            playlist: g.folder,
              ownDir,
            index: i.index,
            album: g.album,
            sync,
          });
        });
    });
  }

  /**
   * Las canciones de Spotify/Tidal sin resolver pasan a «pistas con error», para no perderlas al
   * cerrar la vista previa. Las de una playlist guardada no: se quedan por revisar en ella.
   */
  function keepUnresolved(p: Preview) {
    const groups = p.groups
      .filter((g) => !(g.follow && g.url))
      .map((g) => ({ ...g, items: unresolvedItems(g) }));
    const items = groups.flatMap((g) => g.items);
    if (items.length === 0) return;
    const failed = toDownloads({
      ...p,
      groups: groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, url: "", checked: true })) })),
    }).map((d, n): Download => ({ ...d, status: "error", error: unresolvedReason(items[n]) }));
    seed(
      Object.fromEntries(
        failed.flatMap((d, n) => {
          const m = items[n].streaming!;
          return m.state === "doubtful"
            ? [[d.id, { state: m.state, chosen: m.chosen, candidates: m.candidates }]]
            : [];
        }),
      ),
    );
    setDownloads((list) => addUnresolved(list, failed));
  }

  function closePreview() {
    preview?.groups.forEach((g) => closedGroups.current.add(g.key));
    setPreview(null);
  }

  function confirmPreview() {
    if (!preview) return;
    const ready = { ...preview, groups: preview.groups.map(numberLinked) };
    const followed = ready.groups.filter((g) => g.follow && g.url);
    if (followed.length > 0) setPlaylists((list) => followed.reduce((l, g) => follow(l, g, ready), list));
    const items = toDownloads(ready);
    keepUnresolved(preview);
    if (items.length > 0) enqueue(items);
    else if (followed.length > 0) showView("playlists");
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
  // Si ahora hay un navegador elegido se usan sus cookies: es lo que arregla los errores de sesión.
  function retry(items: Download[], change: (d: Download) => Download = (d) => d) {
    // Las que nunca han tenido enlace no se pueden reintentar: antes hay que elegirles una versión.
    items = items.filter((d) => change(d).url);
    forget(items);
    for (const d of items) {
      const id = nextId.current++;
      update(d.id, (cur) => ({ ...requeue(change(cur)), id, cookies: cookies || cur.cookies }));
    }
  }

  /** Descarga las versiones elegidas en lugar de los enlaces que fallaron. */
  function replaceFailed(items: Download[]) {
    retry(items, (d) => {
      const entry = alternatives[d.id]?.chosen;
      return entry ? withAlternative(d, entry) : d;
    });
  }

  function removeFailed(items: Download[]) {
    if (items.length > 1 && !confirm(`¿Quitar de la lista ${items.length} pistas con error?`)) return;
    forget(items);
    const ids = new Set(items.map((d) => d.id));
    setDownloads((list) => list.filter((d) => !ids.has(d.id)));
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
  const failed = count(["error"]);
  const cancelled = count(["cancelled"]);
  const formatHint = format === "best" && avoidOpus ? NO_OPUS_HINT : FORMATS.find((f) => f.value === format)?.hint;
  const lines = url.split("\n").length;
  const searching = songQueries(url).length > 0;

  return (
    // La barra del reproductor va debajo de la zona con scroll, no encima: nunca tapa nada.
    // (main no se reindenta para no mover todo el archivo).
    <div className="shell">
    {/* Fuera de la zona con scroll: se ve aunque la página esté bajada. */}
    {clipboardOffer && (
      <div className="card banner clipboard-banner">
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
    <div className="scroll">
    <main
      className="app"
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
            yt-dlp. De Spotify, Tidal y Qobuz se copian las listas buscando cada canción en YouTube Music.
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
              {format === "best" && (
                <label className="inline check" title="Muchos reproductores MP3 y radios de coche no leen archivos .opus">
                  <input type="checkbox" checked={avoidOpus} onChange={(e) => setAvoidOpus(e.currentTarget.checked)} />
                  Evitar Opus (para reproductores MP3)
                </label>
              )}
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
            <PreviewCard
              preview={preview}
              avoidOpus={avoidOpus}
              onChange={setPreview}
              onConfirm={confirmPreview}
              onSearchVideos={searchVideos}
              onLinkFolder={linkPreviewFolder}
              onDiscard={closePreview}
            />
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
                {t.value === "playlists" && playlists.length > 0 && ` (${playlists.length})`}
                {t.value === "playing" && player.queue.length > 0 && ` (${player.queue.length})`}
                {t.value === "history" && history.length > 0 && ` (${history.length})`}
              </button>
            ))}
          </nav>

          {view === "playlists" && (
            <PlaylistsView
              playlists={playlists}
              downloads={downloads}
              syncing={syncing}
              resolving={!!resolving}
              onAdd={(link) => addLinks(link, true)}
              onSync={syncPlaylists}
              onChange={(id, fields) => changePlaylist(id, (p) => ({ ...p, ...fields }))}
              onChooseFolder={choosePlaylistFolder}
              onReview={reviewPlaylist}
              onSkipReview={(p) => setPlaylists((list) => markSeen(list, p.id, p.review.map(trackKey)))}
              onRemove={removePlaylist}
            />
          )}

          {view === "library" && (
            <LibraryView
              dir={libraryDir || outputDir}
              version={libraryVersion}
              player={player}
              own={own}
              transfer={transfer}
              onChooseFolder={chooseLibraryFolder}
              playlists={playlists}
              linking={!!resolving}
              onLink={(folder, link) => addLinks(link, true, folder)}
            />
          )}

          {view === "playing" && (
            <PlayQueue
              player={player}
              shortcuts={shortcuts}
              showSettings={playbackSettings}
              onToggleSettings={() => setPlaybackSettings((v) => !v)}
            />
          )}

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
                  failed && `${failed} con error`,
                  cancelled && `${cancelled} cancelada${cancelled === 1 ? "" : "s"}`,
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
              {cancelled > 0 && (
                <button
                  className="secondary"
                  onClick={() => retry(downloads.filter((d) => d.status === "cancelled"))}
                >
                  Reintentar canceladas
                </button>
              )}
              {(running > 0 || queued > 0) && (
                <button className="secondary" onClick={cancelAll}>
                  Cancelar todo
                </button>
              )}
              {(done > 0 || cancelled > 0) && (
                <button className="secondary" onClick={clearFinished}>
                  Limpiar
                </button>
              )}
            </div>
          )}

          {view === "queue" && (
            <QueueList
              downloads={downloads}
              onCancel={cancel}
              onRetry={retry}
              onRemove={removeFailed}
              onReveal={reveal}
              onPlay={playFile}
              alternatives={{
                alternatives,
                onSearch: searchAlternatives,
                onChoose: choose,
                onReplace: replaceFailed,
                cookies,
              }}
            />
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

    </main>
    </div>

      <PlayerBar
        player={player}
        own={own}
        queueOpen={view === "playing"}
        onToggleQueue={() => setView(view === "playing" ? lastView : "playing")}
        onFullScreen={() => setFullPlayer(true)}
        miniOpen={mini.open}
        onToggleMini={mini.toggle}
        onSettings={() => {
          setPlaybackSettings(view !== "playing" || !playbackSettings);
          setView("playing");
        }}
      />
      {fullPlayer && <FullPlayer player={player} own={own} onClose={closeFullPlayer} />}
      {own.picking && <PlaylistPicker tracks={own.picking} own={own} />}
    </div>
  );
}

export default App;
