import { CSSProperties, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { coverSrc, formatTime, trackArtist } from "../library";
import { loadShowLyrics, saveShowLyrics } from "../lyrics";
import type { OwnPlaylists } from "../useOwnPlaylists";
import type { Player } from "../usePlayer";
import { FavoriteButton } from "./FavoriteButton";
import { Icon } from "./Icon";
import { LyricsPanel } from "./LyricsPanel";
import { SleepButton } from "./SleepButton";
import { Thumb } from "./Thumb";

const REPEAT_LABEL = { off: "Repetir: no", all: "Repetir: toda la cola", one: "Repetir: esta canción" };
/** Canciones de "A continuación" que se ven al lado. */
const UPCOMING = 8;

interface Props {
  player: Player;
  own: OwnPlaylists;
  onClose: () => void;
}

/**
 * Reproductor a pantalla completa: portada grande sobre su propio color difuminado, controles y
 * lo que viene después o la letra. Pone la ventana en pantalla completa y la deja como estaba al salir (Esc).
 */
export function FullPlayer({ player: p, own, onClose }: Props) {
  const wasFullscreen = useRef<boolean | null>(null);
  const [showLyrics, setShowLyrics] = useState(loadShowLyrics);
  const toggleLyrics = () => {
    saveShowLyrics(!showLyrics);
    setShowLyrics(!showLyrics);
  };

  useEffect(() => {
    const win = getCurrentWindow();
    win
      .isFullscreen()
      .then((already) => {
        wasFullscreen.current = already;
        if (!already) return win.setFullscreen(true);
      })
      .catch(() => {});
    return () => {
      if (wasFullscreen.current === false) win.setFullscreen(false).catch(() => {});
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" && e.altKey) p.next();
      else if (e.key === "ArrowLeft" && e.altKey) p.prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, p]);

  const t = p.current;
  useEffect(() => {
    if (!t) onClose();
  }, [t, onClose]);
  if (!t) return null;

  const max = p.duration || t.duration || 0;
  const cover = coverSrc(t.path);
  const upcoming = p.queue.slice(p.index + 1, p.index + 1 + UPCOMING);
  const status = p.converting ? "Preparando el archivo para reproducirlo…" : p.error;

  return (
    <div className={`full-player ${showLyrics ? "with-lyrics" : ""}`} role="dialog" aria-label="Reproductor a pantalla completa">
      <div className="full-bg" style={{ backgroundImage: `url("${cover}")` }} aria-hidden="true" />
      <button type="button" className="icon-btn full-close" title="Salir de pantalla completa (Esc)" onClick={onClose}>
        <Icon name="collapse" size={22} />
      </button>

      <button
        type="button"
        className={`icon-btn full-lyrics-toggle ${showLyrics ? "on" : ""}`}
        aria-pressed={showLyrics}
        title={showLyrics ? "Ocultar la letra" : "Ver la letra"}
        onClick={toggleLyrics}
      >
        <Icon name="lyrics" size={22} />
      </button>

      <div className="full-main">
        <div className="full-cover">
          <Thumb key={t.path} src={cover} size={480} />
        </div>

        <div className="full-info">
          <div className="full-title">
            <h2 title={t.title}>{t.title}</h2>
            <FavoriteButton track={t} own={own} size={24} />
          </div>
          <p>{trackArtist(t)}</p>
          {(t.album || t.year) && <p className="full-album">{[t.album, t.year].filter(Boolean).join(" · ")}</p>}
          {status && <p className={p.error ? "player-error" : "full-album"}>{status}</p>}
        </div>

        <div className="full-seek player-seek">
          <span className="time">{formatTime(p.time)}</span>
          <input
            type="range"
            min={0}
            max={max || 1}
            step={0.1}
            value={Math.min(p.time, max || 1)}
            disabled={!max}
            aria-label="Posición"
            onChange={(e) => p.seek(Number(e.currentTarget.value))}
            style={{ "--fill": `${max ? (p.time / max) * 100 : 0}%` } as CSSProperties}
          />
          <span className="time">-{formatTime(Math.max(0, max - p.time))}</span>
        </div>

        <div className="full-controls">
          <button
            type="button"
            className={`icon-btn ${p.shuffle ? "on" : ""}`}
            aria-pressed={p.shuffle}
            title={p.shuffle ? "Aleatorio: sí" : "Aleatorio: no"}
            onClick={p.toggleShuffle}
          >
            <Icon name="shuffle" size={24} />
          </button>
          <button type="button" className="icon-btn" title="Anterior" onClick={p.prev}>
            <Icon name="prev" size={32} />
          </button>
          <button
            type="button"
            className="icon-btn play"
            title={p.playing ? "Pausa (espacio)" : "Reproducir (espacio)"}
            onClick={p.toggle}
          >
            <Icon name={p.playing ? "pause" : "play"} size={36} />
          </button>
          <button type="button" className="icon-btn" title="Siguiente" onClick={p.next}>
            <Icon name="next" size={32} />
          </button>
          <button
            type="button"
            className={`icon-btn repeat ${p.repeat !== "off" ? "on" : ""}`}
            aria-pressed={p.repeat !== "off"}
            title={REPEAT_LABEL[p.repeat]}
            onClick={p.cycleRepeat}
          >
            <Icon name="repeat" size={24} />
            {p.repeat === "one" && <span className="repeat-one">1</span>}
          </button>
        </div>

        <div className="full-volume player-seek">
          <button type="button" className="icon-btn" title={p.muted ? "Activar sonido" : "Silenciar"} onClick={p.toggleMute}>
            <Icon name={p.muted || p.volume === 0 ? "mute" : "volume"} size={18} />
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={p.muted ? 0 : p.volume}
            aria-label="Volumen"
            onChange={(e) => p.setVolume(Number(e.currentTarget.value))}
            style={{ "--fill": `${(p.muted ? 0 : p.volume) * 100}%` } as CSSProperties}
          />
          <SleepButton player={p} />
        </div>
      </div>

      {showLyrics ? (
        <aside className="full-lyrics" aria-label="Letra">
          <LyricsPanel key={t.path} player={p} track={t} />
        </aside>
      ) : (
        <aside className="full-queue">
          <h3>A continuación</h3>
          {upcoming.length === 0 && <p className="full-album">No hay más canciones en la cola.</p>}
          <ol>
            {upcoming.map((it, i) => (
              <li key={it.uid} onDoubleClick={() => p.jump(p.index + 1 + i)} title="Doble clic para escucharla">
                <Thumb src={coverSrc(it.track.path)} size={40} />
                <div className="track-text">
                  <span className="title">{it.track.title}</span>
                  <span className="meta">{trackArtist(it.track)}</span>
                </div>
                <span className="duration">{formatTime(it.track.duration)}</span>
              </li>
            ))}
          </ol>
          {p.queue.length - p.index - 1 > UPCOMING && (
            <p className="full-album">y {p.queue.length - p.index - 1 - UPCOMING} más</p>
          )}
        </aside>
      )}
    </div>
  );
}
