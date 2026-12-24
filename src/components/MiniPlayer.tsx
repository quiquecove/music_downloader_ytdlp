import { MouseEvent, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { coverSrc, formatTime, trackArtist } from "../library";
import { MiniState, STATE_EVENT, savePosition, sayHello, sendCommand } from "../miniPlayer";
import { applyTheme, loadTheme } from "../theme";
import { Icon } from "./Icon";
import { Thumb } from "./Thumb";

const REPEAT_LABEL = { off: "Repetir: no", all: "Repetir: toda la cola", one: "Repetir: esta canción" };

/** Contenido de la ventanita flotante (ver miniPlayer.ts). */
export function MiniPlayer() {
  const [s, setS] = useState<MiniState | null>(null);

  useEffect(() => {
    const unlisten = listen<MiniState>(STATE_EVENT, ({ payload }) => setS(payload));
    unlisten.then(() => sayHello());
    // El tema se cambia en la ventana principal; aquí llega por localStorage.
    const onStorage = (e: StorageEvent) => e.key === "theme" && applyTheme(loadTheme());
    window.addEventListener("storage", onStorage);
    // Se recuerda dónde la dejas.
    const win = getCurrentWindow();
    const moved = win.onMoved(async ({ payload }) => {
      const scale = await win.scaleFactor();
      savePosition(payload.x / scale, payload.y / scale);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        sendCommand({ action: "toggle" });
      } else if (e.key === "Escape") win.close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      unlisten.then((f) => f());
      moved.then((f) => f());
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const t = s?.track ?? null;
  const progress = s && s.duration ? Math.min(1, s.time / s.duration) : 0;

  function seek(e: MouseEvent<HTMLDivElement>) {
    if (!s?.duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    sendCommand({ action: "seek", value: ((e.clientX - r.left) / r.width) * s.duration });
  }

  return (
    <div className="mini" data-tauri-drag-region>
      <div className="mini-cover" data-tauri-drag-region>
        {t ? <Thumb key={t.path} src={coverSrc(t.path)} size={72} /> : <span className="thumb placeholder" />}
      </div>
      <div className="mini-body" data-tauri-drag-region>
        <div className="mini-text" data-tauri-drag-region>
          <strong title={t?.title} data-tauri-drag-region>
            {t?.title ?? "Nada sonando"}
          </strong>
          <span className="meta" data-tauri-drag-region>
            {t ? trackArtist(t) : "Elige algo en la Biblioteca"}
          </span>
        </div>
        <div className="mini-controls">
          <button
            type="button"
            className={`icon-btn ${s?.shuffle ? "on" : ""}`}
            title={s?.shuffle ? "Aleatorio: sí" : "Aleatorio: no"}
            onClick={() => sendCommand({ action: "shuffle" })}
          >
            <Icon name="shuffle" size={16} />
          </button>
          <button type="button" className="icon-btn" title="Anterior" onClick={() => sendCommand({ action: "prev" })}>
            <Icon name="prev" size={18} />
          </button>
          <button
            type="button"
            className="icon-btn play"
            title={s?.playing ? "Pausa" : "Reproducir"}
            disabled={!t}
            onClick={() => sendCommand({ action: "toggle" })}
          >
            <Icon name={s?.playing ? "pause" : "play"} size={18} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Siguiente"
            disabled={!s?.hasNext && s?.repeat === "off"}
            onClick={() => sendCommand({ action: "next" })}
          >
            <Icon name="next" size={18} />
          </button>
          <button
            type="button"
            className={`icon-btn repeat ${s && s.repeat !== "off" ? "on" : ""}`}
            title={REPEAT_LABEL[s?.repeat ?? "off"]}
            onClick={() => sendCommand({ action: "repeat" })}
          >
            <Icon name="repeat" size={16} />
            {s?.repeat === "one" && <span className="repeat-one">1</span>}
          </button>
          <span className="mini-time" data-tauri-drag-region>
            {s && t ? `${formatTime(s.time)} / ${formatTime(s.duration)}` : ""}
          </span>
        </div>
      </div>
      <div className="mini-corner">
        <button
          type="button"
          className="icon-btn"
          title="Abrir Music Downloader"
          onClick={() => sendCommand({ action: "show-main" })}
        >
          <Icon name="expand" size={14} />
        </button>
        <button type="button" className="icon-btn" title="Cerrar (Esc)" onClick={() => getCurrentWindow().close()}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="mini-progress" onClick={seek} title="Ir a este punto">
        <div style={{ width: `${progress * 100}%` }} />
      </div>
    </div>
  );
}
