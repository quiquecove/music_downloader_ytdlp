import { useEffect, useRef, useState } from "react";
import { register, unregisterAll } from "@tauri-apps/plugin-global-shortcut";
import { showMain } from "./miniPlayer";
import { SHORTCUT_ACTIONS, ShortcutAction, ShortcutSettings, loadShortcuts, saveShortcuts } from "./shortcuts";
import type { Player } from "./usePlayer";

const VOLUME_STEP = 0.05;

export type Shortcuts = ReturnType<typeof useShortcuts>;

/** Registra los atajos globales en el sistema mientras estén activados. */
export function useShortcuts(player: Player) {
  const [settings, setSettings] = useState<ShortcutSettings>(loadShortcuts);
  /** Mientras se elige una combinación no puede haber ninguna registrada: se la quedaría el sistema. */
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  /** Acciones cuyo atajo no se ha podido registrar (lo tiene otra app). */
  const [failed, setFailed] = useState<ShortcutAction[]>([]);
  const playerRef = useRef(player);
  playerRef.current = player;
  // Los registros van en fila: uno a medias no puede cruzarse con el siguiente.
  const pending = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => saveShortcuts(settings), [settings]);

  const active = settings.enabled && recording === null;
  useEffect(() => {
    function run(action: ShortcutAction) {
      const p = playerRef.current;
      switch (action) {
        case "toggle":
          return p.toggle();
        case "next":
          return p.next();
        case "prev":
          return p.prev();
        case "volumeUp":
          return p.setVolume(Math.min(1, p.volume + VOLUME_STEP));
        case "volumeDown":
          return p.setVolume(Math.max(0, p.volume - VOLUME_STEP));
        case "show":
          return showMain();
      }
    }

    let cancelled = false;
    pending.current = pending.current.then(async () => {
      if (cancelled) return;
      // También limpia los que quedaran de antes de recargar la ventana.
      await unregisterAll().catch(() => {});
      const errors: ShortcutAction[] = [];
      if (active) {
        for (const { value } of SHORTCUT_ACTIONS) {
          const keys = settings.keys[value];
          if (!keys) continue;
          await register(keys, (e) => {
            if (e.state === "Pressed") run(value);
          }).catch(() => errors.push(value));
        }
      }
      if (!cancelled && recording === null) setFailed(errors);
    });
    return () => {
      cancelled = true;
    };
  }, [active, recording, settings.keys]);

  return { settings, setSettings, recording, setRecording, failed };
}
