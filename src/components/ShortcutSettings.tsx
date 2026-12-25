import { useEffect, useState } from "react";
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, assign, shortcutFrom, shortcutLabel } from "../shortcuts";
import type { Shortcuts } from "../useShortcuts";
import { Icon } from "./Icon";

const MAC = /Mac/.test(navigator.userAgent);
const LINUX = /Linux/.test(navigator.userAgent);

/** Ajustes de los atajos globales: activarlos y cambiar cada combinación. */
export function ShortcutSettings({ shortcuts }: { shortcuts: Shortcuts }) {
  const { settings, setSettings, recording, setRecording, failed } = shortcuts;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!recording) return;
    const stop = () => setRecording(null);
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") return stop();
      const result = shortcutFrom(e, MAC);
      if (!result) return;
      if ("error" in result) return setError(result.error);
      setSettings((s) => assign(s, recording, result.keys));
      stop();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", stop);
      setError(null);
    };
  }, [recording, setRecording, setSettings]);

  // Al cerrar los ajustes a medias, los atajos vuelven a funcionar.
  useEffect(() => () => setRecording(null), [setRecording]);

  return (
    <>
      <label className="inline check">
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(e) => {
            const enabled = e.currentTarget.checked;
            setSettings((s) => ({ ...s, enabled }));
          }}
        />
        Atajos de teclado globales
      </label>
      <p className="hint">
        Manejan la música aunque estés en otra app. Las teclas multimedia del teclado funcionan siempre, sin activar
        esto.
        {LINUX && " En Linux con Wayland puede que no funcionen."}
      </p>

      {settings.enabled && (
        <div className="shortcuts">
          <p className={error ? "player-error" : "hint"} role={error ? "alert" : undefined}>
            {error ?? (recording ? "Esc para dejarlo como estaba." : "Pulsa en una combinación para cambiarla.")}
          </p>
          <ul>
            {SHORTCUT_ACTIONS.map(({ value, label }) => {
              const keys = settings.keys[value];
              const active = recording === value;
              return (
                <li key={value}>
                  <span>{label}</span>
                  {failed.includes(value) && <span className="player-error">La usa otra app</span>}
                  <button
                    type="button"
                    className={`secondary ${active ? "selected-btn" : ""}`}
                    title="Cambiar la combinación"
                    aria-label={`${label}: ${keys ? shortcutLabel(keys, MAC) : "sin atajo"}. Cambiar`}
                    onClick={() => setRecording(active ? null : value)}
                  >
                    {active ? "Pulsa las teclas…" : keys ? shortcutLabel(keys, MAC) : "Sin atajo"}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Quitar este atajo"
                    aria-label={`Quitar el atajo de ${label}`}
                    disabled={!keys}
                    onClick={() => setSettings((s) => assign(s, value, null))}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="secondary"
            onClick={() => setSettings((s) => ({ ...s, keys: DEFAULT_SHORTCUTS.keys }))}
          >
            Volver a los de serie
          </button>
        </div>
      )}
    </>
  );
}
