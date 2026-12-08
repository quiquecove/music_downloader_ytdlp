import { FormEvent, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AudioFormat,
  Download,
  FORMATS,
  Resolved,
  cancelDownload,
  defaultOutputDir,
  formatBytes,
  formatEta,
  isActive,
  newDownload,
  reduce,
  requeue,
  resolveUrl,
  startDownload,
} from "./downloads";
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

const CONCURRENCY_KEY = "concurrency";

function loadConcurrency(): number {
  const n = Number(localStorage.getItem(CONCURRENCY_KEY));
  return n >= 1 && n <= 5 ? n : 3;
}

type PendingPlaylist = Extract<Resolved, { kind: "playlist" }> & { format: AudioFormat; outputDir: string };

function App() {
  const [url, setUrl] = useState("");
  const [format, setFormat] = useState<AudioFormat>("best");
  const [outputDir, setOutputDir] = useState("");
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [concurrency, setConcurrency] = useState(loadConcurrency);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingPlaylist | null>(null);
  const nextId = useRef(1);
  const started = useRef(new Set<number>());

  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => localStorage.setItem(CONCURRENCY_KEY, String(concurrency)), [concurrency]);

  useEffect(() => {
    defaultOutputDir().then(setOutputDir).catch(() => setOutputDir(""));
  }, []);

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
      startDownload(d, (ev) => update(d.id, (cur) => reduce(cur, ev))).catch((err) =>
        update(d.id, (cur) => ({ ...cur, status: "error", error: String(err) })),
      );
    }
  }, [downloads, concurrency]);

  function enqueue(items: Download[]) {
    setDownloads((list) => [...list, ...items]);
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
      const info = await resolveUrl(target);
      if (info.kind === "single") {
        enqueue([newDownload(nextId.current++, { url: info.url, title: info.title, format, outputDir })]);
      } else {
        setPending({ ...info, format, outputDir });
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
    const folder = pending.title ?? "Playlist";
    enqueue(
      pending.entries.map((entry) =>
        newDownload(nextId.current++, {
          url: entry.url,
          title: entry.title,
          format: pending.format,
          outputDir: pending.outputDir,
          playlist: folder,
          index: entry.index,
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

  function clearFinished() {
    setDownloads((list) => list.filter((d) => d.status !== "done" && d.status !== "cancelled"));
  }

  const count = (s: Download["status"][]) => downloads.filter((d) => s.includes(d.status)).length;
  const running = count(["starting", "downloading", "processing"]);
  const queued = count(["queued"]);
  const done = count(["done"]);
  const failed = count(["error", "cancelled"]);
  const formatHint = FORMATS.find((f) => f.value === format)?.hint;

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
        <div className="row">
          <label>
            Formato
            <select value={format} onChange={(e) => setFormat(e.currentTarget.value as AudioFormat)}>
              {FORMATS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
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
        {formatHint && <p className="hint">{formatHint}</p>}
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
              {pending.entries.length} canciones · se guardarán numeradas en la carpeta «{pending.title ?? "Playlist"}»
            </span>
          </div>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setPending(null)}>
              Descartar
            </button>
            <button type="button" onClick={confirmPlaylist}>
              Añadir {pending.entries.length} canciones
            </button>
          </div>
        </div>
      )}

      {downloads.length > 0 && (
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
                <button className="secondary" onClick={() => revealItemInDir(d.path!)}>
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
    </main>
  );
}

export default App;
