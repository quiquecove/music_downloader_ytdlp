import type { CSSProperties } from "react";
import { coverSrc, formatTime, trackArtist } from "../library";
import type { OwnPlaylists } from "../useOwnPlaylists";
import type { Player } from "../usePlayer";
import { FavoriteButton } from "./FavoriteButton";
import { Icon } from "./Icon";
import { SleepButton } from "./SleepButton";
import { Thumb } from "./Thumb";

const REPEAT_LABEL = { off: "Repetir: no", all: "Repetir: toda la cola", one: "Repetir: esta canción" };

interface Props {
  player: Player;
  own: OwnPlaylists;
  queueOpen: boolean;
  onToggleQueue: () => void;
  onFullScreen: () => void;
  miniOpen: boolean;
  onToggleMini: () => void;
  onSettings: () => void;
}

/** Barra fija abajo: canción actual, controles, progreso y volumen. */
export function PlayerBar({ player: p, own, queueOpen, onToggleQueue, onFullScreen, miniOpen, onToggleMini, onSettings }: Props) {
  const t = p.current;
  if (!t) return null;
  const max = p.duration || t.duration || 0;
  const status = p.converting ? "Preparando el archivo para reproducirlo…" : p.error;

  return (
    <div className="player-bar" role="region" aria-label="Reproductor">
      <div className="player-now">
        <button type="button" className="cover-btn" title="Pantalla completa" onClick={onFullScreen}>
          <Thumb key={t.path} src={coverSrc(t.path)} size={48} />
        </button>
        <div className="player-text">
          <strong title={t.title}>{t.title}</strong>
          <span className={`meta ${p.error ? "player-error" : ""}`} title={status ?? undefined}>
            {status ?? [trackArtist(t), t.album].filter(Boolean).join(" · ")}
          </span>
        </div>
        <FavoriteButton track={t} own={own} size={18} />
      </div>

      <div className="player-center">
        <div className="player-controls">
          <button
            type="button"
            className={`icon-btn ${p.shuffle ? "on" : ""}`}
            aria-pressed={p.shuffle}
            title={p.shuffle ? "Aleatorio: sí" : "Aleatorio: no"}
            onClick={p.toggleShuffle}
          >
            <Icon name="shuffle" size={18} />
          </button>
          <button type="button" className="icon-btn" title="Anterior" onClick={p.prev}>
            <Icon name="prev" />
          </button>
          <button
            type="button"
            className="icon-btn play"
            title={p.playing ? "Pausa (espacio)" : "Reproducir (espacio)"}
            onClick={p.toggle}
          >
            <Icon name={p.playing ? "pause" : "play"} size={22} />
          </button>
          <button type="button" className="icon-btn" title="Siguiente" onClick={p.next}>
            <Icon name="next" />
          </button>
          <button
            type="button"
            className={`icon-btn repeat ${p.repeat !== "off" ? "on" : ""}`}
            aria-pressed={p.repeat !== "off"}
            title={REPEAT_LABEL[p.repeat]}
            onClick={p.cycleRepeat}
          >
            <Icon name="repeat" size={18} />
            {p.repeat === "one" && <span className="repeat-one">1</span>}
          </button>
        </div>
        <div className="player-seek">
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
          <span className="time">{formatTime(max)}</span>
        </div>
      </div>

      <div className="player-side">
        <button
          type="button"
          className="icon-btn"
          title={p.muted ? "Activar sonido" : "Silenciar"}
          onClick={p.toggleMute}
        >
          <Icon name={p.muted || p.volume === 0 ? "mute" : "volume"} size={18} />
        </button>
        <input
          className="volume"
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
        <button
          type="button"
          className={`icon-btn ${queueOpen ? "on" : ""}`}
          aria-pressed={queueOpen}
          title="Cola de reproducción"
          onClick={onToggleQueue}
        >
          <Icon name="queue" size={20} />
        </button>
        <button type="button" className="icon-btn" title="Ajustes de reproducción" onClick={onSettings}>
          <Icon name="settings" size={18} />
        </button>
        <button
          type="button"
          className={`icon-btn ${miniOpen ? "on" : ""}`}
          aria-pressed={miniOpen}
          title={miniOpen ? "Cerrar el mini reproductor" : "Mini reproductor (ventanita siempre encima)"}
          onClick={onToggleMini}
        >
          <Icon name="pip" size={18} />
        </button>
        <button type="button" className="icon-btn" title="Pantalla completa" onClick={onFullScreen}>
          <Icon name="expand" size={18} />
        </button>
      </div>
    </div>
  );
}
