import { FormEvent, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import {
  AudioFormat,
  BROWSERS,
  Download,
  YtdlpInfo,
  FORMATS,
  Resolved,
  cancelDownload,
  defaultOutputDir,
  formatBytes,
  formatEta,
  isActive,
  loadQueue,
  newDownload,
  playlistFolder,
  reduce,
  requeue,
  resolveUrl,
  saveQueue,
  startDownload,
  updateYtdlp,
  ytdlpVersion,
} from "./downloads";
import { HistoryEntry, addEntry, findByUrl, formatDate, loadHistory, mediaKey, saveHistory } from "./history";
import { loadSettings, saveSettings } from "./settings";
import { Theme, applyTheme, loadTheme } from "./theme";
import "./App.css";

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "Sistema" },
  { value: "light", label: "Claro" },
  { value: "dark", label: "Oscuro" },
];

const STATUS_LABEL: Record<Download["status"], string> = {
  queued: "En cola",
  starting: "Preparando…",
  downloading: "Descargando",
  processing: "Procesando",
  done: "Completado",
  error: "Error",
  cancelled: "Cancelado",
};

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

type PendingPlaylist = Extract<Resolved, { kind: "playlist" }> & {
  format: AudioFormat;
  outputDir: string;
  cookies: string;
};
type PendingSingle = { download: Download; previous: HistoryEntry };

function App() {
  const [url, setUrl] = useState("");
  const [format, setFormat] = useState<AudioFormat>(saved.format ?? "best");
  const [outputDir, setOutputDir] = useState(saved.outputDir ?? "");
  const [cookies, setCookies] = useState(saved.cookies ?? "");
  const [downloads, setDownloads] = useState<Download[]>(restoredQueue);
  const [ytdlp, setYtdlp] = useState<YtdlpInfo | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [concurrency, setConcurrency] = useState(saved.concurrency ?? 3);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingPlaylist | null>(null);
  const [pendingSingle, setPendingSingle] = useState<PendingSingle | null>(null);
  const [skipDownloaded, setSkipDownloaded] = useState(true);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [view, setView] = useState<"queue" | "history">("queue");
  const [historyQuery, setHistoryQuery] = useState("");
  const nextId = useRef(Math.max(0, ...restoredQueue.map((d) => d.id)) + 1);
  const batch = useRef({ done: 0, failed: 0 });
  const started = useRef(new Set<number>());

  useEffect(() => saveHistory(history), [history]);

  function remember(d: Download, path: string) {
    setHistory((list) =>
      addEntry(list, {
        key: mediaKey(d.url),
        url: d.url,
        title: d.title ?? path.split(/[\\/]/).pop() ?? d.url,
        path,
        format: d.format,
        date: new Date().toISOString(),
      }),
    );
  }

  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => saveSettings({ format, outputDir, cookies, concurrency }), [format, outputDir, cookies, concurrency]);
  useEffect(() => saveQueue(downloads), [downloads]);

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

  // Aviso del sistema cuando se vacía la cola, con el resumen de lo que se ha hecho.
  const busy = downloads.some((d) => d.status === "queued" || isActive(d));
  useEffect(() => {
    const { done, failed } = batch.current;
    if (busy || done + failed === 0) return;
    batch.current = { done: 0, failed: 0 };
    const parts = [done && `${done} completada${done === 1 ? "" : "s"}`, failed && `${failed} con error`];
    notify("Descargas terminadas", parts.filter(Boolean).join(" · "));
  }, [busy]);

  async function checkUpdate() {
    setUpdating(true);
    setUpdateMessage(null);
    try {
      const result = await updateYtdlp();
      setUpdateMessage(result.changed ? `Actualizado a ${result.version}` : "Ya tienes la última versión");
      setYtdlp(await ytdlpVersion());
    } catch (err) {
      setUpdateMessage(String(err));
    } finally {
      setUpdating(false);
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
        }
        if (ev.event === "failed") batch.current.failed++;
      }).catch((err) => update(d.id, (cur) => ({ ...cur, status: "error", error: String(err) })));
    }
  }, [downloads, concurrency]);

  /** Añade a la cola, sin repetir lo que ya está pendiente o descargándose. */
  function enqueue(items: Download[]) {
    setDownloads((list) => {
      const busy = new Set(
        list.filter((d) => d.status === "queued" || isActive(d)).map((d) => `${mediaKey(d.url)}|${d.format}`),
      );
      return [...list, ...items.filter((d) => !busy.has(`${mediaKey(d.url)}|${d.format}`))];
    });
    setView("queue");
  }

  async function chooseFolder() {
    const dir = await open({ directory: true, defaultPath: outputDir || undefined });
    if (typeof dir === "string") setOutputDir(dir);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const target = url.trim();
    if (!target || !outputDir || resolving) return;

    setResolving(true);
    setResolveError(null);
    try {
      const info = await resolveUrl(target, cookies);
      if (info.kind === "single") {
        const download = newDownload(nextId.current++, {
          url: info.url,
          title: info.title,
          format,
          outputDir,
          cookies,
        });
        const previous = findByUrl(history, info.url);
        if (previous) setPendingSingle({ download, previous });
        else enqueue([download]);
      } else {
        setPending({ ...info, format, outputDir, cookies });
      }
      setUrl("");
    } catch (err) {
      setResolveError(String(err));
    } finally {
      setResolving(false);
    }
  }

  function confirmPlaylist() {
    if (!pending) return;
    const { folder, album } = playlistFolder(pending.title);
    const entries = skipDownloaded ? pending.entries.filter((e) => !findByUrl(history, e.url)) : pending.entries;
    enqueue(
      entries.map((entry) =>
        newDownload(nextId.current++, {
          url: entry.url,
          title: entry.title,
          format: pending.format,
          outputDir: pending.outputDir,
          cookies: pending.cookies,
          playlist: folder,
          index: entry.index,
          album,
        }),
      ),
    );
    setPending(null);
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
      newDownload(nextId.current++, { url: entry.url, title: entry.title, format: entry.format, outputDir, cookies }),
    ]);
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
  const alreadyInPlaylist = pending ? pending.entries.filter((e) => findByUrl(history, e.url)).length : 0;
  const pendingFolder = pending ? playlistFolder(pending.title).folder : "";
  const query = historyQuery.trim().toLowerCase();
  const shownHistory = query ? history.filter((h) => h.title.toLowerCase().includes(query)) : history;

  return (
    <main className="app">
      <header>
        <div>
          <h1>Music Downloader</h1>
          <p className="subtitle">
            Pega un enlace de una canción o una playlist de YouTube, SoundCloud o cualquier web compatible con yt-dlp.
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

      <form className="card form" onSubmit={submit}>
        <input
          className="url"
          type="text"
          placeholder="Enlace de una canción o de una playlist"
          value={url}
          onChange={(e) => setUrl(e.currentTarget.value)}
          autoFocus
        />
        <div className="presets" role="radiogroup" aria-label="Preset">
          {FORMATS.map((f) => (
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={format === f.value}
              className={format === f.value ? "selected" : ""}
              onClick={() => setFormat(f.value)}
            >
              {f.label}
            </button>
          ))}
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
        {cookies && (
          <p className="hint">
            Usa tu sesión de {BROWSERS.find((b) => b.value === cookies)?.label} (por ejemplo, para YouTube Music
            Premium).
            {cookies === "safari" &&
              " En Mac, Safari exige dar a la app «Acceso total al disco» en Ajustes › Privacidad."}
            {cookies !== "safari" && cookies !== "firefox" && " En Mac te pedirá permiso del llavero la primera vez."}
          </p>
        )}
        <button type="submit" disabled={!url.trim() || !outputDir || resolving}>
          {resolving ? "Analizando enlace…" : "Añadir a la cola"}
        </button>
        {resolveError && <p className="error">{resolveError}</p>}
      </form>

      {pending && (
        <div className="card playlist-confirm">
          <div>
            <strong>{pending.title ?? "Playlist"}</strong>
            <span className="meta">
              {pending.entries.length} canciones · se guardarán numeradas en la carpeta «{pendingFolder}»
            </span>
            {alreadyInPlaylist > 0 && (
              <label className="inline check">
                <input
                  type="checkbox"
                  checked={skipDownloaded}
                  onChange={(e) => setSkipDownloaded(e.currentTarget.checked)}
                />
                Saltar las {alreadyInPlaylist} que ya tienes descargadas
              </label>
            )}
          </div>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setPending(null)}>
              Descartar
            </button>
            <button type="button" onClick={confirmPlaylist}>
              Añadir {pending.entries.length - (skipDownloaded ? alreadyInPlaylist : 0)} canciones
            </button>
          </div>
        </div>
      )}

      {pendingSingle && (
        <div className="card playlist-confirm">
          <div>
            <strong>Ya descargaste «{pendingSingle.previous.title}»</strong>
            <span className="meta">
              El {formatDate(pendingSingle.previous.date)} en {pendingSingle.previous.format.toUpperCase()}
            </span>
          </div>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => reveal(pendingSingle.previous.path)}>
              Mostrar
            </button>
            <button type="button" className="secondary" onClick={() => setPendingSingle(null)}>
              Descartar
            </button>
            <button
              type="button"
              onClick={() => {
                enqueue([pendingSingle.download]);
                setPendingSingle(null);
              }}
            >
              Descargar de nuevo
            </button>
          </div>
        </div>
      )}

      <nav className="tabs" role="tablist">
        <button
          role="tab"
          aria-selected={view === "queue"}
          className={view === "queue" ? "selected" : ""}
          onClick={() => setView("queue")}
        >
          Cola{downloads.length > 0 && ` (${downloads.length})`}
        </button>
        <button
          role="tab"
          aria-selected={view === "history"}
          className={view === "history" ? "selected" : ""}
          onClick={() => setView("history")}
        >
          Historial{history.length > 0 && ` (${history.length})`}
        </button>
      </nav>

      {view === "history" && (
        <section className="list">
          {history.length > 0 && (
            <div className="toolbar">
              <input
                className="grow"
                type="search"
                placeholder="Buscar en el historial"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.currentTarget.value)}
              />
              <button className="secondary" onClick={clearHistory}>
                Borrar historial
              </button>
            </div>
          )}
          {shownHistory.length === 0 && (
            <p className="empty">
              {history.length === 0 ? "Todavía no has descargado nada." : "Nada coincide con la búsqueda."}
            </p>
          )}
          {shownHistory.slice(0, 300).map((h) => (
            <article key={`${h.key}|${h.format}`} className="card item">
              <div className="item-head">
                <div className="item-title">
                  <strong>{h.title}</strong>
                  <span className="meta">
                    {formatDate(h.date)} · {h.format.toUpperCase()}
                  </span>
                </div>
                <button className="secondary" onClick={() => reveal(h.path)}>
                  Mostrar
                </button>
                <button className="secondary" onClick={() => redownload(h)}>
                  Descargar de nuevo
                </button>
              </div>
            </article>
          ))}
        </section>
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
        <section className="list">
          {downloads.length === 0 && <p className="empty">Aún no hay descargas.</p>}
          {downloads.map((d) => (
            <article key={d.id} className={`card item ${d.status}`}>
              <div className="item-head">
                <div className="item-title">
                  <strong>
                    {d.index != null && <span className="index">{String(d.index).padStart(2, "0")}</span>}
                    {d.title ?? d.url}
                  </strong>
                  <span className="meta">
                    {STATUS_LABEL[d.status]}
                    {d.status === "downloading" && d.speed != null && ` · ${formatBytes(d.speed)}/s`}
                    {d.status === "downloading" && d.eta != null && ` · quedan ${formatEta(d.eta)}`}
                    {d.status === "processing" && d.step && ` · ${d.step}`}
                    {` · ${d.format.toUpperCase()}`}
                    {d.playlist && ` · ${d.playlist}`}
                  </span>
                </div>
                {(d.status === "queued" || isActive(d)) && (
                  <button className="secondary" onClick={() => cancel(d)}>
                    Cancelar
                  </button>
                )}
                {(d.status === "error" || d.status === "cancelled") && (
                  <button className="secondary" onClick={() => retry(d)}>
                    Reintentar
                  </button>
                )}
                {d.status === "done" && d.path && (
                  <button className="secondary" onClick={() => reveal(d.path!)}>
                    Mostrar
                  </button>
                )}
              </div>
              {isActive(d) && (
                <div className={`bar ${d.percent == null ? "indeterminate" : ""}`}>
                  <div style={{ width: `${d.percent ?? 30}%` }} />
                </div>
              )}
              {d.error && <p className="error">{d.error}</p>}
            </article>
          ))}
        </section>
      )}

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
          {updating ? "Buscando…" : "Buscar actualización"}
        </button>
        {updateMessage && <span>{updateMessage}</span>}
      </footer>
    </main>
  );
}

export default App;
