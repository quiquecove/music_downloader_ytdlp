import { FormEvent, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AudioFormat,
  Download,
  FORMATS,
  cancelDownload,
  defaultOutputDir,
  formatBytes,
  formatEta,
  reduce,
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
  starting: "Preparando…",
  downloading: "Descargando",
  processing: "Procesando",
  done: "Completado",
  error: "Error",
  cancelled: "Cancelado",
};

function App() {
  const [url, setUrl] = useState("");
  const [format, setFormat] = useState<AudioFormat>("best");
  const [outputDir, setOutputDir] = useState("");
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const nextId = useRef(1);

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    defaultOutputDir().then(setOutputDir).catch(() => setOutputDir(""));
  }, []);

  const update = (id: number, fn: (d: Download) => Download) =>
    setDownloads((list) => list.map((d) => (d.id === id ? fn(d) : d)));

  async function chooseFolder() {
    const dir = await open({ directory: true, defaultPath: outputDir || undefined });
    if (typeof dir === "string") setOutputDir(dir);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const target = url.trim();
    if (!target || !outputDir) return;

    const id = nextId.current++;
    const download: Download = {
      id,
      url: target,
      format,
      title: null,
      status: "starting",
      percent: null,
      speed: null,
      eta: null,
      step: null,
      path: null,
      error: null,
    };
    setDownloads((list) => [download, ...list]);
    setUrl("");

    try {
      await startDownload(id, target, format, outputDir, (ev) => update(id, (d) => reduce(d, ev)));
    } catch (err) {
      update(id, (d) => ({ ...d, status: "error", error: String(err) }));
    }
  }

  const active = (d: Download) => ["starting", "downloading", "processing"].includes(d.status);
  const formatHint = FORMATS.find((f) => f.value === format)?.hint;

  return (
    <main className="app">
      <header>
        <div>
          <h1>Music Downloader</h1>
          <p className="subtitle">Pega un enlace de YouTube, SoundCloud o cualquier web compatible con yt-dlp.</p>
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
          placeholder="https://www.youtube.com/watch?v=…"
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
        <button type="submit" disabled={!url.trim() || !outputDir}>
          Descargar
        </button>
      </form>

      <section className="list">
        {downloads.length === 0 && <p className="empty">Aún no hay descargas.</p>}
        {downloads.map((d) => (
          <article key={d.id} className={`card item ${d.status}`}>
            <div className="item-head">
              <div className="item-title">
                <strong>{d.title ?? d.url}</strong>
                <span className="meta">
                  {STATUS_LABEL[d.status]}
                  {d.status === "downloading" && d.speed != null && ` · ${formatBytes(d.speed)}/s`}
                  {d.status === "downloading" && d.eta != null && ` · quedan ${formatEta(d.eta)}`}
                  {d.status === "processing" && d.step && ` · ${d.step}`}
                  {` · ${d.format.toUpperCase()}`}
                </span>
              </div>
              {active(d) && (
                <button className="secondary" onClick={() => cancelDownload(d.id)}>
                  Cancelar
                </button>
              )}
              {d.status === "done" && d.path && (
                <button className="secondary" onClick={() => revealItemInDir(d.path!)}>
                  Mostrar
                </button>
              )}
            </div>
            {active(d) && (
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
