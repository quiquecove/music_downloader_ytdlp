import { useCallback, useRef, useState } from "react";
import { Alternative, alternativeQuery, toAlternative } from "./alternatives";
import type { Download, PlaylistEntry } from "./downloads";
import { mediaKey } from "./history";
import { matchTrack } from "./streaming";

/** Búsquedas a la vez en YouTube Music. */
const PARALLEL = 3;

/** Otras versiones de las pistas con error, por id de descarga. Vive en App para no perderse al cambiar de pestaña. */
export function useAlternatives(cookies: string) {
  const [alternatives, setAlternatives] = useState<Record<number, Alternative>>({});
  const pending = useRef<{ d: Download; cookies: string }[]>([]);
  const running = useRef(0);

  const set = useCallback(
    (id: number, alternative: Alternative) => setAlternatives((all) => ({ ...all, [id]: alternative })),
    [],
  );

  const pump = useCallback(async () => {
    if (running.current >= PARALLEL) return;
    running.current++;
    for (let job = pending.current.shift(); job; job = pending.current.shift()) {
      const { d, cookies } = job;
      const failed = mediaKey(d.url);
      try {
        const result = await matchTrack(alternativeQuery(d)!, cookies);
        set(d.id, toAlternative(result, (url) => mediaKey(url) === failed));
      } catch (err) {
        set(d.id, { state: "error", chosen: null, candidates: [], error: String(err) });
      }
    }
    running.current--;
  }, [set]);

  /** Busca otra versión de cada una. Las que no se pueden buscar quedan para pegar un enlace. */
  function search(items: Download[]) {
    for (const d of items) {
      const searchable = alternativeQuery(d) !== null;
      set(d.id, { state: searchable ? "searching" : "none", chosen: null, candidates: [] });
      if (!searchable) continue;
      pending.current.push({ d, cookies });
      pump();
    }
  }

  /** Elegida a mano entre los resultados o pegando un enlace. */
  function choose(d: Download, entry: PlaylistEntry) {
    setAlternatives((all) => ({
      ...all,
      [d.id]: { state: "manual", chosen: entry, candidates: all[d.id]?.candidates ?? [] },
    }));
  }

  /** Olvida las búsquedas de pistas que ya no están en la lista, también las que no han empezado. */
  function forget(items: Download[]) {
    const ids = new Set(items.map((d) => d.id));
    pending.current = pending.current.filter((job) => !ids.has(job.d.id));
    setAlternatives((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !ids.has(Number(id)))));
  }

  return { alternatives, search, choose, forget };
}
