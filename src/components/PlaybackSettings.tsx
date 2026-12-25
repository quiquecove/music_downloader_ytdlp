import { REFERENCE_LUFS } from "../playerSettings";
import type { Player } from "../usePlayer";
import type { Shortcuts } from "../useShortcuts";
import { ShortcutSettings } from "./ShortcutSettings";

/** Ajustes de reproducción (en la pestaña Reproduciendo). */
export function PlaybackSettings({ player: p, shortcuts }: { player: Player; shortcuts: Shortcuts }) {
  const s = p.settings;
  const change = p.gain < 0.995 ? `${(20 * Math.log10(p.gain)).toFixed(1)} dB` : "sin cambio";

  return (
    <div className="card playback-settings">
      <h3>Ajustes de reproducción</h3>

      <label className="inline check">
        <input type="checkbox" checked={s.normalize} onChange={(e) => p.setSettings({ normalize: e.currentTarget.checked })} />
        Igualar el volumen entre canciones
      </label>
      <p className="hint">
        Mide la sonoridad de cada canción la primera vez que suena (un segundo, y se recuerda) y baja las que están más
        fuertes, para que no haya saltos al mezclar discos o playlists. Todo suena un poco más bajo: sube el volumen si
        hace falta.
        {s.normalize && p.current && (
          <>
            {" "}
            Ahora:{" "}
            {p.loudness === undefined
              ? "midiendo…"
              : p.loudness === null
                ? "no se ha podido medir"
                : `${p.loudness.toFixed(1)} LUFS → ${change} (referencia ${REFERENCE_LUFS} LUFS)`}
            .
          </>
        )}
      </p>

      <label className="inline check">
        <input type="checkbox" checked={s.fade} onChange={(e) => p.setSettings({ fade: e.currentTarget.checked })} />
        Fundido suave al pausar y al reanudar
      </label>

      <label className="inline check">
        <input type="checkbox" checked={s.notify} onChange={(e) => p.setSettings({ notify: e.currentTarget.checked })} />
        Avisar con cada canción nueva cuando la app está en segundo plano
      </label>

      <label className="inline">
        Al acabar la cola
        <select
          value={s.endOfQueue}
          onChange={(e) => p.setSettings({ endOfQueue: e.currentTarget.value as typeof s.endOfQueue })}
        >
          <option value="stop">Parar</option>
          <option value="library">Seguir con canciones al azar de la biblioteca</option>
        </select>
      </label>

      <ShortcutSettings shortcuts={shortcuts} />
    </div>
  );
}
